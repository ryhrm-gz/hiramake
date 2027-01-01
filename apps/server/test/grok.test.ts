import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { type Cause, Effect, Layer, Predicate, Queue, Schedule, type Scope, Stream } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api, type AppEvent, type EffortLevel, type PermissionMode } from "@hiramake/protocol";
import type { AcpError, AcpTransport, AcpTransportFactory } from "../src/providers/AcpClient";
import { fetchLatestRelease } from "../src/providers/AgentCliService";
import { GrokAdapter } from "../src/providers/GrokAdapter";
import { freeingCommand } from "../src/providers/grokModes";
import { grokUsageWindows } from "../src/providers/grokUsage";
import { ProviderService } from "../src/providers/ProviderService";
import { EventStore } from "../src/store/EventStore";
import { openEvents } from "./events";
import { testServer } from "./server";

const dir = mkdtempSync(join(tmpdir(), "hiramake-grok-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Params = { readonly [key: string]: unknown };

/** What the fake Grok does while it works, on a message or by itself. */
interface Work {
  /** In the session of the thread, or in that of a subagent. */
  readonly update: (update: Params, sessionId?: string) => void;
  readonly say: (text: string) => void;
  readonly notify: (method: string, params: Params) => void;
  readonly ask: (method: string, params: Params) => Promise<unknown>;
  readonly cancelled: Promise<void>;
}

interface FakeGrok {
  /** What a session says of itself, on top of the usual. */
  readonly session?: Params;
  readonly commands?: ReadonlyArray<Params>;
  /** No session can be resumed. */
  readonly lostSessions?: boolean;
  readonly onPrompt?: (work: Work & { readonly text: string }) => Promise<{ readonly stopReason: string } | void>;
  /** Without it, Grok takes no message in the middle of its work. */
  readonly onInterject?: (text: string) => void;
}

interface Process {
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string>>;
  readonly sent: Array<{ readonly method?: string; readonly params: Params }>;
  /** Grok starts on something by itself. */
  readonly wake: (work: (work: Work) => Promise<void>) => Promise<void>;
}

const models = [
  { modelId: "grok-4.7", name: "Grok 4.7", description: "The big one", _meta: { totalContextTokens: 256_000 } },
  { modelId: "composer-2.5", name: "Composer 2.5", _meta: { totalContextTokens: 200_000 } },
];
const modelOption = {
  id: "model",
  category: "model",
  type: "select",
  currentValue: "grok-4.7",
  options: models.map(({ modelId, name }) => ({ value: modelId, name })),
};
const effortOption = (currentValue: string) => ({
  id: "reasoning_effort",
  category: "thought_level",
  type: "select",
  currentValue,
  options: ["low", "medium", "high"].map((value) => ({ value, name: value })),
});

/** Speaks as Grok 2.0.31 does, in the same order. */
const makeFakeGrok = (grok: FakeGrok = {}) => {
  const processes: Array<Process> = [];

  const factory: AcpTransportFactory = (input) =>
    Effect.gen(function* () {
      const incoming = yield* Queue.unbounded<unknown, Cause.Done | AcpError>();
      const push = (message: Params) => void Queue.offerUnsafe(incoming, { jsonrpc: "2.0", ...message });
      const notify = (method: string, params: Params) => push({ method, params });
      const answers = new Map<number, (result: unknown) => void>();
      const sent: Process["sent"] = [];
      let sessionId = `grok-${processes.length + 1}`;
      let configOptions: ReadonlyArray<Params> = [modelOption];
      let cancel = Promise.withResolvers<void>();
      let busy: Promise<unknown> = Promise.resolve();
      let count = 0;

      /** One after the other, each with a notice before and after it. */
      const work = <A>(kind: string, doIt: (work: Work) => Promise<A>): Promise<A> => {
        const done = busy.then(async () => {
          cancel = Promise.withResolvers();
          const queue = (running: Params) => notify("_x.ai/queue/changed", { sessionId, entries: [], ...running });
          const update: Work["update"] = (update, session = sessionId) =>
            notify("session/update", { sessionId: session, update });
          queue({ runningPromptId: `${kind}-${++count}`, runningKind: "prompt" });
          const result = await doIt({
            update,
            say: (text) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } }),
            notify,
            ask: (method, params) =>
              new Promise((resolve) => {
                const id = answers.size;
                answers.set(id, resolve);
                push({ id, method, params: { sessionId, ...params } });
              }),
            cancelled: cancel.promise,
          });
          queue({});
          return result;
        });
        busy = done;
        return done;
      };
      processes.push({ args: input.args, env: input.env ?? {}, sent, wake: (doIt) => work("remote-turn", doIt) });

      const receive = async (message: Params) => {
        const { id, method } = message;
        const params = Predicate.isObject(message.params) ? message.params : {};
        if (method === undefined) return answers.get(Number(id))?.(message.result);
        sent.push({ method: String(method), params });
        const reply = (result: unknown) => push({ id, result });
        const refuse = (code: number, text: string, data?: string) =>
          push({ id, error: { code, message: text, ...(data !== undefined ? { data } : {}) } });
        const session = {
          modes: { currentModeId: "default", availableModes: [] },
          models: { currentModelId: "grok-4.7", availableModels: models },
          configOptions,
          ...grok.session,
        };
        switch (method) {
          case "initialize":
            return reply({ protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true } } });
          case "session/new":
            if (Array.isArray(session.configOptions)) configOptions = session.configOptions;
            reply({ sessionId, ...session });
            if (grok.commands !== undefined) {
              notify("session/update", {
                sessionId,
                update: { sessionUpdate: "available_commands_update", availableCommands: grok.commands },
              });
            }
            return;
          case "session/resume":
            if (grok.lostSessions === true) return refuse(-32603, "Internal error", "Path not found.");
            sessionId = String(params.sessionId);
            return reply(session);
          case "session/set_mode":
            notify("session/update", {
              sessionId,
              update: { sessionUpdate: "current_mode_update", currentModeId: params.modeId },
            });
            return reply({});
          case "session/set_config_option":
            if (!configOptions.some((option) => option.id === params.configId)) {
              return refuse(-32602, "Invalid params", `unknown config option: ${params.configId}`);
            }
            configOptions = configOptions.map((option) =>
              option.id === params.configId ? { ...option, currentValue: params.value } : option,
            );
            return reply({ configOptions });
          case "session/cancel":
            return cancel.resolve();
          case "_x.ai/interject":
            if (grok.onInterject === undefined) return refuse(-32601, "Method not found");
            grok.onInterject(String(params.text));
            return reply({ result: { status: "queued" } });
          case "session/prompt": {
            const blocks = Array.isArray(params.prompt) ? params.prompt : [];
            const text = blocks.map((block) => String(block.text ?? block.uri ?? block.type)).join("\n");
            const result = await work("prompt", async (tools) =>
              grok.onPrompt === undefined ? tools.say("OK") : await grok.onPrompt({ ...tools, text }),
            );
            return reply({ stopReason: "end_turn", ...result, _meta: { totalTokens: 1000 } });
          }
          case "session/close":
            return reply({});
        }
      };

      return {
        send: (message) => Effect.sync(() => void (Predicate.isObject(message) && receive(message))),
        incoming: Stream.fromQueue(incoming),
        close: Effect.sync(() => void Queue.endUnsafe(incoming)),
      } satisfies AcpTransport;
    });

  const sent = (method: string) =>
    processes.flatMap((process) => process.sent.filter((message) => message.method === method));
  return { factory, processes, sent };
};

const run = <A, E>(
  factory: AcpTransportFactory,
  effect: Effect.Effect<A, E, Layer.Success<ReturnType<typeof testServer>> | Scope.Scope>,
) => effect.pipe(Effect.scoped, Effect.provide(testServer({ grok: factory })), Effect.runPromise);

const openThread = Effect.fnUntraced(function* (
  settings: { readonly permissionMode?: PermissionMode } = {},
  choice: { readonly model?: string; readonly effort?: EffortLevel } = {},
) {
  const client = yield* HttpApiClient.make(Api);
  const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
  yield* client.updateSettings({ payload: { agents: { grok: settings } } });
  const { threadId } = yield* client.startThread({ payload: { provider: "grok", cwd: dir, ...choice } });
  const params = { threadId };
  const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
  const next = <Tag extends AppEvent["_tag"]>(tag: Tag, from = 0) =>
    Effect.promise(() => feed.waitFor((event): event is Extract<AppEvent, { _tag: Tag }> => event._tag === tag, from));
  const ready = yield* next("SessionReady");
  /** Sends a message, and gives the events up to the end of its turn. */
  const turn = Effect.fnUntraced(function* (text: string) {
    const from = feed.events.length;
    yield* client.sendTurn({ params, payload: { text } });
    yield* next("TurnCompleted", from);
    return feed.events.slice(from).map(({ event }) => event);
  });
  return { client, threadId, params, feed, next, ready, turn };
});

/** The fields that a test asks for of the events of a kind. */
const only = (events: ReadonlyArray<AppEvent>, tag: AppEvent["_tag"]) => events.filter(({ _tag }) => _tag === tag);

const tool = (toolCallId: string, name: string, rawInput?: Params) => ({
  sessionUpdate: "tool_call",
  toolCallId,
  title: name,
  ...(rawInput !== undefined ? { rawInput } : {}),
  _meta: { "x.ai/tool": { name } },
});
const completed = (toolCallId: string, result: Params = {}) => ({
  sessionUpdate: "tool_call_update",
  toolCallId,
  status: "completed",
  title: "Some description",
  ...result,
});
const textContent = (text: string) => [{ type: "content", content: { type: "text", text } }];
const grokOptions = [
  { optionId: "always", name: "Yes, allow edits in ade/ for this session", kind: "allow_always" },
  { optionId: "once", name: "Yes", kind: "allow_once" },
  { optionId: "no", name: "No, and tell Grok what to do differently", kind: "reject_once" },
];

test("a turn of Grok's is told of as it goes, with what it asks for", async () => {
  const outcomes: Array<unknown> = [];
  const { factory, processes, sent } = makeFakeGrok({
    onPrompt: async ({ update, say, ask }) => {
      update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Hm." } });
      say("Editing");
      const rawInput = { file_path: "a.txt", old_string: "a", new_string: "b" };
      update(tool("call-1", "search_replace", rawInput));
      update({
        sessionUpdate: "tool_call_update",
        toolCallId: "call-1",
        title: "Edit `a.txt`",
        rawInput: { variant: "SearchReplace", ...rawInput },
      });
      const toolCall = { toolCallId: "call-1", title: "Edit `a.txt`", rawInput: { variant: "X", ...rawInput } };
      outcomes.push(await ask("session/request_permission", { toolCall, options: grokOptions }));
      update(completed("call-1", { content: textContent("Edited") }));
      update(tool("call-2", "run_terminal_command", { command: "false" }));
      update({
        sessionUpdate: "tool_call_update",
        toolCallId: "call-2",
        status: "failed",
        rawOutput: { type: "Bash", output: [110, 111], output_for_prompt: "no" },
      });
      say("Done");
    },
  });
  await run(
    factory,
    Effect.gen(function* () {
      const { client, params, feed, next, ready } = yield* openThread({ permissionMode: "default" });
      expect(ready).toMatchObject({ model: "grok-4.7", providerSessionId: "grok-1", permissionMode: "default" });
      yield* client.sendTurn({ params, payload: { text: "edit" } });
      const approval = yield* next("ApprovalRequested");
      expect(approval).toMatchObject({
        toolName: "search_replace",
        input: { file_path: "a.txt", old_string: "a", new_string: "b" },
      });
      // Only what is allowed from then on is in Grok's own words.
      expect(approval.options?.map(({ label }) => label)).toEqual([grokOptions[0]!.name, "Allow once", "Deny"]);
      yield* client.respondToApproval({
        params: { ...params, requestId: approval.requestId },
        payload: { decision: "allow" },
      });
      yield* next("TurnCompleted");
      expect(feed.events.map(({ event }) => event._tag)).toEqual([
        "ThreadStarted",
        "SessionReady",
        "TurnStarted",
        "ThinkingDelta",
        "ThinkingCompleted",
        "MessageDelta",
        "MessageCompleted",
        "ToolStarted",
        "ApprovalRequested",
        "ApprovalResolved",
        "ToolCompleted",
        "ToolStarted",
        "ToolCompleted",
        "MessageDelta",
        "MessageCompleted",
        "ContextUpdated",
        "TurnCompleted",
      ]);
      const events = feed.events.map(({ event }) => event);
      expect(only(events, "ToolCompleted")).toMatchObject([
        { toolUseId: "call-1", isError: false, output: "Edited" },
        { toolUseId: "call-2", isError: true, output: "no" },
      ]);
      expect(only(events, "ContextUpdated")).toMatchObject([{ context: { usedTokens: 1000, maxTokens: 256_000 } }]);
      expect(only(events, "TurnCompleted")).toMatchObject([{ status: "completed" }]);
      expect(outcomes).toEqual([{ outcome: { outcome: "selected", optionId: "once" } }]);
    }),
  );
  expect(processes[0]).toMatchObject({
    args: ["agent", "--no-leader", "stdio"],
    env: { GROK_DISABLE_AUTOUPDATER: "1" },
  });
  expect(processes[0]!.env).not.toHaveProperty("GROK_FOLDER_TRUST");
  expect(sent("session/new")[0]!.params).toMatchObject({
    cwd: dir,
    mcpServers: [{ type: "http", name: "hiramake" }],
    _meta: { yoloMode: false, autoMode: false, rules: expect.stringContaining("hrmk instructions") },
  });
  expect(sent("session/close")).toHaveLength(1);
});

test("a conversation that Grok compacts is told of, with the size after it only if Grok knows that", async () => {
  const compacted = (tokens_after: number) => ({
    sessionId: "grok-1",
    update: { sessionUpdate: "auto_compact_completed", tokens_before: 20_828, tokens_after, elapsed_ms: 1 },
  });
  const { factory } = makeFakeGrok({
    onPrompt: async ({ notify }) => {
      notify("_x.ai/session_notification", compacted(20_828));
      notify("_x.ai/session_notification", compacted(5_000));
    },
  });
  await run(
    factory,
    Effect.gen(function* () {
      const { turn } = yield* openThread();
      const events = yield* turn("/compact");
      expect(only(events, "ContextCompacted")).toMatchObject([
        { beforeTokens: 20_828, afterTokens: null },
        { beforeTokens: 20_828, afterTokens: 5_000 },
      ]);
      expect(only(events, "ContextUpdated")[0]).toMatchObject({ context: { usedTokens: 5_000 } });
    }),
  );
});

test("the tools of hiramake's own run without being asked for, and others of MCP servers do not", async () => {
  const outcomes: Array<unknown> = [];
  const { factory } = makeFakeGrok({
    onPrompt: async ({ update, ask }) => {
      for (const name of ["hiramake__show_artifact", "other__show_artifact"]) {
        const rawInput = { variant: "MCPTool", tool_name: name, tool_input: { title: "T" } };
        update(tool(name, "use_tool", rawInput));
        const toolCall = { toolCallId: name, title: name, rawInput, _meta: { "x.ai/tool": { name: "use_tool" } } };
        outcomes.push(await ask("session/request_permission", { toolCall, options: grokOptions }));
        update(completed(name, { rawOutput: { type: "MCP", output: { OkayOutput: "shown" } } }));
      }
    },
  });
  await run(
    factory,
    Effect.gen(function* () {
      const { client, params, feed, next } = yield* openThread({ permissionMode: "default" });
      yield* client.sendTurn({ params, payload: { text: "show" } });
      const approval = yield* next("ApprovalRequested");
      expect(approval).toMatchObject({ toolName: "mcp__other__show_artifact", input: { title: "T" } });
      yield* client.respondToApproval({
        params: { ...params, requestId: approval.requestId },
        payload: { decision: "deny" },
      });
      yield* next("TurnCompleted");
      const events = feed.events.map(({ event }) => event);
      expect(only(events, "ToolStarted")).toMatchObject([
        { name: "mcp__hiramake__show_artifact", input: { title: "T" } },
        { name: "mcp__other__show_artifact" },
      ]);
      expect(only(events, "ToolCompleted")[0]).toMatchObject({ output: "shown" });
    }),
  );
  expect(outcomes).toEqual([
    { outcome: { outcome: "selected", optionId: "once" } },
    { outcome: { outcome: "selected", optionId: "no" } },
  ]);
});

test("a list of tasks is told of as a whole, and a call without its input only once it is over", async () => {
  const { factory } = makeFakeGrok({
    onPrompt: async ({ update }) => {
      update(tool("todo", "todo_write", { merge: true, todos: [{ id: "b", status: "completed" }] }));
      const todos = [
        { content: "A", status: "completed" },
        { content: "B", status: "completed" },
      ];
      update(completed("todo", { rawOutput: { type: "Todo", TodosUpdated: { summary_for_prompt: "all", todos } } }));
      // Without a word of its own on the tool, and with an input only at the end.
      update({ sessionUpdate: "tool_call", toolCallId: "plan", title: "CreatePlan" });
      update(completed("plan", { rawInput: { name: "P" }, content: textContent("# P") }));
    },
  });
  await run(
    factory,
    Effect.gen(function* () {
      const { turn } = yield* openThread();
      const events = yield* turn("plan");
      expect(only(events, "ToolStarted")).toMatchObject([
        { name: "todo_write", input: { todos: [{ content: "A" }, { content: "B" }] } },
        { name: "CreatePlan", input: { name: "P" } },
      ]);
      expect(only(events, "ToolCompleted")).toMatchObject([{ output: "all" }, { output: "# P" }]);
    }),
  );
});

test("Grok skips permissions unless the user has set a mode, and takes another up in a new process", async () => {
  const work = Promise.withResolvers<void>();
  const { factory, processes, sent } = makeFakeGrok({
    onPrompt: async ({ say, text }) => {
      if (text === "long") await work.promise;
      say("OK");
    },
  });
  await run(
    factory,
    Effect.gen(function* () {
      const { client, threadId, params, feed, next, ready, turn } = yield* openThread();
      const setMode = (permissionMode: string) =>
        GrokAdapter.use((grok) => grok.setPermissionMode(threadId, permissionMode));
      const metas = () => sent("session/resume").map(({ params }) => params);
      expect(ready.permissionMode).toBe("bypassPermissions");
      expect(sent("session/new")[0]!.params._meta).toMatchObject({ yoloMode: true });

      // Grok has no mode that only accepts edits.
      let from = feed.events.length;
      yield* setMode("acceptEdits");
      expect(yield* next("PermissionModeChanged", from)).toMatchObject({ permissionMode: "default" });
      expect(processes).toHaveLength(2);
      expect(metas()).toMatchObject([{ sessionId: "grok-1", _meta: { yoloMode: false, autoMode: false } }]);

      // Planning is a mode of the session, which asks as much as before.
      from = feed.events.length;
      yield* setMode("plan");
      expect(yield* next("PermissionModeChanged", from)).toMatchObject({ permissionMode: "plan" });
      expect(processes).toHaveLength(2);
      expect(sent("session/set_mode").map(({ params }) => params.modeId)).toEqual(["plan"]);

      from = feed.events.length;
      yield* setMode("auto");
      expect(yield* next("PermissionModeChanged", from)).toMatchObject({ permissionMode: "auto" });
      expect(processes).toHaveLength(3);
      expect(metas()[1]).toMatchObject({ sessionId: "grok-1", _meta: { yoloMode: false, autoMode: true } });
      expect(only(yield* turn("go on"), "TurnCompleted")).toMatchObject([{ status: "completed" }]);

      from = feed.events.length;
      yield* client.sendTurn({ params, payload: { text: "long" } });
      yield* setMode("bypassPermissions");
      expect((yield* next("ProviderError", from)).message).toContain("only when it is not working");
      work.resolve();
      expect(yield* next("TurnCompleted", from)).toMatchObject({ status: "completed" });
      expect(processes).toHaveLength(3);
    }),
  );
});

test("a mode that Grok leaves by itself is told of", async () => {
  const answers: Array<unknown> = [];
  const { factory } = makeFakeGrok({
    onPrompt: async ({ update, ask }) => {
      const params = { toolCallId: "exit", planContent: "---\nname: P\n---\n\n# Plan" };
      answers.push(await ask("_x.ai/exit_plan_mode", params));
      answers.push(await ask("_x.ai/exit_plan_mode", params));
      update(completed("exit", { content: textContent("Approved") }));
      update({ sessionUpdate: "current_mode_update", currentModeId: "default" });
    },
  });
  await run(
    factory,
    Effect.gen(function* () {
      const { client, params, feed, next } = yield* openThread({ permissionMode: "plan" });
      yield* client.sendTurn({ params, payload: { text: "plan" } });
      const first = yield* next("ApprovalRequested");
      expect(first).toMatchObject({ toolName: "ExitPlanMode", input: { plan: "# Plan" } });
      const from = feed.events.length;
      yield* client.respondToApproval({
        params: { ...params, requestId: first.requestId },
        payload: { decision: "deny", message: "Shorter" },
      });
      const second = yield* next("ApprovalRequested", from);
      yield* client.respondToApproval({
        params: { ...params, requestId: second.requestId },
        payload: { decision: "allow" },
      });
      yield* next("TurnCompleted");
      const events = feed.events.map(({ event }) => event);
      expect(only(events, "ToolStarted")).toMatchObject([{ name: "ExitPlanMode", input: { plan: "# Plan" } }]);
      expect(only(events, "PermissionModeChanged")).toMatchObject([{ permissionMode: "default" }]);
    }),
  );
  expect(answers).toEqual([{ outcome: "cancelled", feedback: "Shorter" }, { outcome: "approved" }]);
});

test("Grok's questions are answered with the choices, or not at all", async () => {
  const answers: Array<unknown> = [];
  const questions = [
    { question: "Color?", options: [{ label: "Red" }, { label: "Blue" }] },
    { question: "Sizes?", options: [{ label: "S" }, { label: "M, or so" }, { label: "L" }], multiSelect: true },
  ];
  const { factory } = makeFakeGrok({
    onPrompt: async ({ ask }) => {
      answers.push(await ask("_x.ai/ask_user_question", { toolCallId: "q", questions }));
      answers.push(await ask("_x.ai/ask_user_question", { toolCallId: "q", questions }));
    },
  });
  await run(
    factory,
    Effect.gen(function* () {
      const { client, params, feed, next } = yield* openThread();
      yield* client.sendTurn({ params, payload: { text: "ask" } });
      const first = yield* next("ApprovalRequested");
      expect(first).toMatchObject({ toolName: "AskUserQuestion", input: { questions } });
      const from = feed.events.length;
      yield* client.respondToApproval({
        params: { ...params, requestId: first.requestId },
        payload: { decision: "allow", answers: { "Color?": "Green, maybe", "Sizes?": "S, M, or so, tall" } },
      });
      const second = yield* next("ApprovalRequested", from);
      yield* client.respondToApproval({
        params: { ...params, requestId: second.requestId },
        payload: { decision: "deny" },
      });
      yield* next("TurnCompleted");
    }),
  );
  expect(answers).toEqual([
    { outcome: "accepted", answers: { "Color?": ["Green, maybe"], "Sizes?": ["S", "M, or so", "tall"] } },
    { outcome: "cancelled" },
  ]);
});

test("a message sent while Grok works goes into that work, or waits for its end if Grok won't have it", async () => {
  for (const takesIt of [true, false]) {
    const steered = Promise.withResolvers<string>();
    const { factory, sent, processes } = makeFakeGrok({
      onPrompt: async ({ say, text }) => {
        if (text !== "start") return say(`Then ${text}`);
        say("Working");
        const more = await steered.promise;
        if (takesIt) say(` on ${more}`);
      },
      ...(takesIt ? { onInterject: steered.resolve } : {}),
    });
    await run(
      factory,
      Effect.gen(function* () {
        const { client, params, feed, next } = yield* openThread();
        yield* client.sendTurn({ params, payload: { text: "start" } });
        yield* next("MessageDelta");
        yield* client.steerTurn({ params, payload: { text: "more" } });
        steered.resolve("more");
        if (takesIt) {
          // What Grok had no time for, it does by itself right after.
          yield* Effect.promise(() => processes[0]!.wake(async ({ say }) => say("And more")));
        }
        yield* next("TurnCompleted");
        const messages = only(
          feed.events.map(({ event }) => event),
          "MessageCompleted",
        );
        expect(messages.map((message) => "text" in message && message.text)).toEqual(
          takesIt ? ["Working on more", "And more"] : ["Working", "Then more"],
        );
        expect(feed.events.filter(({ event }) => event._tag === "TurnCompleted")).toHaveLength(1);
      }),
    );
    expect(sent("session/prompt")).toHaveLength(takesIt ? 1 : 2);
  }
});

test("an interrupted turn is over at once, and Grok does nothing more by itself", async () => {
  const { factory, processes, sent } = makeFakeGrok({
    onPrompt: async ({ ask, cancelled, text }) => {
      if (text !== "start") return;
      await ask("session/request_permission", { toolCall: { toolCallId: "a", title: "x" }, options: grokOptions });
      await cancelled;
      return { stopReason: "cancelled" };
    },
  });
  await run(
    factory,
    Effect.gen(function* () {
      const { client, params, next, turn } = yield* openThread();
      yield* client.sendTurn({ params, payload: { text: "start" } });
      yield* next("ApprovalRequested");
      yield* client.interrupt({ params });
      expect(yield* next("ApprovalResolved")).toMatchObject({ decision: "deny" });
      expect(yield* next("TurnCompleted")).toMatchObject({ status: "interrupted" });
      yield* Effect.promise(() => processes[0]!.wake(({ cancelled }) => cancelled));
      expect(sent("session/cancel")).toHaveLength(2);
      expect(only(yield* turn("again"), "TurnCompleted")).toMatchObject([{ status: "completed" }]);
    }),
  );
});

test("a turn goes on while a subagent works, whose doings are under its call", async () => {
  const { factory, processes } = makeFakeGrok({
    onPrompt: async ({ update, say, notify }) => {
      const spawned = (id: string) =>
        notify("_x.ai/session_notification", {
          sessionId: "grok-1",
          update: { sessionUpdate: "subagent_spawned", child_session_id: id },
        });
      update(tool("task-1", "spawn_subagent", { prompt: "look", description: "Look" }));
      spawned("sub-1");
      update(
        {
          sessionUpdate: "user_message_chunk",
          content: { type: "text", text: "look" },
          _meta: { taskCallId: "task-1" },
        },
        "sub-1",
      );
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Found" } }, "sub-1");
      notify("_x.ai/session_notification", {
        sessionId: "grok-1",
        update: { sessionUpdate: "subagent_finished", child_session_id: "sub-1", status: "completed", output: "Found" },
      });
      update(completed("task-1", { content: textContent("Found\n\nsubagent_id: sub-1") }));
      // The second is answered while it goes on.
      update(tool("task-2", "spawn_subagent", { prompt: "wait", description: "Wait" }));
      spawned("sub-2");
      update(completed("task-2", { content: textContent("Subagent started in background.\nsubagent_id: sub-2\n") }));
      say("Waiting");
    },
  });
  await run(
    factory,
    Effect.gen(function* () {
      const { client, params, feed, next } = yield* openThread();
      const events = () => feed.events.map(({ event }) => event);
      yield* client.sendTurn({ params, payload: { text: "start" } });
      yield* next("ContextUpdated");
      expect(only(events(), "ToolCompleted")).toMatchObject([{ toolUseId: "task-1", isError: false }]);
      expect(only(events(), "TurnCompleted")).toEqual([]);
      yield* Effect.promise(() =>
        processes[0]!.wake(async ({ say, notify }) => {
          notify("_x.ai/session_notification", {
            sessionId: "grok-1",
            update: { sessionUpdate: "subagent_finished", child_session_id: "sub-2", status: "failed", output: "No" },
          });
          say("It failed");
        }),
      );
      yield* next("TurnCompleted");
      expect(only(events(), "MessageCompleted")).toMatchObject([
        { text: "Found", parentToolUseId: "task-1" },
        { text: "Waiting" },
        { text: "It failed" },
      ]);
      expect(only(events(), "ToolCompleted")[1]).toMatchObject({ toolUseId: "task-2", isError: true, output: "No" });
      expect(only(events(), "TurnCompleted")).toHaveLength(1);
    }),
  );
});

test("an interrupt also stops the subagents, and ends a turn that only waited for them", async () => {
  const { factory, sent } = makeFakeGrok({
    onPrompt: async ({ update, notify }) => {
      update(tool("task", "spawn_subagent", { prompt: "wait" }));
      notify("_x.ai/session_notification", {
        sessionId: "grok-1",
        update: { sessionUpdate: "subagent_spawned", child_session_id: "sub" },
      });
      update(completed("task", { content: textContent("subagent_id: sub") }));
    },
  });
  await run(
    factory,
    Effect.gen(function* () {
      const { client, params, next } = yield* openThread();
      yield* client.sendTurn({ params, payload: { text: "start" } });
      yield* next("ContextUpdated");
      yield* client.interrupt({ params });
      expect(yield* next("TurnCompleted")).toMatchObject({ status: "interrupted" });
    }),
  );
  expect(sent("session/cancel").map(({ params }) => params.sessionId)).toEqual(["grok-1", "sub"]);
});

test("a message can't have Grok do more without asking than its mode lets it", async () => {
  const { factory, sent } = makeFakeGrok({
    commands: [
      { name: "always-approve", description: "Toggle" },
      { name: "compact", description: "Compact" },
      { name: "check", description: "Check", _meta: { scope: "bundled" } },
      { name: "deploy", description: "Deploy", _meta: { scope: "project" } },
    ],
  });
  await run(
    factory,
    Effect.gen(function* () {
      const { client, turn } = yield* openThread({ permissionMode: "default" });
      const events = yield* turn(" /yolo on");
      expect(only(events, "ProviderError")).toMatchObject([{ message: expect.stringContaining("yolo") }]);
      expect(only(events, "TurnCompleted")).toMatchObject([{ status: "error" }]);
      const { skills } = yield* client.listProviderSkills({ params: { provider: "grok" }, query: { cwd: dir } });
      expect(skills.map(({ name, builtin }) => ({ name, builtin }))).toEqual([
        { name: "compact", builtin: true },
        { name: "check", builtin: true },
        { name: "deploy", builtin: false },
      ]);
    }),
  );
  expect(sent("session/prompt")).toEqual([]);
  expect(["/auto", "/always-approve on", "\n/Hooks-Trust"].map(freeingCommand)).not.toContain(undefined);
  expect(["/automate", "see /yolo", "/auto.md", "/auto/x"].map(freeingCommand)).toEqual(Array(4).fill(undefined));
});

test("Grok's models have levels of effort only where it offers them", async () => {
  const plain = makeFakeGrok();
  await run(
    plain.factory,
    Effect.gen(function* () {
      const { client, params, feed, next, ready } = yield* openThread({}, { model: "composer-2.5", effort: "high" });
      expect(ready.model).toBe("composer-2.5");
      expect(ready.effort).toBeUndefined();
      yield* client.setEffort({ params, payload: { effort: "low" } });
      yield* client.setModel({ params, payload: { model: "grok-4.7" } });
      expect(yield* next("ModelChanged")).toMatchObject({ model: "grok-4.7" });
      expect(feed.events.filter(({ event }) => event._tag === "ProviderError")).toEqual([]);
      const catalog = yield* client.getProviderModels({ params: { provider: "grok" } });
      expect(catalog).toMatchObject({ defaultModelId: "grok-4.7", defaultEffort: null });
      expect(catalog.models).toMatchObject([
        { id: "grok-4.7", name: "Grok 4.7", description: "The big one" },
        { id: "composer-2.5" },
      ]);
      expect(catalog.models.some((model) => "supportedEfforts" in model)).toBe(false);
      expect(catalog.permissionModes?.map(({ name }) => name)).toEqual(["Manual", "Auto", "Plan", "Always-approve"]);
    }),
  );
  expect(plain.sent("session/set_config_option").map(({ params }) => params.configId)).toEqual(["model", "model"]);

  const graded = makeFakeGrok({ session: { configOptions: [modelOption, effortOption("medium")] } });
  await run(
    graded.factory,
    Effect.gen(function* () {
      const { client, params, next, ready } = yield* openThread({}, { effort: "max" });
      expect(ready.effort).toBe("high");
      yield* client.setEffort({ params, payload: { effort: "low" } });
      expect(yield* next("EffortChanged")).toMatchObject({ effort: "low" });
    }),
  );
});

test("Grok goes on in a new session that is told the conversation when its own is gone", async () => {
  const { factory, sent } = makeFakeGrok({ lostSessions: true });
  await run(
    factory,
    Effect.gen(function* () {
      const { threadId, feed, turn } = yield* openThread();
      yield* turn("remember 42");
      yield* ProviderService.use((threads) => threads.stopIfActive(threadId));
      const events = yield* turn("what was it?");
      expect(only(events, "SessionRebuilt")).toHaveLength(1);
      expect(
        only(
          feed.events.map(({ event }) => event),
          "SessionReady",
        )[1],
      ).toMatchObject({
        providerSessionId: "grok-2",
      });
    }),
  );
  expect(sent("session/resume")[0]!.params.sessionId).toBe("grok-1");
  const prompt = JSON.stringify(sent("session/prompt")[1]!.params.prompt);
  expect(prompt).toContain("remember 42");
  expect(prompt).toContain("what was it?");
});

test("Grok answers a prompt outside any thread with what it says last, and is refused every change", async () => {
  const outcomes: Array<unknown> = [];
  const { factory, sent } = makeFakeGrok({
    onPrompt: async ({ update, say, ask }) => {
      say("Let me look.");
      update(tool("call", "run_terminal_command", { command: "ls" }));
      const toolCall = { toolCallId: "call", title: "ls" };
      outcomes.push(await ask("session/request_permission", { toolCall, options: grokOptions }));
      say("A title");
    },
  });
  await run(
    factory,
    Effect.gen(function* () {
      const text = yield* GrokAdapter.use((grok) => grok.generateText({ cwd: dir, prompt: "title" }));
      expect(text).toBe("A title");
    }),
  );
  expect(outcomes).toEqual([{ outcome: { outcome: "selected", optionId: "no" } }]);
  expect(sent("session/new")[0]!.params).toMatchObject({
    mcpServers: [],
    _meta: { yoloMode: false, autoMode: false },
  });
});

test("the lead of a project changes no file in any mode", async () => {
  const { factory, processes, sent } = makeFakeGrok();
  const cwd = join(dir, "lead");
  mkdirSync(cwd);
  const hooks = join(cwd, ".grok", "hooks", "read-only.json");
  await run(
    factory,
    Effect.gen(function* () {
      const grok = yield* GrokAdapter;
      yield* grok.startSession({
        threadId: "lead",
        cwd,
        attachmentsDirectory: dir,
        environment: {},
        mcp: { url: "http://127.0.0.1/mcp", authorization: "Bearer t" },
        project: { instructions: "You lead.", directories: [], readOnly: true },
        permissionMode: "bypassPermissions",
        onUnexpectedExit: () => Effect.void,
      });
      expect(existsSync(hooks)).toBe(true);
      yield* grok.sendTurn("lead", { text: "go", files: [] });
      yield* Effect.sync(() => sent("session/prompt").length).pipe(
        Effect.repeat({ until: (count) => count > 0, schedule: Schedule.spaced("5 millis") }),
      );
      yield* grok.stopSession("lead");
    }),
  );
  const [{ matcher, hooks: commands }] = (await Bun.file(hooks).json()).hooks.PreToolUse;
  for (const name of ["write", "search_replace", "Delete"]) expect(name).toMatch(new RegExp(`^(?:${matcher})$`));
  expect(commands[0].failClosed).toBe(true);
  const ran = Bun.spawnSync(["/bin/sh", "-c", commands[0].command]);
  expect(JSON.parse(ran.stdout.toString())).toMatchObject({ decision: "deny" });
  expect(processes[0]!.env).toMatchObject({ GROK_FOLDER_TRUST: "0" });
  expect(sent("session/new")[0]!.params._meta).toMatchObject({ rules: expect.stringContaining("You lead.") });
});

const command = (name: string, script: string) => {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
  return path;
};

test("the limit of Grok's plan is read from the user's own grok", async () => {
  const usage = { status: "ok", plan: "X", period: "weekly", usedPercent: 29.5, resetsAt: "2027-01-05T00:00:00Z" };
  const read = (answer: Params) =>
    Effect.runPromise(grokUsageWindows({ exitCode: 0, stdout: JSON.stringify(answer), stderr: "" }));
  const grok = command(
    "grok-usage",
    `[ "$*" = "usage --json" ] && [ "$GROK_DISABLE_AUTOUPDATER" = 1 ] && echo '${JSON.stringify(usage)}'`,
  );
  const windows = await GrokAdapter.use((adapter) => adapter.readUsage).pipe(
    Effect.provide(
      GrokAdapter.layer({ command: grok }).pipe(
        Layer.provide(Layer.mock(EventStore, {})),
        Layer.provide(BunServices.layer),
      ),
    ),
    Effect.runPromise,
  );
  expect(windows).toEqual([{ kind: "weekly", models: null, usedPercent: 30, resetsAt: "2027-01-05T00:00:00.000Z" }]);
  expect(await read({ ...usage, usedPercent: 99.9 })).toMatchObject([{ usedPercent: 99 }]);
  expect(await read({ ...usage, period: "monthly" })).toEqual([]);
  expect(await read({ status: "apiKey" })).toEqual([]);
  const failing = (stderr: string) => grokUsageWindows({ exitCode: 1, stdout: "", stderr });
  expect(await Effect.runPromise(failing("Error: Not signed in. Run `grok login`."))).toEqual([]);
  expect((await Effect.runPromise(Effect.flip(failing("offline\n")))).message).toEndWith(": offline");
  const changed = grokUsageWindows({ exitCode: 0, stdout: "hello", stderr: "" });
  expect((await Effect.runPromise(Effect.flip(changed))).message).toContain("format");
});

test("the latest Grok is the one its own command finds", async () => {
  const answer = '{"currentVersion":"2.0.31","latestVersion":"2.0.32","updateAvailable":true}';
  const grok = command("grok-latest", `[ "$*" = "update --check --json" ] && echo '${answer}'`);
  expect(await Effect.runPromise(fetchLatestRelease("grok", grok))).toBe("2.0.32");
  expect(await Effect.runPromise(fetchLatestRelease("grok", command("grok-offline", "exit 1")))).toBeNull();
});
