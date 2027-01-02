import { expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { McpServerStatus, OnElicitation, query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { SqlClient } from "effect/sql";
import {
  Api,
  type AppEvent,
  defaultSettings,
  type EffortLevel,
  MAX_ATTACHMENT_BYTES,
  type PermissionMode,
  repositoryName,
} from "@hiramake/protocol";
import { AttachmentStore } from "../src/store/AttachmentStore";
import * as Database from "../src/store/Database";
import { EventStore } from "../src/store/EventStore";
import { ProviderService, ThreadIdleTimeout } from "../src/providers/ProviderService";
import { makeClaudeCli } from "../src/providers/ClaudeCli";
import { repositoryMarkerFile, WorktreeNameGenerator } from "../src/repositories/WorktreeService";
import { openEvents } from "./events";
import { commit, commitFile, git, initRepo } from "./repo";
import { testServer } from "./server";

interface QuerySpyCall {
  readonly cwd?: string | undefined;
  readonly model?: string | undefined;
  readonly effort?: EffortLevel | undefined;
  readonly permissionMode?: string | undefined;
  readonly allowDangerouslySkipPermissions?: boolean | undefined;
  readonly forwardSubagentText?: boolean | undefined;
  readonly sessionId?: string | undefined;
  readonly resume?: string | undefined;
  readonly additionalDirectories?: ReadonlyArray<string> | undefined;
}

const makeFakeQuery = (hooks?: {
  readonly onCall?: (call: QuerySpyCall) => void;
  readonly onMessage?: (message: SDKUserMessage) => void;
  readonly onInterrupt?: () => void;
  readonly onSetPermissionMode?: (mode: PermissionMode) => void;
  readonly onSetModel?: (model: string | undefined) => void;
  readonly onApplyFlagSettings?: (settings: Record<string, unknown>) => void;
  readonly supportedModels?: () => Promise<
    ReadonlyArray<{
      readonly value: string;
      readonly displayName: string;
      readonly description: string;
      readonly resolvedModel?: string;
      readonly supportsEffort?: boolean;
      readonly supportedEffortLevels?: ReadonlyArray<EffortLevel>;
    }>
  >;
  /** Every command a message can start with, and the skills, which include those only the agent may run. */
  readonly commands?: {
    readonly supported: ReadonlyArray<string>;
    readonly skills: ReadonlyArray<{ readonly name: string; readonly description: string; readonly builtin?: boolean }>;
  };
  readonly usage?: () => Promise<unknown>;
  readonly onClose?: () => void;
  readonly failOnTurn?: (callIndex: number) => Error | undefined;
  readonly extraMessages?: ReadonlyArray<unknown>;
  /** What each turn asks to run, in place of `ls`. */
  readonly tool?: { readonly name: string; readonly input: unknown; readonly suggestions?: ReadonlyArray<unknown> };
  readonly onDecision?: (decision: unknown) => void;
  /** Has a session's way to ask the user what an MCP server asks. */
  readonly onSession?: (onElicitation: OnElicitation) => void;
  /** What Claude Code tells of the MCP servers each time it is asked. */
  readonly mcpServerStatus?: () => Promise<Array<McpServerStatus>>;
}) => {
  const tool = hooks?.tool ?? { name: "Bash", input: { command: "ls" } };
  let callIndex = 0;
  return (({ prompt, options }: any) => {
    const currentCall = ++callIndex;
    hooks?.onSession?.(options.onElicitation);
    hooks?.onCall?.({
      cwd: options.cwd,
      model: options.model,
      effort: options.effort,
      permissionMode: options.permissionMode,
      allowDangerouslySkipPermissions: options.allowDangerouslySkipPermissions,
      forwardSubagentText: options.forwardSubagentText,
      sessionId: options.sessionId,
      resume: options.resume,
      additionalDirectories: options.additionalDirectories,
    });
    const gen = (async function* () {
      let first = true;
      let turnIndex = 0;
      for await (const msg of prompt as AsyncIterable<SDKUserMessage>) {
        turnIndex++;
        hooks?.onMessage?.(msg);
        if (first) {
          first = false;
          yield {
            type: "system",
            subtype: "init",
            model: options.model ?? "fake-model",
            permissionMode: options.permissionMode ?? "default",
            session_id: options.resume ?? options.sessionId,
          };
        }
        const err = hooks?.failOnTurn?.(currentCall);
        if (err) throw err;
        yield* hooks?.extraMessages ?? [];
        for (const text of ["Let me ", "check."]) {
          yield {
            type: "stream_event",
            parent_tool_use_id: null,
            event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
          };
        }
        yield {
          type: "assistant",
          parent_tool_use_id: null,
          message: { content: [{ type: "text", text: "Let me check." }] },
        };
        yield {
          type: "assistant",
          parent_tool_use_id: null,
          message: { content: [{ type: "tool_use", id: `tu-${turnIndex}`, name: tool.name, input: tool.input }] },
        };
        const decision = await options.canUseTool(tool.name, tool.input, {
          signal: new AbortController().signal,
          suggestions: tool.suggestions,
        });
        hooks?.onDecision?.(decision);
        const allowed = decision.behavior === "allow";
        yield {
          type: "user",
          parent_tool_use_id: null,
          message: {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: `tu-${turnIndex}`,
                content: allowed ? "a.txt\nb.txt" : decision.message,
                is_error: !allowed,
              },
            ],
          },
        };
        // The total of the session, as the SDK tells it.
        yield {
          type: "result",
          subtype: "success",
          is_error: false,
          total_cost_usd: 0.01 * turnIndex,
          duration_ms: 1200,
        };
      }
    })();
    return Object.assign(gen, {
      interrupt: async () => {
        hooks?.onInterrupt?.();
      },
      setPermissionMode: async (mode: PermissionMode) => {
        hooks?.onSetPermissionMode?.(mode);
      },
      setModel: async (model?: string) => {
        hooks?.onSetModel?.(model);
      },
      applyFlagSettings: async (settings: Record<string, unknown>) => {
        hooks?.onApplyFlagSettings?.(settings);
      },
      supportedModels: async () =>
        hooks?.supportedModels
          ? await hooks.supportedModels()
          : [
              {
                value: "default",
                resolvedModel: "claude-opus-5-5",
                displayName: "Default (recommended)",
                description: "Opus 5.5",
              },
              {
                value: "sonnet",
                resolvedModel: "claude-sonnet-5-5",
                displayName: "Sonnet 5.5",
                description: "Most efficient for simpler tasks",
              },
            ],
      supportedCommands: async () => {
        if (hooks?.commands === undefined) throw new Error("no commands");
        return hooks.commands.supported.map((name) => ({ name, description: "", argumentHint: "" }));
      },
      mcpServerStatus: async () => {
        if (hooks?.mcpServerStatus === undefined) throw new Error("no MCP servers");
        return hooks.mcpServerStatus();
      },
      reloadSkills: async () => ({ skills: hooks?.commands?.skills ?? [] }),
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => {
        if (hooks?.usage === undefined) throw new Error("no usage");
        return hooks.usage();
      },
      close: () => {
        hooks?.onClose?.();
        void gen.return(undefined);
      },
    });
  }) as unknown as typeof query;
};

const fakeQuery = makeFakeQuery();

/** What stops a thread once it sat idle. */
const stopThread = (threadId: string) => ProviderService.use((threads) => threads.stopIfActive(threadId));

const withNames = (...names: ReadonlyArray<string>) => {
  const left = [...names];
  return Layer.provide(
    Layer.succeed(WorktreeNameGenerator, { generate: Effect.sync(() => left.shift() ?? "exhausted") }),
  );
};

interface Allowing {
  readonly client: HttpApiClient.ForApi<typeof Api>;
  readonly threadId: string;
  readonly feed: Effect.Success<ReturnType<typeof openEvents>>;
}

/** Allows the first request that comes after the first `from` events. */
const allowNext = Effect.fnUntraced(function* ({ client, threadId, feed }: Allowing, from = 0) {
  const { requestId } = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested", from));
  yield* client.respondToApproval({ params: { threadId, requestId }, payload: { decision: "allow" } });
});

test("thread round trip over HTTP and SSE", async () => {
  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    // unknown thread → typed 404 error
    const notFound = yield* Effect.flip(client.sendTurn({ params: { threadId: "nope" }, payload: { text: "hi" } }));
    expect(notFound._tag).toBe("ThreadNotFound");

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp/" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    expect(yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStarted"))).toEqual({
      _tag: "ThreadStarted",
      threadId,
      repositoryId: expect.any(String),
      provider: "claude",
      cwd: "/tmp",
      permissionMode: "bypassPermissions",
    });

    yield* client.sendTurn({ params: { threadId }, payload: { text: "list files" } });

    // a second turn while one is running → 409
    const busy = yield* Effect.flip(client.sendTurn({ params: { threadId }, payload: { text: "again" } }));
    expect(busy._tag).toBe("TurnInProgress");

    const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
    expect(approval.toolName).toBe("Bash");
    expect(yield* client.countRunningThreads()).toEqual({ count: 1 });
    yield* client.respondToApproval({
      params: { threadId, requestId: approval.requestId },
      payload: { decision: "allow" },
    });

    const done = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
    expect(yield* client.countRunningThreads()).toEqual({ count: 0 });
    expect(done.status).toBe("completed");

    const tags = feed.events.map((s) => s.event._tag);
    expect(tags).toEqual([
      "ThreadStarted",
      "TurnStarted",
      "SessionReady",
      "MessageDelta",
      "MessageDelta",
      "MessageCompleted",
      "ToolStarted",
      "ApprovalRequested",
      "ApprovalResolved",
      "ToolCompleted",
      "TurnCompleted",
    ]);
    // 1 is the repository that was added
    expect(feed.events.map((s) => s.seq)).toEqual(tags.map((_, i) => i + 2));

    // a client that connects again asks for what comes after the last it got
    const resumed = yield* openEvents(`${base}/events?threadId=${threadId}&after=10`);
    yield* Effect.promise(() => resumed.waitFor((e) => e._tag === "TurnCompleted"));
    expect(resumed.events.map((s) => s.seq)).toEqual([11, 12]);

    // What was said is read apart from the stream, without the deltas of finished messages
    const said = yield* client.getThreadEvents({ params: { threadId }, query: { after: 0 } });
    expect(said.events.map((s) => s.seq)).toEqual([2, 3, 4, 7, 8, 9, 10, 11, 12]);
    const rest = yield* client.getThreadEvents({ params: { threadId }, query: { after: 11 } });
    expect(rest.events).toEqual(resumed.events.slice(1));

    yield* stopThread(threadId);
    yield* Effect.promise(() => resumed.waitFor((e) => e._tag === "ThreadStopped"));
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: fakeQuery }))));
});

test("without Claude Code a thread does not start, and one from before does not resume, with the reason", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-claude-missing-"));
  const command = join(dir, "claude");
  const paths: Array<string | undefined> = [];
  const queryFn = ((input: any) => {
    paths.push(input.options.pathToClaudeCodeExecutable);
    return (fakeQuery as any)(input);
  }) as unknown as typeof query;

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
    const feed = yield* openEvents(`${base}/events`);
    const start = client.startThread({ payload: { provider: "claude", cwd: dir } });

    const refused = yield* Effect.flip(start);
    expect(refused).toMatchObject({ _tag: "ProviderUnavailable", provider: "claude" });
    expect(refused.message).toContain("Claude Code was not found");
    const { providers } = yield* client.listProviderModels();
    expect(providers.find((p) => p.provider === "claude")?.error).toContain("Claude Code was not found");
    expect(paths).toEqual([]);

    // Once it is there no restart is needed, and it is the one that runs.
    writeFileSync(command, "#!/bin/sh\n", { mode: 0o755 });
    const { threadId } = yield* start;
    expect(paths).toEqual([command]);

    yield* stopThread(threadId);
    rmSync(command);
    const notResumed = yield* Effect.flip(client.sendTurn({ params: { threadId }, payload: { text: "hi" } }));
    expect(notResumed._tag).toBe("ProviderUnavailable");

    // Neither refusal left anything behind: no empty thread, and no resume of the stopped one.
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped"));
    const { events } = yield* client.getThreadEvents({ params: { threadId }, query: { after: 0 } });
    expect(events.at(-1)?.event._tag).toBe("ThreadStopped");
    expect(feed.events.filter((s) => s.event._tag === "ThreadStarted").length).toBe(1);
  });

  try {
    await Effect.runPromise(
      program.pipe(Effect.scoped, Effect.provide(testServer({ query: queryFn, claudeCli: makeClaudeCli(command) }))),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("deleting a thread stops its turn and leaves nothing of it, and does nothing the second time", async () => {
  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
    const { threadId } = yield* client.startThread({
      payload: { provider: "claude", cwd: "/tmp", initialMessage: { text: "list files" } },
    });
    const other = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));

    yield* client.deleteThread({ params: { threadId } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadDeleted"));
    yield* client.deleteThread({ params: { threadId } });

    const left = yield* client.getThreadEvents({ params: { threadId }, query: { after: 0 } });
    expect(left.events).toEqual([]);
    const gone = yield* Effect.flip(client.sendTurn({ params: { threadId }, payload: { text: "still there?" } }));
    expect(gone._tag).toBe("ThreadNotFound");
    const kept = yield* client.getThreadEvents({ params: other, query: { after: 0 } });
    expect(kept.events.map(({ event }) => event._tag)).toEqual(["ThreadStarted"]);
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: fakeQuery }))));
});

test("approval deny propagates reason and unknown/resolved approvals return 404", async () => {
  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    const missing = yield* Effect.flip(
      client.respondToApproval({
        params: { threadId, requestId: "missing" },
        payload: { decision: "allow" },
      }),
    );
    expect(missing._tag).toBe("ApprovalNotFound");

    yield* client.sendTurn({ params: { threadId }, payload: { text: "run bash" } });
    const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));

    yield* client.respondToApproval({
      params: { threadId, requestId: approval.requestId },
      payload: { decision: "deny", message: "No shell" },
    });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

    const resolved = feed.events.find((s) => s.event._tag === "ApprovalResolved")?.event;
    expect(resolved).toEqual({
      _tag: "ApprovalResolved",
      threadId,
      requestId: approval.requestId,
      decision: "deny",
    });

    const toolDone = feed.events.find((s) => s.event._tag === "ToolCompleted")?.event;
    expect(toolDone).toEqual({
      _tag: "ToolCompleted",
      threadId,
      turnId: expect.any(String),
      toolUseId: "tu-1",
      isError: true,
      output: "No shell",
    });

    const alreadyResolved = yield* Effect.flip(
      client.respondToApproval({
        params: { threadId, requestId: approval.requestId },
        payload: { decision: "allow" },
      }),
    );
    expect(alreadyResolved._tag).toBe("ApprovalNotFound");
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: fakeQuery }))));
});

test("interrupt denies pending approvals, interrupts query, and permits follow-up turns", async () => {
  let interruptCalls = 0;
  const spyQuery = makeFakeQuery({
    onInterrupt: () => {
      interruptCalls++;
    },
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    yield* client.sendTurn({ params: { threadId }, payload: { text: "first turn" } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));

    yield* client.interrupt({ params: { threadId } });
    const interrupted = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
    expect(interrupted.status).toBe("interrupted");
    expect(interruptCalls).toBe(1);

    const resolved = feed.events.find((s) => s.event._tag === "ApprovalResolved")?.event;
    expect(resolved?._tag === "ApprovalResolved" && resolved.decision).toBe("deny");

    const turn2Start = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "second turn" } });
    yield* allowNext({ client, threadId, feed }, turn2Start);
    const completed2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turn2Start));
    expect(completed2.status).toBe("completed");
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: spyQuery }))));
});

test("what an MCP server asks is for the user to answer, and one that is over was not declined by them", async () => {
  let onElicitation!: OnElicitation;
  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    yield* client.sendTurn({ params: { threadId }, payload: { text: "go" } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));

    /** Has the MCP server ask, and gives what the user is shown and what the MCP server hears in the end. */
    const ask = Effect.fnUntraced(function* (
      requestedSchema: Record<string, unknown>,
      signal = new AbortController().signal,
    ) {
      const from = feed.events.length;
      const request = { serverName: "linear", message: "Which team?", requestedSchema, displayName: "Not linear" };
      const result = onElicitation(request, { signal, requestId: "1" });
      const shown = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested", from));
      return { shown, result: Effect.promise(() => result), requestId: shown.requestId };
    });
    const properties = {
      team: { type: "string", enum: ["app", "infra"] },
      tags: { type: "array", items: { enum: ["x"] } },
    };

    const form = yield* ask({ type: "object", properties, required: ["team"] });
    expect(form.shown).toMatchObject({
      toolName: "linear",
      input: {},
      elicitation: {
        server: "linear",
        message: "Which team?",
        fields: [{ name: "team" }, { name: "tags" }],
        url: null,
      },
    });
    const { threads } = yield* (yield* EventStore).workspace;
    expect(threads.get(threadId)!.pendingApprovals.at(-1)!.elicitation).toEqual(form.shown.elicitation);
    const content = { team: "infra", tags: ["x"] };
    yield* client.respondToApproval({
      params: { threadId, requestId: form.requestId },
      payload: { decision: "allow", content },
    });
    expect(yield* form.result).toEqual({ action: "accept", content });

    const refused = yield* ask({});
    yield* client.respondToApproval({
      params: { threadId, requestId: refused.requestId },
      payload: { decision: "deny" },
    });
    expect(yield* refused.result).toEqual({ action: "decline" });

    const aborted = new AbortController();
    const withdrawn = yield* ask({}, aborted.signal);
    aborted.abort();
    expect(yield* withdrawn.result).toEqual({ action: "cancel" });

    const unknown = { serverName: "linear", message: "", requestedSchema: { properties: { a: { type: "object" } } } };
    const told = { signal: new AbortController().signal, requestId: "2" };
    expect(yield* Effect.promise(() => onElicitation(unknown, told)!)).toEqual({ action: "cancel" });
    expect(yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ProviderError"))).toMatchObject({
      message: expect.stringContaining('"linear"'),
    });

    const left = yield* ask({});
    yield* client.interrupt({ params: { threadId } });
    expect(yield* left.result).toEqual({ action: "cancel" });
  });

  const fake = makeFakeQuery({ onSession: (ask) => void (onElicitation = ask) });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: fake }))));
});

test("a thread is told once of the MCP servers its agent has to do without, when they are done connecting", async () => {
  const status = (name: string, status: McpServerStatus["status"], error?: string) => ({
    name,
    status,
    ...(error === undefined ? {} : { error }),
  });
  const told: Array<Array<McpServerStatus>> = [
    [status("files", "connected"), status("linear", "pending"), status("db", "failed", "spawn uvx ENOENT\n  at x")],
    [status("files", "connected"), status("linear", "needs-auth"), status("db", "failed", "spawn uvx ENOENT\n  at x")],
    // In the next session.
    [
      status("files", "failed"),
      status("linear", "needs-auth"),
      status("db", "failed", "other words"),
      status("off", "disabled"),
    ],
  ];
  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    const next = (from: number) =>
      Effect.promise(() => feed.waitFor((e) => e._tag === "McpServersUnavailable", from)).pipe(
        Effect.map(({ servers }) => servers),
      );
    yield* client.sendTurn({ params: { threadId }, payload: { text: "go" } });
    expect(yield* next(0)).toEqual([
      { name: "linear", needsSignIn: true, error: null },
      { name: "db", needsSignIn: false, error: "spawn uvx ENOENT" },
    ]);
    yield* allowNext({ client, threadId, feed });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

    const from = feed.events.length;
    yield* stopThread(threadId);
    yield* client.sendTurn({ params: { threadId }, payload: { text: "again" } });
    expect(yield* next(from)).toEqual([{ name: "files", needsSignIn: false, error: null }]);
  });

  const fake = makeFakeQuery({ mcpServerStatus: async () => told.shift() ?? [] });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: fake }))));
});

test("a thread that has ended a turn is read once, and one that has nothing new is left as it is", async () => {
  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
    const store = yield* EventStore;
    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    const unread = Effect.map(store.workspace, ({ threads }) => threads.get(threadId)?.unread);

    yield* client.markThreadRead({ params: { threadId } });
    yield* client.sendTurn({ params: { threadId }, payload: { text: "go" } });
    yield* allowNext({ client, threadId, feed });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
    expect(yield* unread).toBe(true);

    yield* client.markThreadRead({ params: { threadId } });
    yield* client.markThreadRead({ params: { threadId } });
    yield* client.markThreadRead({ params: { threadId: "gone" } });
    expect(yield* unread).toBe(false);
    const { events } = yield* client.getThreadEvents({ params: { threadId }, query: { after: 0 } });
    expect(events.filter(({ event }) => event._tag === "ThreadRead")).toHaveLength(1);
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: makeFakeQuery() }))));
});

test("a stopped thread goes on with the next turn, in its session or in the first if it had none yet", async () => {
  const calls: Array<QuerySpyCall> = [];
  const spyQuery = makeFakeQuery({ onCall: (call) => calls.push(call) });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({
      payload: { provider: "claude", cwd: "/tmp/proj", model: "claude-sonnet-4-5" },
    });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    // Stopped before any turn (no SessionReady yet) -> resume starts with sessionId, not resume
    yield* stopThread(threadId);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped"));

    const turn1Start = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 1" } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", turn1Start));
    expect(calls[1]).toEqual({
      cwd: "/tmp/proj",
      model: "claude-sonnet-4-5",
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      forwardSubagentText: true,
      sessionId: threadId,
      resume: undefined,
      additionalDirectories: [expect.any(String)],
    });

    // SessionReady stores providerSessionId, which the turn after a stop resumes
    yield* allowNext({ client, threadId, feed }, turn1Start);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turn1Start));

    const stop2Start = feed.events.length;
    yield* stopThread(threadId);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped", stop2Start));

    const turn2Start = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 2" } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", turn2Start));
    expect(calls[2]).toEqual({
      cwd: "/tmp/proj",
      model: "claude-sonnet-4-5",
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      forwardSubagentText: true,
      sessionId: undefined,
      resume: threadId,
      additionalDirectories: [expect.any(String)],
    });

    yield* allowNext({ client, threadId, feed }, turn2Start);
    const completed2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turn2Start));
    expect(completed2.status).toBe("completed");
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: spyQuery }))));
});

test("a thread whose Claude session is gone goes on in a new one that is told the conversation", async () => {
  const calls: Array<QuerySpyCall> = [];
  const messages: Array<SDKUserMessage["message"]["content"]> = [];
  const existing = new Set<string>();
  const queryFn = makeFakeQuery({
    onCall: (call) => calls.push(call),
    onMessage: (m) => messages.push(m.message.content),
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    const runTurn = Effect.fnUntraced(function* (text: string) {
      const from = feed.events.length;
      yield* client.sendTurn({ params: { threadId }, payload: { text } });
      yield* allowNext({ client, threadId, feed }, from);
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", from));
      return feed.events.slice(from).map((s) => s.event);
    });

    yield* runTurn("first question");
    yield* stopThread(threadId);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped"));
    const rebuilt = yield* runTurn("second question");

    // Not the id of the lost session, which Claude might still refuse to take again
    expect(calls[1]?.resume).toBeUndefined();
    const newSessionId = calls[1]?.sessionId;
    expect(newSessionId).not.toBe(threadId);
    expect(rebuilt.map((e) => e._tag).slice(0, 4)).toEqual([
      "ThreadResumed",
      "TurnStarted",
      "SessionRebuilt",
      "SessionReady",
    ]);

    const [history, text] = messages[1] as ReadonlyArray<{ readonly type: string; readonly text: string }>;
    expect(history?.text).toContain(
      'User: first question\n\nAssistant: Let me check.\n\n(used Bash: {"command":"ls"})',
    );
    expect(history?.text).not.toContain("second question");
    expect(text).toEqual({ type: "text", text: "second question" });

    // The new session is the one resumed from then on, and needs no telling
    existing.add(newSessionId!);
    yield* stopThread(threadId);
    const resumed = yield* runTurn("third question");
    expect(calls[2]?.resume).toBe(newSessionId);
    expect(messages[2]).toBe("third question");
    expect(resumed.some((e) => e._tag === "SessionRebuilt")).toBe(false);
  });

  await Effect.runPromise(
    program.pipe(
      Effect.scoped,
      Effect.provide(testServer({ query: queryFn, sessionExists: async (id) => existing.has(id) })),
    ),
  );
});

test("a rewound thread loses the turn and all after it, has its folder put back, and tells the agent what is left", async () => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-rewind-")));
  initRepo(repo);
  commitFile(repo, "a.txt", "one\n");
  const calls: Array<QuerySpyCall> = [];
  const messages: Array<SDKUserMessage["message"]["content"]> = [];
  const queryFn = makeFakeQuery({
    onCall: (call) => calls.push(call),
    onMessage: (m) => messages.push(m.message.content),
  });
  const checkpoints = () =>
    git(repo, "for-each-ref", "--format=%(refname)", "refs/hiramake/turns/").split("\n").filter(Boolean);

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: repo } });
    const params = { threadId };
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    /** Gives the turn's id once both of its checkpoints are taken. */
    const runTurn = Effect.fnUntraced(function* (text: string) {
      const from = feed.events.length;
      const { turnId } = yield* client.sendTurn({ params, payload: { text } });
      yield* allowNext({ client, threadId, feed }, from);
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", from));
      yield* eventually(() => checkpoints().some((ref) => ref.endsWith(`${turnId}/end`)));
      return turnId;
    });

    const first = yield* runTurn("first question");
    writeFileSync(join(repo, "kept.txt"), "kept\n");
    const second = yield* runTurn("second question");
    writeFileSync(join(repo, "a.txt"), "one\ntwo\n");
    writeFileSync(join(repo, "later.txt"), "later\n");
    yield* runTurn("third question");

    const unknown = { turnId: "no-such-turn" };
    expect((yield* Effect.flip(client.getRewindOutlook({ params, query: unknown })))._tag).toBe("TurnNotFound");
    expect((yield* Effect.flip(client.rewindThread({ params, payload: unknown })))._tag).toBe("TurnNotFound");
    expect(yield* client.getRewindOutlook({ params, query: { turnId: second } })).toEqual({ changedFiles: 2 });

    yield* client.rewindThread({ params, payload: { turnId: second } });

    // The folder is what it was when the second turn began. Nothing is staged or committed.
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("one\n");
    expect(existsSync(join(repo, "later.txt"))).toBe(false);
    expect(git(repo, "status", "--porcelain")).toBe("?? kept.txt");
    // What it was right before is not lost.
    expect(git(repo, "show", `refs/hiramake/rewound/${threadId}:later.txt`)).toBe("later");
    expect(checkpoints().sort()).toEqual([
      `refs/hiramake/turns/${threadId}/${first}/end`,
      `refs/hiramake/turns/${threadId}/${first}/start`,
    ]);

    const { events } = yield* client.getThreadEvents({ params, query: { after: 0 } });
    expect(events.flatMap(({ event }) => (event._tag === "TurnStarted" ? [event.text] : []))).toEqual([
      "first question",
    ]);
    expect(events.at(-1)?.event).toEqual({ _tag: "ThreadRewound", threadId, turnId: second });
    const store = yield* EventStore;
    expect((yield* store.workspace).threads.get(threadId)).toMatchObject({ providerSessionId: null, stopped: true });

    // The agent's old session has the turns that are gone, so it gets a new one and what is left.
    const from = feed.events.length;
    yield* runTurn("another question");
    expect(calls.at(-1)?.resume).toBeUndefined();
    expect(calls.at(-1)?.sessionId).not.toBe(threadId);
    const [history, text] = messages.at(-1) as ReadonlyArray<{ readonly type: string; readonly text: string }>;
    expect(history?.text).toContain("User: first question");
    expect(history?.text).not.toContain("second question");
    expect(history?.text).not.toContain("third question");
    expect(text).toEqual({ type: "text", text: "another question" });
    expect(feed.events.slice(from).some(({ event }) => event._tag === "SessionRebuilt")).toBe(true);

    const running = feed.events.length;
    yield* client.sendTurn({ params, payload: { text: "one more" } });
    expect((yield* Effect.flip(client.rewindThread({ params, payload: { turnId: first } })))._tag).toBe(
      "TurnInProgress",
    );
    yield* allowNext({ client, threadId, feed }, running);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", running));
  });

  try {
    await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: queryFn }))));
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("crash recovery closes stale threads on startup and allows resuming from SQLite", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-server-test-"));
  const dbPath = join(dir, "state.sqlite");
  const crashedThreadId = "crashed-thread-1";
  const calls: Array<QuerySpyCall> = [];
  const spyQuery = makeFakeQuery({ onCall: (call) => calls.push(call) });

  try {
    // Phase 1: write an incomplete mid-turn log directly to SQLite (simulating SIGKILL)
    await Effect.gen(function* () {
      const store = yield* EventStore;
      yield* store.append({ _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/tmp/recover" });
      yield* store.append({
        _tag: "ThreadStarted",
        threadId: crashedThreadId,
        repositoryId: "p1",
        provider: "claude",
        cwd: "/tmp/recover",
        model: "claude-opus-4-5",
      });
      yield* store.append({
        _tag: "SessionReady",
        threadId: crashedThreadId,
        model: "claude-opus-4-5",
        providerSessionId: "ps-crash",
      });
      yield* store.append({
        _tag: "TurnStarted",
        threadId: crashedThreadId,
        turnId: "turn-crash",
        text: "halfway",
      });
      yield* store.append({
        _tag: "ApprovalRequested",
        threadId: crashedThreadId,
        requestId: "req-crash",
        toolName: "Bash",
        input: { command: "ls" },
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(EventStore.layer.pipe(Layer.provide(Database.layer(dbPath)))),
      Effect.runPromise,
    );

    // Phase 2: boot server against the same SQLite file and verify recovery + resume
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
      const feed = yield* openEvents(`${base}/events?threadId=${crashedThreadId}`);

      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped"));

      const recoveredTurn = feed.events.find((s) => s.event._tag === "TurnCompleted")?.event;
      expect(recoveredTurn).toEqual({
        _tag: "TurnCompleted",
        threadId: crashedThreadId,
        turnId: "turn-crash",
        status: "interrupted",
        error: "Server was restarted",
      });

      const turnStart = feed.events.length;
      yield* client.sendTurn({ params: { threadId: crashedThreadId }, payload: { text: "after restart" } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", turnStart));
      expect(calls[0]).toEqual({
        cwd: "/tmp/recover",
        model: "claude-opus-4-5",
        permissionMode: undefined,
        allowDangerouslySkipPermissions: true,
        forwardSubagentText: true,
        sessionId: undefined,
        resume: "ps-crash",
        additionalDirectories: [expect.any(String)],
      });

      yield* allowNext({ client, threadId: crashedThreadId, feed }, turnStart);
      const done = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turnStart));
      expect(done.status).toBe("completed");
    }).pipe(Effect.scoped, Effect.provide(testServer({ query: spyQuery, db: dbPath })), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unexpected SDK stream failure stops the thread cleanly and the next turn resumes it", async () => {
  const spyQuery = makeFakeQuery({
    failOnTurn: (callIndex) => (callIndex === 1 ? new Error("boom") : undefined),
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    yield* client.sendTurn({ params: { threadId }, payload: { text: "crash please" } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped"));

    const postCrashTags = feed.events.map((s) => s.event._tag);
    expect(postCrashTags).toEqual([
      "ThreadStarted",
      "TurnStarted",
      "SessionReady",
      "ProviderError",
      "TurnCompleted",
      "ThreadStopped",
    ]);
    const turnErr = feed.events.find((s) => s.event._tag === "TurnCompleted")?.event;
    expect(turnErr?._tag === "TurnCompleted" && turnErr.status).toBe("error");

    // Sending to the crashed thread resumes a fresh SDK session first, then runs the turn
    const resumeStart = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "try again" } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnStarted", resumeStart));
    expect(feed.events.slice(resumeStart, resumeStart + 2).map((s) => s.event._tag)).toEqual([
      "ThreadResumed",
      "TurnStarted",
    ]);

    yield* allowNext({ client, threadId, feed }, resumeStart);
    const completed = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", resumeStart));
    expect(completed.status).toBe("completed");
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: spyQuery }))));
});

test("an idle thread stops after ThreadIdleTimeout, never mid-turn, and the next turn resumes it", async () => {
  const calls: Array<QuerySpyCall> = [];
  const spyQuery = makeFakeQuery({ onCall: (call) => calls.push(call) });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({
      payload: { provider: "claude", cwd: "/tmp/idle", initialMessage: { text: "turn 1" } },
    });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    // A turn waiting on an approval outlives the timeout without being stopped.
    const approval1 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
    yield* Effect.sleep("600 millis");
    expect(feed.events.some((s) => s.event._tag === "ThreadStopped")).toBe(false);
    yield* client.respondToApproval({
      params: { threadId, requestId: approval1.requestId },
      payload: { decision: "allow" },
    });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

    // Once the turn is over, the idle timer stops the session.
    const stopped = feed.events.length;
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped", stopped));

    // A stopped thread takes the agent's permission mode once it resumes, and ignores interrupts.
    yield* client.updateSettings({ payload: { agents: { claude: { permissionMode: "acceptEdits" } } } });
    yield* client.interrupt({ params: { threadId } });
    expect(calls).toHaveLength(1);

    const resumeStart = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 2" } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnStarted", resumeStart));
    expect(feed.events.slice(resumeStart, resumeStart + 3).map((s) => s.event._tag)).toEqual([
      "ThreadResumed",
      "PermissionModeChanged",
      "TurnStarted",
    ]);
    expect(calls[1]).toMatchObject({ cwd: "/tmp/idle", permissionMode: "acceptEdits", resume: threadId });

    yield* allowNext({ client, threadId, feed }, resumeStart);
    const completed = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", resumeStart));
    expect(completed.status).toBe("completed");

    const missing = yield* Effect.flip(client.sendTurn({ params: { threadId: "missing" }, payload: { text: "hi" } }));
    expect(missing._tag).toBe("ThreadNotFound");
  });

  await Effect.runPromise(
    program.pipe(
      Effect.scoped,
      Effect.provide(
        testServer({ query: spyQuery }).pipe(Layer.provide(Layer.succeed(ThreadIdleTimeout, "300 millis"))),
      ),
    ),
  );
});

test("the permission mode of the settings is taken at start, updated mid-session, and preserved across resume", async () => {
  const calls: Array<QuerySpyCall> = [];
  const modeUpdates: Array<PermissionMode> = [];
  const spyQuery = makeFakeQuery({
    onCall: (call) => calls.push(call),
    onSetPermissionMode: (mode) => modeUpdates.push(mode),
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    yield* client.updateSettings({ payload: { agents: { claude: { permissionMode: "auto" } } } });
    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp/perm" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    expect(calls[0]?.permissionMode).toBe("auto");
    expect(calls[0]?.allowDangerouslySkipPermissions).toBe(true);

    yield* client.updateSettings({ payload: { agents: { claude: { permissionMode: "bypassPermissions" } } } });
    const changed = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "PermissionModeChanged"));
    expect(changed).toEqual({
      _tag: "PermissionModeChanged",
      threadId,
      permissionMode: "bypassPermissions",
    });
    expect(modeUpdates).toEqual(["bypassPermissions"]);

    const stopStart = feed.events.length;
    yield* stopThread(threadId);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped", stopStart));

    const resumeStart = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "go on" } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", resumeStart));
    expect(calls[1]?.permissionMode).toBe("bypassPermissions");
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: spyQuery }))));
});

test("forwards thinking deltas/blocks and subagent messages with parentToolUseId", async () => {
  const spyQuery = makeFakeQuery({
    extraMessages: [
      {
        type: "stream_event",
        parent_tool_use_id: null,
        event: { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Step 1. " } },
      },
      {
        type: "assistant",
        parent_tool_use_id: null,
        message: { content: [{ type: "thinking", thinking: "Step 1. Done.", signature: "sig" }] },
      },
      {
        type: "stream_event",
        parent_tool_use_id: "tu-agent",
        event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Sub " } },
      },
      {
        type: "assistant",
        parent_tool_use_id: "tu-agent",
        message: {
          content: [
            { type: "text", text: "Sub reply" },
            { type: "tool_use", id: "tu-sub-1", name: "Read", input: { file_path: "a.ts" } },
          ],
        },
      },
      {
        type: "user",
        parent_tool_use_id: "tu-agent",
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "tu-sub-1", content: "const a = 1", is_error: false }],
        },
      },
    ],
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    yield* client.sendTurn({ params: { threadId }, payload: { text: "analyze" } });
    yield* allowNext({ client, threadId, feed });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

    const events = feed.events.map((s) => s.event);
    expect(events.find((e) => e._tag === "ThinkingDelta")).toMatchObject({
      _tag: "ThinkingDelta",
      text: "Step 1. ",
    });
    expect(events.find((e) => e._tag === "ThinkingCompleted")).toMatchObject({
      _tag: "ThinkingCompleted",
      text: "Step 1. Done.",
    });
    expect(events.find((e) => e._tag === "MessageDelta" && e.parentToolUseId === "tu-agent")).toMatchObject({
      _tag: "MessageDelta",
      text: "Sub ",
      parentToolUseId: "tu-agent",
    });
    expect(events.find((e) => e._tag === "MessageCompleted" && e.parentToolUseId === "tu-agent")).toMatchObject({
      _tag: "MessageCompleted",
      text: "Sub reply",
      parentToolUseId: "tu-agent",
    });
    expect(events.find((e) => e._tag === "ToolStarted" && e.parentToolUseId === "tu-agent")).toMatchObject({
      _tag: "ToolStarted",
      toolUseId: "tu-sub-1",
      name: "Read",
      parentToolUseId: "tu-agent",
    });
    expect(events.find((e) => e._tag === "ToolCompleted" && e.parentToolUseId === "tu-agent")).toMatchObject({
      _tag: "ToolCompleted",
      toolUseId: "tu-sub-1",
      output: "const a = 1",
      parentToolUseId: "tu-agent",
    });
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: spyQuery }))));
});

test("a thought whose text is withheld is told when it starts and when it is over, not in between", async () => {
  const streamEvent = (event: unknown) => ({ type: "stream_event", parent_tool_use_id: null, event });
  /** As Claude Code tells it with `estimates` of the tokens, each in a piece without text. */
  const thought = (block: Readonly<Record<string, string>>, estimates: number) => [
    streamEvent({ type: "content_block_start", index: 0, content_block: block }),
    ...Array.from({ length: estimates }, () =>
      streamEvent({
        type: "content_block_delta",
        index: 0,
        delta: { type: "thinking_delta", thinking: "", estimated_tokens: 50 },
      }),
    ),
    { type: "assistant", parent_tool_use_id: null, message: { content: [block] } },
  ];
  const spyQuery = makeFakeQuery({
    extraMessages: [
      ...thought({ type: "thinking", thinking: "", signature: "sig" }, 4),
      ...thought({ type: "redacted_thinking", data: "abc" }, 2),
      ...thought({ type: "redacted_thinking", data: "abc" }, 0),
    ],
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    yield* client.sendTurn({ params: { threadId }, payload: { text: "analyze" } });
    yield* allowNext({ client, threadId, feed });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

    const thoughts = feed.events.flatMap(({ event }) =>
      event._tag === "ThinkingDelta" || event._tag === "ThinkingCompleted" ? [[event._tag, event.text]] : [],
    );
    const told = [
      ["ThinkingDelta", ""],
      ["ThinkingCompleted", ""],
    ];
    expect(thoughts).toEqual([...told, ...told, ...told]);
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: spyQuery }))));
});

test("a long tool output reaches clients as a preview, and whole when asked for", async () => {
  const output = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join("\n");
  const queryFn = makeFakeQuery({
    extraMessages: [
      {
        type: "user",
        parent_tool_use_id: null,
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "tu-long", content: output, is_error: false }],
        },
      },
    ],
  });
  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    yield* client.sendTurn({ params: { threadId }, payload: { text: "read" } });
    const isLong = (event: AppEvent) => event._tag === "ToolCompleted" && event.toolUseId === "tu-long";
    yield* Effect.promise(() => feed.waitFor(isLong));

    const { seq, event } = feed.events.find(({ event }) => isLong(event))!;
    expect(event).toMatchObject({
      output: expect.stringMatching(/^line 0\n/),
      cut: { tail: expect.stringMatching(/line 2999$/) },
    });
    expect(yield* client.getToolOutput({ params: { seq } })).toEqual({ output });
    expect(yield* Effect.flip(client.getToolOutput({ params: { seq: 1 } }))).toMatchObject({
      _tag: "ToolOutputNotFound",
      seq: 1,
    });
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: queryFn }))));
});

/** A git repository with one commit on `main`, so worktrees can branch from it. */
const makeRepo = (path: string) => {
  initRepo(path);
  commit(path, "init");
  return path;
};

test("a folder whose name ends in a space or a backslash can be a repository", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-names-test-"));
  try {
    const cwds = ["repo ", "repo\\"].map((name) => makeRepo(join(dir, name)));
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      for (const cwd of cwds) expect((yield* client.addRepository({ payload: { cwd } })).cwd).toBe(cwd);
    }).pipe(Effect.scoped, Effect.provide(testServer({ query: fakeQuery })), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("repositories endpoints manage normalized folders, the events of them, none for a thread, and SQLite persistence", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-repository-test-"));
  const dbPath = join(dir, "state.sqlite");
  const projA = makeRepo(join(dir, "proj-a"));
  const projB = join(dir, "proj-b");
  const projC = makeRepo(join(dir, "proj-c"));

  try {
    // Phase 1: add, idempotently re-add, validate errors, filter events, and remove
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
      const globalFeed = yield* openEvents(`${base}/events`);

      const invalidAdd = yield* Effect.flip(client.addRepository({ payload: { cwd: "   " } }));
      expect(invalidAdd._tag).toBe("InvalidRepositoryPath");

      const missing = yield* Effect.flip(
        client.addRepository({ payload: { cwd: join(dir, "missing"), initGit: true } }),
      );
      expect(missing._tag).toBe("InvalidRepositoryPath");

      const added1 = yield* client.addRepository({ payload: { cwd: `${projA}/` } });
      expect(added1).toEqual({ cwd: projA, seq: 1 });
      const addedEv = yield* Effect.promise(() => globalFeed.waitFor((e) => e._tag === "RepositoryAdded"));
      // The checked-out branch travels with the event
      expect(addedEv).toEqual({
        _tag: "RepositoryAdded",
        repositoryId: expect.any(String),
        cwd: projA,
        branch: "main",
      });

      // Idempotent add returns existing seq and does not append a duplicate event
      const addedDup = yield* client.addRepository({ payload: { cwd: projA } });
      expect(addedDup).toEqual({ cwd: projA, seq: 1 });

      const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: `${projB}/` } });
      const threadFeed = yield* openEvents(`${base}/events?threadId=${threadId}`);
      yield* Effect.promise(() => threadFeed.waitFor((e) => e._tag === "ThreadStarted"));

      const addedC = yield* client.addRepository({ payload: { cwd: projC } });
      expect(addedC.cwd).toBe(projC);
      yield* Effect.promise(() => globalFeed.waitFor((e) => e._tag === "RepositoryAdded" && e.cwd === projC));

      // The folder a thread was started in (proj-b) was added as a repository too, and can be removed
      const isProjB = (e: AppEvent): e is Extract<AppEvent, { _tag: "RepositoryAdded" }> =>
        e._tag === "RepositoryAdded" && e.cwd === projB;
      const { repositoryId } = yield* Effect.promise(() => globalFeed.waitFor(isProjB));
      const isRemoved = (e: AppEvent) => e._tag === "RepositoryRemoved" && e.repositoryId === repositoryId;
      yield* client.removeRepository({ query: { cwd: projB } });
      yield* Effect.promise(() => globalFeed.waitFor(isRemoved));

      // Missing / invalid remove errors
      const missingRemove = yield* Effect.flip(client.removeRepository({ query: { cwd: projB } }));
      expect(missingRemove._tag).toBe("RepositoryNotFound");
      const invalidRemove = yield* Effect.flip(client.removeRepository({ query: { cwd: "  " } }));
      expect(invalidRemove._tag).toBe("InvalidRepositoryPath");

      // A thread's events saw only ThreadStarted, never RepositoryAdded/RepositoryRemoved
      expect(threadFeed.events.map((s) => s.event._tag)).toEqual(["ThreadStarted"]);
      expect(globalFeed.events.filter((s) => s.event._tag === "RepositoryAdded")).toHaveLength(3);

      // It is the same repository when a thread is started there again
      const since = globalFeed.events.length;
      yield* client.startThread({ payload: { provider: "claude", cwd: projB } });
      expect(yield* Effect.promise(() => globalFeed.waitFor(isProjB, since))).toMatchObject({ repositoryId });
      expect(yield* Effect.promise(() => globalFeed.waitFor((e) => e._tag === "ThreadStarted", since))).toMatchObject({
        repositoryId,
      });
      yield* client.removeRepository({ query: { cwd: projB } });
    }).pipe(Effect.scoped, Effect.provide(testServer({ query: fakeQuery, db: dbPath })), Effect.runPromise);

    // Phase 2: restart against same SQLite file and verify persisted repositories
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);

      // proj-a survived restart with its original seq=1
      const persisted = yield* client.addRepository({ payload: { cwd: projA } });
      expect(persisted).toEqual({ cwd: projA, seq: 1 });

      // proj-b was removed before restart so removing it again fails with 404
      const removedBeforeRestart = yield* Effect.flip(client.removeRepository({ query: { cwd: projB } }));
      expect(removedBeforeRestart._tag).toBe("RepositoryNotFound");

      // proj-c survived restart and can now be removed
      yield* client.removeRepository({ query: { cwd: projC } });
    }).pipe(Effect.scoped, Effect.provide(testServer({ query: fakeQuery, db: dbPath })), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a folder without git becomes a repository only when asked, and keeps its files uncommitted", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-init-test-")));
  try {
    const plain = join(dir, "plain");
    mkdirSync(plain);
    writeFileSync(join(plain, "notes.txt"), "mine");
    const outer = makeRepo(join(dir, "outer"));
    const inner = join(outer, "packages", "inner");
    mkdirSync(inner, { recursive: true });

    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const refused = (cwd: string) => Effect.flip(client.addRepository({ payload: { cwd } }));
      expect(yield* refused(plain)).toMatchObject({ _tag: "RepositoryNeedsGit", cwd: plain, outerRepository: null });
      expect(yield* refused(inner)).toMatchObject({ _tag: "RepositoryNeedsGit", cwd: inner, outerRepository: outer });
      expect(existsSync(join(plain, ".git"))).toBe(false);

      expect((yield* client.addRepository({ payload: { cwd: plain, initGit: true } })).cwd).toBe(plain);
      expect(git(plain, "status", "--porcelain")).toBe("?? notes.txt");
      // There is a commit for a worktree to start from.
      const worktree = yield* client.createWorktree({ payload: { repositoryCwd: plain } });
      expect(existsSync(worktree.path)).toBe(true);

      // A repository stays as it is.
      yield* client.addRepository({ payload: { cwd: outer, initGit: true } });
      expect(git(outer, "log", "--format=%s")).toBe("init");
    }).pipe(
      Effect.scoped,
      Effect.provide(testServer({ query: fakeQuery, worktreeRoot: join(dir, "worktrees") })),
      Effect.runPromise,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("renameRepository gives a repository another name, which it keeps when it is removed and added again", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-rename-test-"));
  try {
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const cwd = join(dir, "app");
      yield* client.createRepository({ payload: { cwd } });
      const names = client
        .listRepositories()
        .pipe(
          Effect.map(({ repositories }) =>
            repositories.map((repository) => [repository.name, repositoryName(repository)]),
          ),
        );
      expect(yield* names).toEqual([[null, "app"]]);

      yield* client.renameRepository({ payload: { cwd, name: "  私の \n アプリ " } });
      expect(yield* names).toEqual([["私の アプリ", "私の アプリ"]]);
      expect(existsSync(cwd)).toBe(true);
      yield* client.removeRepository({ query: { cwd } });
      expect(yield* Effect.flip(client.renameRepository({ payload: { cwd, name: "x" } }))).toMatchObject({
        _tag: "RepositoryNotFound",
      });
      yield* client.addRepository({ payload: { cwd } });
      expect(yield* names).toEqual([["私の アプリ", "私の アプリ"]]);

      // Its folder's name is none of its own, nor is a blank one.
      for (const name of ["app", " "]) {
        yield* client.renameRepository({ payload: { cwd, name: "Other" } });
        yield* client.renameRepository({ payload: { cwd, name } });
        expect(yield* names).toEqual([[null, "app"]]);
      }
    }).pipe(Effect.scoped, Effect.provide(testServer({ query: fakeQuery })), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("createRepository makes a folder with a repository, and touches nothing that is there", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-create-test-"));
  try {
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const cwd = join(dir, "新しい repository");
      expect((yield* client.createRepository({ payload: { cwd } })).cwd).toBe(cwd);
      expect(git(cwd, "log", "--format=%s")).toBe("Initial commit");
      expect((yield* client.listRepositories()).repositories.map((repository) => repository.cwd)).toEqual([cwd]);

      const again = yield* Effect.flip(client.createRepository({ payload: { cwd } }));
      expect(again).toMatchObject({ _tag: "RepositoryFolderExists", cwd });
      expect(existsSync(join(cwd, ".git"))).toBe(true);

      const nowhere = yield* Effect.flip(client.createRepository({ payload: { cwd: join(dir, "missing", "new") } }));
      expect(nowhere._tag).toBe("RepositorySetupFailed");
      const blank = yield* Effect.flip(client.createRepository({ payload: { cwd: "  " } }));
      expect(blank._tag).toBe("InvalidRepositoryPath");
    }).pipe(Effect.scoped, Effect.provide(testServer({ query: fakeQuery })), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("changeRepositoryIcon takes a character or a small PNG, which the repository keeps when it is added again", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-icon-test-"));
  try {
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const cwd = join(dir, "app");
      yield* client.createRepository({ payload: { cwd } });
      const icon = client.listRepositories().pipe(Effect.map(({ repositories }) => repositories[0]?.icon));
      const change = (icon: string | null) => client.changeRepositoryIcon({ payload: { cwd, icon } });
      expect(yield* icon).toBeNull();

      const pngUrl = (bytes: ReadonlyArray<number>) =>
        `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...bytes]).toString("base64")}`;
      for (const valid of ["🚀", "👨‍👩‍👧‍👦", "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "A", pngUrl([1, 2, 3])]) {
        yield* change(valid);
        expect(yield* icon).toBe(valid);
      }
      const large = pngUrl(new Array<number>(80_000).fill(0));
      for (const invalid of ["", " ", "🚀🚀", "app", "data:image/png;base64,AAAA", "data:text/html,x", large]) {
        expect(yield* Effect.flip(change(invalid))).toMatchObject({ _tag: "InvalidRepositoryIcon" });
      }
      yield* client.removeRepository({ query: { cwd } });
      expect(yield* Effect.flip(change("🚀"))).toMatchObject({ _tag: "RepositoryNotFound" });
      yield* client.addRepository({ payload: { cwd } });
      expect(yield* icon).toBe(pngUrl([1, 2, 3]));
      yield* change(null);
      expect(yield* icon).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(testServer({ query: fakeQuery })), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("createWorktree lays out <root>/<repository>/<worktree>, separates same-named repositories, and follows the worktree root setting", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-worktree-test-"));
  const root = join(dir, "worktrees");
  const repoA = makeRepo(join(dir, "work", "app"));
  const repoB = makeRepo(join(dir, "personal", "app"));
  // "taken" already exists as a branch in repoA, so the generator's first name is skipped
  git(repoA, "branch", "taken");
  const names = ["taken", "wt-1", "wt-2", "wt-3", "wt-4"];

  try {
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
      const feed = yield* openEvents(`${base}/events`);

      const notAdded = yield* Effect.flip(client.createWorktree({ payload: { repositoryCwd: repoA } }));
      expect(notAdded._tag).toBe("RepositoryNotFound");

      yield* client.addRepository({ payload: { cwd: repoA } });
      yield* client.addRepository({ payload: { cwd: repoB } });

      const wt1 = yield* client.createWorktree({ payload: { repositoryCwd: repoA } });
      expect(wt1.branch).toBe("wt-1");
      expect(wt1.path).toBe(join(root, "app", "wt-1"));
      expect(existsSync(join(wt1.path, ".git"))).toBe(true);
      expect(git(wt1.path, "symbolic-ref", "--short", "HEAD")).toBe("wt-1");
      expect(readFileSync(join(root, "app", repositoryMarkerFile), "utf8").trim()).toBe(repoA);

      // A second repository with the same folder name gets its own folder
      const wt2 = yield* client.createWorktree({ payload: { repositoryCwd: repoB } });
      expect(wt2.path).toBe(join(root, "app-2", "wt-2"));
      expect(readFileSync(join(root, "app-2", repositoryMarkerFile), "utf8").trim()).toBe(repoB);

      // The first repository keeps using its folder
      const wt3 = yield* client.createWorktree({ payload: { repositoryCwd: repoA } });
      expect(wt3.path).toBe(join(root, "app", "wt-3"));

      const created = yield* Effect.promise(() =>
        feed.waitFor((e) => e._tag === "WorktreeCreated" && e.branch === "wt-3"),
      );
      expect(created).toEqual({
        _tag: "WorktreeCreated",
        worktreeId: expect.any(String),
        repositoryId: expect.any(String),
        path: wt3.path,
        branch: "wt-3",
      });

      // A thread in a worktree belongs to the worktree's repository, not to a repository of its own
      yield* client.startThread({ payload: { provider: "claude", cwd: wt1.path } });
      const notRepository = yield* Effect.flip(client.removeRepository({ query: { cwd: wt1.path } }));
      expect(notRepository._tag).toBe("RepositoryNotFound");

      // Settings: relative paths are rejected, `~` expands, a new root takes effect for the next worktree
      const invalid = yield* Effect.flip(client.updateSettings({ payload: { worktreeRoot: "relative/dir" } }));
      expect(invalid._tag).toBe("InvalidSettings");
      const tilde = yield* client.updateSettings({ payload: { worktreeRoot: "~/somewhere/" } });
      expect(tilde.settings.worktreeRoot).toBe(join(homedir(), "somewhere"));

      const otherRoot = join(dir, "other-root");
      const updated = yield* client.updateSettings({ payload: { worktreeRoot: otherRoot } });
      expect(updated.settings).toEqual({
        ...defaultSettings,
        worktreeRoot: otherRoot,
      });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SettingsUpdated" && e.worktreeRoot === otherRoot));

      const wt4 = yield* client.createWorktree({ payload: { repositoryCwd: repoA } });
      expect(wt4).toMatchObject({ branch: "wt-4", path: join(otherRoot, "app", "wt-4") });

      expect(yield* client.getSettings()).toEqual({ settings: updated.settings });
      const { repositories } = yield* client.listRepositories();
      expect(repositories.map(({ cwd }) => cwd)).toEqual([repoA, repoB]);

      // An empty value goes back to the default root
      const reset = yield* client.updateSettings({ payload: { worktreeRoot: "  " } });
      expect(reset.settings.worktreeRoot).toBeNull();

      const worktreeList = git(repoA, "worktree", "list", "--porcelain");
      expect(worktreeList).toContain(wt1.path);
      expect(worktreeList).toContain(wt4.path);
    }).pipe(
      Effect.scoped,
      Effect.provide(testServer({ query: fakeQuery, worktreeRoot: root }).pipe(withNames(...names))),
      Effect.runPromise,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("removeWorktree deletes its threads and branch when the settings are on, keeps them when they are off, and tolerates a folder removed by hand", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-worktree-remove-test-"));
  const root = join(dir, "worktrees");
  const repo = makeRepo(join(dir, "app"));
  const names = ["wt-a", "wt-b", "wt-c"];

  try {
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
      const feed = yield* openEvents(`${base}/events`);

      yield* client.addRepository({ payload: { cwd: repo } });
      const wtA = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
      const wtB = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
      const wtC = yield* client.createWorktree({ payload: { repositoryCwd: repo } });

      yield* client.updateSettings({ payload: { deleteThreadsWithWorktree: true } });

      // A running session in wt-a, uncommitted work in it, and a thread in the repository folder
      const { threadId: threadA } = yield* client.startThread({ payload: { provider: "claude", cwd: wtA.path } });
      const { threadId: threadRoot } = yield* client.startThread({ payload: { provider: "claude", cwd: repo } });
      writeFileSync(join(wtA.path, "dirty.txt"), "uncommitted");

      // The repository folder itself is not a removable worktree
      const rootRemove = yield* Effect.flip(client.removeWorktree({ query: { path: repo } }));
      expect(rootRemove._tag).toBe("WorktreeNotFound");

      // A commit only on wt-a: the branch is force-deleted anyway
      commit(wtA.path, "wip");
      expect(yield* client.removeWorktree({ query: { path: `${wtA.path}/` } })).toEqual({});
      expect(existsSync(wtA.path)).toBe(false);
      expect(git(repo, "worktree", "list", "--porcelain")).not.toContain(wtA.path);
      expect(git(repo, "branch", "--list", "wt-a")).toBe("");

      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "WorktreeRemoved"));
      const tagsForA = feed.events
        .filter((s) => "threadId" in s.event && s.event.threadId === threadA)
        .map((s) => s.event._tag);
      expect(tagsForA).toEqual(["ThreadStarted", "ThreadStopped", "ThreadDeleted"]);
      const idx = (tag: string) => feed.events.findIndex((s) => s.event._tag === tag);
      expect(idx("ThreadDeleted")).toBeLessThan(idx("WorktreeRemoved"));

      // The deleted thread's history is gone from the log
      const replayA = yield* client.getThreadEvents({ params: { threadId: threadA }, query: { after: 0 } });
      expect(replayA.events).toEqual([]);
      const gone = yield* Effect.flip(client.sendTurn({ params: { threadId: threadA }, payload: { text: "hi" } }));
      expect(gone._tag).toBe("ThreadNotFound");

      const again = yield* Effect.flip(client.removeWorktree({ query: { path: wtA.path } }));
      expect(again._tag).toBe("WorktreeNotFound");

      // With the settings off, threads stay (stopped and read-only) and so does the branch
      const updated = yield* client.updateSettings({
        payload: { deleteThreadsWithWorktree: false, deleteBranchWithWorktree: false },
      });
      expect(updated.settings).toEqual({
        ...defaultSettings,
        deleteBranchWithWorktree: false,
      });
      const { threadId: threadB } = yield* client.startThread({ payload: { provider: "claude", cwd: wtB.path } });
      expect(yield* client.removeWorktree({ query: { path: wtB.path } })).toEqual({});
      expect(existsSync(wtB.path)).toBe(false);
      expect(git(repo, "branch", "--list", "wt-b")).toContain("wt-b");
      const archived = yield* Effect.flip(client.sendTurn({ params: { threadId: threadB }, payload: { text: "hi" } }));
      expect(archived._tag).toBe("ThreadArchived");

      // A folder deleted outside the app is still removed cleanly. Its branch, now checked out
      // in the repository folder, can't be deleted: that is reported, and the worktree is gone anyway.
      yield* client.updateSettings({ payload: { deleteBranchWithWorktree: true } });
      rmSync(wtC.path, { recursive: true, force: true });
      git(repo, "worktree", "prune");
      git(repo, "switch", "-q", "wt-c");
      const removedC = yield* client.removeWorktree({ query: { path: wtC.path } });
      expect(removedC.branchError).toContain("wt-c");
      expect(git(repo, "worktree", "list", "--porcelain")).not.toContain(wtC.path);
      git(repo, "switch", "-q", "main");

      // Threads elsewhere are untouched
      const { events } = yield* client.getThreadEvents({ params: { threadId: threadRoot }, query: { after: 0 } });
      expect(events.map(({ event }) => event._tag)).toEqual(["ThreadStarted"]);
    }).pipe(
      Effect.scoped,
      Effect.provide(testServer({ query: fakeQuery, worktreeRoot: root }).pipe(withNames(...names))),
      Effect.runPromise,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("claude suggestions emit ApprovalRequested.options and return updatedPermissions when allow_always is selected", async () => {
  const permissionResults: Array<unknown> = [];
  const suggestions = [
    {
      type: "addRules",
      rules: [{ toolName: "Bash", ruleContent: "git:*" }],
      behavior: "allow",
      destination: "session",
    },
  ];

  const queryWithSuggestions = makeFakeQuery({
    tool: { name: "Bash", input: { command: "git status" }, suggestions },
    onDecision: (decision) => permissionResults.push(decision),
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    yield* client.sendTurn({ params: { threadId }, payload: { text: "check git" } });
    const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
    expect(approval.options).toEqual([
      { id: "allow_once", label: "Allow once", kind: "allow_once" },
      {
        id: "allow_always",
        label: "Allow for this session",
        kind: "allow_always",
        description: "Bash(git:*)",
      },
      { id: "deny", label: "Deny", kind: "reject_once" },
    ]);

    yield* client.respondToApproval({
      params: { threadId, requestId: approval.requestId },
      payload: { decision: "allow", optionId: "allow_always" },
    });

    const resolved = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalResolved"));
    expect(resolved).toEqual({
      _tag: "ApprovalResolved",
      threadId,
      requestId: approval.requestId,
      decision: "allow",
      optionId: "allow_always",
    });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
    expect(permissionResults).toEqual([{ behavior: "allow", updatedPermissions: suggestions }]);
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: queryWithSuggestions }))));
});

test("claude AskUserQuestion forwards answers via updatedInput on approval response", async () => {
  const permissionResults: Array<unknown> = [];
  const questionInput = {
    questions: [
      {
        question: "Which framework?",
        header: "Framework",
        options: [
          { label: "Effect", description: "Typed functional TS" },
          { label: "Plain TS", description: "No runtime deps" },
        ],
        multiSelect: false,
      },
    ],
  };

  const queryWithQuestion = makeFakeQuery({
    tool: { name: "AskUserQuestion", input: questionInput },
    onDecision: (decision) => permissionResults.push(decision),
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    yield* client.sendTurn({ params: { threadId }, payload: { text: "ask me" } });
    const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
    expect(approval.toolName).toBe("AskUserQuestion");
    expect(approval.options).toBeUndefined();

    yield* client.respondToApproval({
      params: { threadId, requestId: approval.requestId },
      payload: { decision: "allow", answers: { "Which framework?": "Effect" } },
    });

    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
    expect(permissionResults).toEqual([
      {
        behavior: "allow",
        updatedInput: { ...questionInput, answers: { "Which framework?": "Effect" } },
      },
    ]);
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: queryWithQuestion }))));
});

test("the models are asked of a Claude without the user's hooks and MCP servers, also while a session hangs", async () => {
  const probes: Array<Record<string, unknown>> = [];
  const model = { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default", description: "" };
  const queryFn = (({ prompt, options }: any) => {
    const probe = options.persistSession === false;
    if (probe) probes.push(options);
    return Object.assign(makeFakeQuery()({ prompt, options }), {
      supportedModels: () => (probe ? Promise.resolve([model]) : new Promise(() => {})),
    });
  }) as unknown as typeof query;
  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const { providers } = yield* client.listProviderModels({});
    expect(providers.find((p) => p.provider === "claude")).toMatchObject({ error: null, models: [{ id: "default" }] });
    expect(probes).toMatchObject([
      { strictMcpConfig: true, settingSources: ["user"], settings: { disableAllHooks: true } },
    ]);
  }).pipe(Effect.scoped, Effect.provide(testServer({ query: queryFn })), Effect.runPromise);
}, 15_000);

test("provider models endpoint caches successful fetches and refreshProviderModels re-fetches", async () => {
  let fetchCount = 0;
  const spyQuery = makeFakeQuery({
    supportedModels: async () => {
      fetchCount++;
      return [
        {
          value: "default",
          resolvedModel: "claude-opus-5-5",
          displayName: "Default (recommended)",
          description: `Fetch #${fetchCount}`,
          supportsEffort: true,
          supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"],
        },
        {
          value: "sonnet",
          resolvedModel: "claude-sonnet-5-5",
          displayName: "Sonnet 5.5",
          description: "Fast",
        },
      ];
    },
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);

    const first = yield* client.listProviderModels({});
    expect(fetchCount).toBe(1);
    const claude1 = first.providers.find((p) => p.provider === "claude");
    expect(claude1?.permissionModes.map(({ id, name }) => [id, name])).toEqual([
      ["default", "Manual"],
      ["acceptEdits", "Accept edits"],
      ["auto", "Auto"],
      ["plan", "Plan"],
      ["dontAsk", "Don't ask"],
      ["bypassPermissions", "Bypass permissions"],
    ]);
    expect(claude1).toEqual({
      provider: "claude",
      permissionModes: expect.any(Array),
      defaultModelId: "default",
      defaultEffort: null,
      error: null,
      models: [
        {
          id: "default",
          name: "CLI default",
          description: `Fetch #1`,
          resolvedModel: "claude-opus-5-5",
          supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
        },
        {
          id: "sonnet",
          name: "Sonnet 5.5",
          description: "Fast",
          resolvedModel: "claude-sonnet-5-5",
        },
      ],
    });
    const agy1 = first.providers.find((p) => p.provider === "antigravity");
    expect(agy1?.models).toEqual([]);
    expect(agy1?.error).toContain("This test has no Antigravity");

    // Cached Claude result is reused; failed Antigravity retries.
    const second = yield* client.listProviderModels({});
    expect(fetchCount).toBe(1);
    expect(second.providers.find((p) => p.provider === "claude")?.models[0]?.description).toBe("Fetch #1");

    // Explicit refresh re-fetches Claude too.
    const refreshed = yield* client.refreshProviderModels({});
    expect(fetchCount).toBe(2);
    expect(refreshed.providers.find((p) => p.provider === "claude")?.models[0]?.description).toBe("Fetch #2");

    // Which is what one who asks for that agent alone gets.
    const claude = yield* client.getProviderModels({ params: { provider: "claude" } });
    expect(claude).toEqual(refreshed.providers.find((p) => p.provider === "claude")!);
    expect(fetchCount).toBe(2);
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: spyQuery }))));
});

test("the models of an agent are there while another never answers", async () => {
  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const all = yield* Effect.forkScoped(client.listProviderModels({}));
    const claude = yield* client.getProviderModels({ params: { provider: "claude" } });
    expect(claude).toMatchObject({ provider: "claude", error: null, defaultModelId: "default" });
    expect(all.pollUnsafe()).toBeUndefined();
  }).pipe(
    Effect.scoped,
    Effect.provide(testServer({ query: makeFakeQuery(), acp: () => Effect.never })),
    Effect.runPromise,
  );
});

test("setModel and setEffort update an active thread, are refused in a running turn and an archived thread, and hold across a resume", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-model-test-"));
  const root = join(dir, "worktrees");
  const repo = makeRepo(join(dir, "app"));
  const calls: Array<QuerySpyCall> = [];
  const modelCalls: Array<string | undefined> = [];
  const flagUpdates: Array<Record<string, unknown>> = [];
  const spyQuery = makeFakeQuery({
    onCall: (call) => calls.push(call),
    onSetModel: (model) => modelCalls.push(model),
    onApplyFlagSettings: (settings) => flagUpdates.push(settings),
  });

  try {
    const program = Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

      const setBoth = (threadId: string, model: string, effort: EffortLevel) =>
        [
          client.setModel({ params: { threadId }, payload: { model } }),
          client.setEffort({ params: { threadId }, payload: { effort } }),
        ] as const;
      for (const change of setBoth("missing", "sonnet", "high")) {
        expect((yield* Effect.flip(change))._tag).toBe("ThreadNotFound");
      }

      const { threadId } = yield* client.startThread({
        payload: { provider: "claude", cwd: repo, model: "opus", effort: "medium" },
      });
      const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

      expect(calls[0]).toMatchObject({ model: "opus", effort: "medium" });
      const changesAfter = Effect.fnUntraced(function* (from: number) {
        yield* Effect.promise(() => feed.waitFor((e) => e._tag === "EffortChanged", from));
        const added = feed.events.slice(from).map(({ event }) => event);
        return added.filter(({ _tag }) => _tag === "ModelChanged" || _tag === "EffortChanged");
      });

      const activeIdx = feed.events.length;
      yield* Effect.all(setBoth(threadId, "sonnet", "xhigh"));
      expect(yield* changesAfter(activeIdx)).toEqual([
        { _tag: "ModelChanged", threadId, model: "sonnet" },
        { _tag: "EffortChanged", threadId, effort: "xhigh" },
      ]);
      expect(modelCalls).toEqual(["sonnet"]);
      expect(flagUpdates).toEqual([{ effortLevel: "xhigh" }]);

      yield* client.sendTurn({ params: { threadId }, payload: { text: "running turn" } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
      for (const change of setBoth(threadId, "haiku", "low")) {
        expect((yield* Effect.flip(change))._tag).toBe("TurnInProgress");
      }
      yield* allowNext({ client, threadId, feed });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

      // A stopped thread takes note of the changes, and resumes with them
      const stopIdx = feed.events.length;
      yield* stopThread(threadId);
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped", stopIdx));

      const stoppedIdx = feed.events.length;
      yield* Effect.all(setBoth(threadId, "haiku", "max"));
      expect(yield* changesAfter(stoppedIdx)).toEqual([
        { _tag: "ModelChanged", threadId, model: "haiku" },
        { _tag: "EffortChanged", threadId, effort: "max" },
      ]);

      const resumeIdx = feed.events.length;
      yield* client.sendTurn({ params: { threadId }, payload: { text: "go on" } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", resumeIdx));
      expect(calls[1]).toMatchObject({ model: "haiku", effort: "max" });

      yield* client.addRepository({ payload: { cwd: repo } });
      const wt = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
      const { threadId: wtThread } = yield* client.startThread({ payload: { provider: "claude", cwd: wt.path } });
      yield* client.removeWorktree({ query: { path: wt.path } });
      for (const change of setBoth(wtThread, "sonnet", "low")) {
        expect((yield* Effect.flip(change))._tag).toBe("ThreadArchived");
      }
    });

    await Effect.runPromise(
      program.pipe(Effect.scoped, Effect.provide(testServer({ query: spyQuery, worktreeRoot: root }))),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a mode, model or effort Claude refuses leaves the thread as it was, with the reason", async () => {
  const refuse = (reason: string) => () => {
    throw new Error(reason);
  };
  const refusingQuery = makeFakeQuery({
    onSetPermissionMode: refuse("mode not allowed"),
    onSetModel: refuse("no such model"),
    onApplyFlagSettings: refuse("no such effort"),
  });
  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const params = { threadId };
    yield* client.updateSettings({ payload: { agents: { claude: { permissionMode: "plan" } } } });
    yield* client.setModel({ params, payload: { model: "sonnet" } });
    yield* client.setEffort({ params, payload: { effort: "high" } });

    const { events } = yield* client.getThreadEvents({ params, query: { after: 0 } });
    expect(events.map(({ event }) => event).filter((event) => event._tag !== "ThreadStarted")).toEqual([
      { _tag: "ProviderError", threadId, message: "Failed to change permission mode: mode not allowed" },
      { _tag: "ProviderError", threadId, message: "Failed to change model: no such model" },
      { _tag: "ProviderError", threadId, message: "Failed to change effort level: no such effort" },
    ]);
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: refusingQuery }))));
});

test("per-agent settings trim visibleModels, and apply to new, active and stopped threads", async () => {
  const calls: Array<QuerySpyCall> = [];
  const modeUpdates: Array<PermissionMode> = [];
  const spyQuery = makeFakeQuery({
    onCall: (call) => calls.push(call),
    onSetPermissionMode: (mode) => modeUpdates.push(mode),
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    // visibleModels trims whitespace and deduplicates
    const updated = yield* client.updateSettings({
      payload: {
        agents: {
          claude: {
            permissionMode: "acceptEdits",
            visibleModels: ["  sonnet ", "", "opus", "sonnet"],
          },
        },
      },
    });
    expect(updated.settings.agents.claude).toEqual({
      permissionMode: "acceptEdits",
      defaultModel: null,
      defaultEffort: null,
      visibleModels: ["sonnet", "opus"],
    });
    expect(updated.settings.agents.antigravity).toEqual(defaultSettings.agents.antigravity);

    const { threadId: t1 } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp/a" } });
    expect(calls[0]?.permissionMode).toBe("acceptEdits");
    const { threadId: t2 } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp/b" } });

    const feed1 = yield* openEvents(`${base}/events?threadId=${t1}`);
    const feed2 = yield* openEvents(`${base}/events?threadId=${t2}`);

    // Stop t2 before updating agent settings; keep t1 active
    yield* stopThread(t2);
    yield* Effect.promise(() => feed2.waitFor((e) => e._tag === "ThreadStopped"));

    // Updating agent permissionMode updates active t1 immediately
    const beforeSettingsIdx1 = feed1.events.length;
    yield* client.updateSettings({
      payload: { agents: { claude: { permissionMode: "auto" } } },
    });
    const modeChanged1 = yield* Effect.promise(() =>
      feed1.waitFor((e) => e._tag === "PermissionModeChanged", beforeSettingsIdx1),
    );
    expect(modeChanged1).toEqual({ _tag: "PermissionModeChanged", threadId: t1, permissionMode: "auto" });
    expect(modeUpdates).toEqual(["auto"]);

    // Stopped t2 picks up "auto" when resumed (settings update seq > t2's permissionModeSeq)
    const resumeIdx2 = feed2.events.length;
    yield* client.sendTurn({ params: { threadId: t2 }, payload: { text: "go on" } });
    yield* Effect.promise(() => feed2.waitFor((e) => e._tag === "ThreadResumed", resumeIdx2));
    expect(calls[2]?.permissionMode).toBe("auto");
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: spyQuery }))));
});

test("per-agent settings validate defaultEffort, normalize defaultModel, and apply defaults to startThread", async () => {
  const calls: Array<QuerySpyCall> = [];
  const spyQuery = makeFakeQuery({ onCall: (call) => calls.push(call) });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);

    const badEffort = yield* Effect.flip(
      client.updateSettings({
        payload: { agents: { antigravity: { defaultEffort: "max" } } },
      }),
    );
    expect(badEffort._tag).toBe("InvalidSettings");

    const updated = yield* client.updateSettings({
      payload: {
        agents: {
          claude: {
            defaultModel: "  sonnet  ",
            defaultEffort: "high",
          },
        },
      },
    });
    expect(updated.settings.agents.claude).toEqual({
      permissionMode: "bypassPermissions",
      defaultModel: "sonnet",
      defaultEffort: "high",
      visibleModels: null,
    });

    // startThread without model/effort inherits configured defaults
    yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp/defaults-a" } });
    expect(calls[0]).toMatchObject({ model: "sonnet", effort: "high" });

    // Explicit values in startThread override agent defaults
    yield* client.startThread({
      payload: { provider: "claude", cwd: "/tmp/defaults-b", model: "opus", effort: "low" },
    });
    expect(calls[1]).toMatchObject({ model: "opus", effort: "low" });
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: spyQuery }))));
});

test("listProviderSkills offers the Claude skills a message can start with, read in the given folder", async () => {
  const calls: Array<string | undefined> = [];
  let closed = 0;
  const spyQuery = makeFakeQuery({
    onCall: (call) => calls.push(call.cwd),
    onClose: () => closed++,
    commands: {
      supported: ["clear", "review", "deploy"],
      skills: [
        { name: "deploy", description: "Ship it (repository)" },
        { name: "deploy", description: "Ship it (user)" },
        { name: "agent-only", description: "Not for people" },
        { name: "review", description: "Review the diff", builtin: true },
      ],
    },
  });

  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const { skills } = yield* client.listProviderSkills({
      params: { provider: "claude" },
      query: { cwd: "/tmp/repo" },
    });
    expect(skills).toEqual([
      { name: "deploy", description: "Ship it (repository)", builtin: false },
      { name: "review", description: "Review the diff", builtin: true },
    ]);
    expect(calls).toEqual(["/tmp/repo"]);
    expect(closed).toBe(1);
  }).pipe(Effect.scoped, Effect.provide(testServer({ query: spyQuery })), Effect.runPromise);
});

test("listProviderSkills reports why the agent could not be asked", async () => {
  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    for (const [provider, reason] of [
      ["claude", "no commands"],
      ["antigravity", "This test has no Antigravity"],
    ] as const) {
      const error = yield* Effect.flip(client.listProviderSkills({ params: { provider }, query: { cwd: "/tmp" } }));
      expect(error).toMatchObject({ _tag: "ProviderSkillsFailed", provider, message: expect.stringContaining(reason) });
    }
  }).pipe(Effect.scoped, Effect.provide(testServer({ query: fakeQuery })), Effect.runPromise);
});

test("getProviderUsage tells what is used of the plan, or why that can't be told", async () => {
  let closed = 0;
  const fiveHour = { utilization: 12, resets_at: null };
  const spyQuery = makeFakeQuery({
    onClose: () => closed++,
    usage: async () => ({ rate_limits: { five_hour: fiveHour } }),
  });
  const read = (queryFn: typeof query) =>
    Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      return yield* client.getProviderUsage({ params: { provider: "claude" } });
    }).pipe(Effect.scoped, Effect.provide(testServer({ query: queryFn })), Effect.runPromise);

  expect(await read(spyQuery)).toEqual({
    windows: [{ kind: "fiveHour", models: null, usedPercent: 12, resetsAt: null }],
    error: null,
  });
  expect(closed).toBe(1);
  const failed = await read(fakeQuery);
  expect(failed.windows).toEqual([]);
  expect(failed.error).toContain("no usage");
});

test("files sent with a message reach Claude, show in the log, and go away with their thread", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-sent-files-"));
  const repo = makeRepo(join(dir, "app"));
  const calls: Array<QuerySpyCall> = [];
  const messages: Array<SDKUserMessage["message"]["content"]> = [];
  const query = makeFakeQuery({
    onCall: (call) => calls.push(call),
    onMessage: ({ message }) => messages.push(message.content),
  });
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const notes = new TextEncoder().encode("hello");

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
    const image = yield* client.uploadAttachment({
      query: { name: "画面 1.png", mimeType: "image/png" },
      payload: png,
    });
    expect(image).toEqual({ id: expect.any(String), name: "画面 1.png", mimeType: "image/png", size: 7 });
    const page = yield* client.uploadAttachment({
      query: { name: '../a"b.html', mimeType: "text/html; charset=utf-8" },
      payload: notes,
    });

    const served = yield* Effect.promise(() => fetch(`${base}/attachments/${image.id}`));
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(yield* Effect.promise(() => served.arrayBuffer()))).toEqual(png);
    const servedThumb = yield* Effect.promise(() => fetch(`${base}/attachments/${image.id}?thumbnail=1`));
    expect(servedThumb.status).toBe(200);
    expect(servedThumb.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(yield* Effect.promise(() => servedThumb.arrayBuffer()))).toEqual(png);
    // Nothing but an image is served as what its uploader called it.
    const servedPage = yield* Effect.promise(() => fetch(`${base}/attachments/${page.id}`));
    expect(servedPage.headers.get("content-type")).toBe("application/octet-stream");
    for (const id of ["nope", "..%2Fstate", crypto.randomUUID()]) {
      const missing = yield* Effect.promise(() => fetch(`${base}/attachments/${id}`));
      expect(missing.status).toBe(404);
    }

    yield* client.addRepository({ payload: { cwd: repo } });
    const { path: cwd } = yield* client.createWorktree({ payload: { repositoryCwd: repo } });
    const { threadId } = yield* client.startThread({
      payload: { provider: "claude", cwd, initialMessage: { text: "look", attachmentIds: [image.id, page.id] } },
    });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    const started = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnStarted"));
    expect(started).toMatchObject({ text: "look", attachments: [image, page] });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));

    const directory = calls[0]!.additionalDirectories![0]!;
    const pagePath = join(directory, page.id, "_a_b.html");
    expect(messages).toEqual([
      [
        {
          type: "image",
          source: { type: "base64", media_type: "image/png", data: Buffer.from(png).toString("base64") },
        },
        {
          type: "text",
          text: `look\n\n[Attached image: ${join(directory, image.id, "画面 1.png")}]\n@"${pagePath}"`,
        },
      ],
    ]);
    expect(readFileSync(pagePath, "utf8")).toBe("hello");

    yield* client.updateSettings({ payload: { deleteThreadsWithWorktree: true } });
    yield* client.removeWorktree({ query: { path: cwd } });
    expect(existsSync(pagePath)).toBe(false);
    const gone = yield* Effect.promise(() => fetch(`${base}/attachments/${image.id}`));
    expect(gone.status).toBe(404);
  });

  try {
    await program.pipe(
      Effect.scoped,
      Effect.provide(testServer({ query, worktreeRoot: join(dir, "worktrees") })),
      Effect.runPromise,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a message needs text or files, and a missing file stops it before its thread starts", async () => {
  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
    const post = (path: string, body: unknown) =>
      Effect.promise(() =>
        fetch(`${base}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    expect((yield* post("/threads/t1/turns", { text: "", attachmentIds: [] })).status).toBe(400);

    const feed = yield* openEvents(`${base}/events`);
    const missing = yield* Effect.flip(
      client.startThread({
        payload: { provider: "claude", cwd: "/tmp", initialMessage: { text: "look", attachmentIds: ["nope"] } },
      }),
    );
    expect(missing._tag).toBe("AttachmentNotFound");

    const tooLarge = yield* Effect.flip(
      client.uploadAttachment({
        query: { name: "big.bin", mimeType: "" },
        payload: new Uint8Array(MAX_ATTACHMENT_BYTES + 1),
      }),
    );
    expect(tooLarge._tag).toBe("AttachmentTooLarge");

    const { id } = yield* client.uploadAttachment({
      query: { name: "a.txt", mimeType: "text/plain" },
      payload: new Uint8Array([97]),
    });
    const { threadId } = yield* client.startThread({
      payload: { provider: "claude", cwd: "/tmp", initialMessage: { text: "", attachmentIds: [id] } },
    });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnStarted" && e.threadId === threadId));
    expect(feed.events.map(({ event }) => event).slice(0, 2)).toMatchObject([
      { _tag: "RepositoryAdded", cwd: "/tmp" },
      { _tag: "ThreadStarted", threadId },
    ]);
  }).pipe(Effect.scoped, Effect.provide(testServer({ query: fakeQuery })), Effect.runPromise);
});

test("files uploaded a day ago for a message that was never sent are removed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-abandoned-"));
  try {
    await Effect.gen(function* () {
      const store = yield* AttachmentStore;
      const upload = (name: string) =>
        store.save({ name, mimeType: "", bytes: new Uint8Array([1]) }).pipe(Effect.map(({ id }) => id));
      const sent = yield* upload("sent");
      const abandoned = yield* upload("abandoned");
      const draft = yield* upload("draft");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE attachments SET uploaded_at = '2026-01-01T00:00:00.000Z' WHERE ${sql.in("id", [sent, abandoned])}`;

      const events = yield* EventStore;
      yield* events.append({ _tag: "RepositoryAdded", repositoryId: "p1", cwd: "/tmp" });
      yield* events.append({
        _tag: "ThreadStarted",
        threadId: "t1",
        repositoryId: "p1",
        provider: "claude",
        cwd: "/tmp",
      });
      const attachments = [{ id: sent, name: "sent", mimeType: "", size: 1 }];
      yield* events.append({ _tag: "TurnStarted", threadId: "t1", turnId: "turn-1", text: "", attachments });
      expect(yield* store.ofThread("t1")).toEqual([sent]);

      yield* store.removeAbandoned;
      expect(readdirSync(dir).sort()).toEqual([sent, draft].sort());
      expect((yield* Effect.flip(store.read(abandoned)))._tag).toBe("AttachmentNotFound");

      // What a crash in the middle of deleting a thread leaves behind
      yield* events.append({ _tag: "ThreadDeleted", threadId: "t1" });
      yield* store.removeAbandoned;
      expect(readdirSync(dir)).toEqual([draft]);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(AttachmentStore.layer(dir), EventStore.layer).pipe(
          Layer.provideMerge(Database.layer(":memory:")),
          Layer.provide(BunServices.layer),
        ),
      ),
      Effect.runPromise,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A Claude that says and does only what the test makes it, and takes down what it is sent. */
const makeManualQuery = (contextUsage?: () => Promise<unknown>) => {
  const received: Array<{ readonly uuid: string; readonly text: unknown }> = [];
  const waiting: Array<unknown> = [];
  let wake = () => {};
  let interrupts = 0;
  const say = (...messages: ReadonlyArray<Record<string, unknown>>) => {
    waiting.push(...messages);
    wake();
  };
  const queryFn = (({ prompt }: any) => {
    void (async () => {
      for await (const { uuid, message } of prompt as AsyncIterable<SDKUserMessage>) {
        received.push({ uuid: uuid ?? "", text: message.content });
      }
    })();
    const gen = (async function* () {
      for (;;) {
        while (waiting.length > 0) yield waiting.shift();
        await new Promise<void>((resolve) => (wake = resolve));
      }
    })();
    return Object.assign(gen, {
      interrupt: async () => void interrupts++,
      setPermissionMode: async () => {},
      setModel: async () => {},
      applyFlagSettings: async () => {},
      supportedModels: async () => [],
      ...(contextUsage !== undefined ? { getContextUsage: contextUsage } : {}),
      close: () => {},
    });
  }) as unknown as typeof query;
  const init = () =>
    say({ type: "system", subtype: "init", model: "fake", permissionMode: "default", session_id: "s" });
  /** Ends what Claude does, having read the messages at `read`. */
  const result = (read: ReadonlyArray<number>, extra: Record<string, unknown> = {}) =>
    say({
      type: "result",
      subtype: "success",
      is_error: false,
      total_cost_usd: 0.01,
      duration_ms: 1000,
      user_message_uuids: read.map((index) => received[index]!.uuid),
      ...extra,
    });
  return { queryFn, received, say, init, result, interrupts: () => interrupts };
};

/** Waits for what `until` looks at to become true. */
const eventually = (until: () => boolean) =>
  Effect.gen(function* () {
    while (!until()) yield* Effect.sleep("5 millis");
  }).pipe(Effect.timeout("10 seconds"), Effect.orDie);

const startManualThread = Effect.gen(function* () {
  const client = yield* HttpApiClient.make(Api);
  const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
  const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
  const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
  yield* client.sendTurn({ params: { threadId }, payload: { text: "go" } });
  const waitFor = (tag: AppEvent["_tag"], from = 0) => Effect.promise(() => feed.waitFor((e) => e._tag === tag, from));
  const tags = () => feed.events.map(({ event }) => event._tag);
  /** The messages in the queue, by the events. */
  const queued = () => {
    const left = new Map<string, string>();
    for (const { event } of feed.events) {
      if (event._tag === "MessageQueued") left.set(event.message.messageId, event.message.text);
      if (event._tag === "MessageUnqueued") left.delete(event.messageId);
    }
    return left;
  };
  return { client, params: { threadId }, feed, waitFor, tags, queued };
});

test("a message sent into a running turn joins it, and the turn goes on until Claude has read it", async () => {
  const claude = makeManualQuery();
  const program = Effect.gen(function* () {
    const { client, params, feed, waitFor, tags } = yield* startManualThread;
    claude.init();
    yield* client.steerTurn({ params, payload: { text: "also this" } });
    yield* client.steerTurn({ params, payload: { text: "and that" } });
    yield* eventually(() => claude.received.length === 3);
    expect(claude.received.map(({ text }) => text)).toEqual(["go", "also this", "and that"]);

    // It took the second in between two tools, but the third came too late for that.
    claude.result([0, 1]);
    claude.init();
    yield* eventually(() => tags().filter((tag) => tag === "SessionReady").length === 2);
    expect(tags()).not.toContain("TurnCompleted");

    claude.result([2], { total_cost_usd: 0.03 });
    expect(yield* waitFor("TurnCompleted")).toMatchObject({ status: "completed", durationMs: 2000, costUsd: 0.03 });
    const turnIds = feed.events.flatMap(({ event }) => ("turnId" in event ? [event.turnId] : []));
    expect(new Set(turnIds).size).toBe(1);

    // With no turn to join, it starts one.
    const from = feed.events.length;
    yield* client.steerTurn({ params, payload: { text: "a new one" } });
    expect(yield* waitFor("TurnStarted", from)).toMatchObject({ text: "a new one" });
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: claude.queryFn }))));
});

test("a turn costs what it adds to the session's total, which a resumed session does not know at first", async () => {
  const claude = makeManualQuery();
  const program = Effect.gen(function* () {
    const { client, params, feed, waitFor } = yield* startManualThread;
    /** Ends the turn that runs, with the session's new total. */
    const costAt = (total: number) =>
      Effect.gen(function* () {
        const from = feed.events.length;
        yield* eventually(() => claude.received.length > 0);
        claude.result([claude.received.length - 1], { total_cost_usd: total });
        const completed = yield* waitFor("TurnCompleted", from);
        return completed._tag === "TurnCompleted" ? completed.costUsd : null;
      });
    const nextTurn = Effect.gen(function* () {
      const count = claude.received.length;
      yield* client.sendTurn({ params, payload: { text: "next" } });
      yield* eventually(() => claude.received.length > count);
    });
    claude.init();
    expect(yield* costAt(0.5)).toBe(0.5);
    yield* nextTurn;
    expect(yield* costAt(0.75)).toBe(0.25);
    // `/clear` starts over.
    yield* nextTurn;
    expect(yield* costAt(0.125)).toBe(0.125);
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: claude.queryFn }))));
});

test("what a thread takes of Claude's context is told as it grows, and so is that it was compacted", async () => {
  let usedTokens = 32_000;
  let reads = 0;
  const claude = makeManualQuery(async () => {
    reads++;
    return {
      categories: [
        { id: "system_prompt", name: "", color: "", tokens: 2000, kind: "used" },
        { id: "memory_files", name: "", color: "", tokens: 1000, kind: "used" },
        { id: "messages", name: "", color: "", tokens: usedTokens - 3000, kind: "used" },
        { id: "free_space", name: "", color: "", tokens: 500, kind: "free" },
      ],
      totalTokens: usedTokens,
      rawMaxTokens: 200_000,
      autoCompactThreshold: 167_000,
      isAutoCompactEnabled: true,
    };
  });
  const streamed = (type: string, parent_tool_use_id: string | null = null) =>
    claude.say({ type: "stream_event", event: { type }, parent_tool_use_id });
  const program = Effect.gen(function* () {
    const { feed, waitFor, tags } = yield* startManualThread;
    const known = () => feed.events.flatMap(({ event }) => (event._tag === "ContextUpdated" ? [event.context] : []));
    claude.init();
    // That of a subagent is not the thread's.
    streamed("message_stop", "call-1");
    streamed("message_stop");
    yield* waitFor("ContextUpdated");
    expect(reads).toBe(1);
    expect(known()).toEqual([
      {
        usedTokens: 32_000,
        maxTokens: 167_000,
        autoCompact: true,
        parts: { tools: 0, conversation: 29_000, system: 2000, memory: 1000 },
      },
    ]);

    // What is as before is not told again.
    streamed("message_stop");
    yield* eventually(() => reads === 2);
    usedTokens = 24_000;
    claude.say({
      type: "system",
      subtype: "compact_boundary",
      compact_metadata: { trigger: "auto", pre_tokens: 167_000, post_tokens: 24_000 },
    });
    expect(yield* waitFor("ContextCompacted")).toMatchObject({ beforeTokens: 167_000, afterTokens: 24_000 });
    yield* eventually(() => known().length === 2);
    expect(known()[1]).toMatchObject({ usedTokens: 24_000 });

    claude.say({
      type: "system",
      subtype: "status",
      status: null,
      compact_result: "failed",
      compact_error: "too short",
    });
    expect(yield* waitFor("ProviderError")).toMatchObject({ message: "Could not compact conversation: too short" });
    claude.result([0]);
    yield* waitFor("TurnCompleted");
    expect(tags().filter((tag) => tag === "ContextUpdated")).toHaveLength(2);
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: claude.queryFn }))));
});

test("an interrupt also stops what Claude goes on with for a message it had not read", async () => {
  const claude = makeManualQuery();
  const program = Effect.gen(function* () {
    const { client, params, waitFor, tags } = yield* startManualThread;
    claude.init();
    yield* client.steerTurn({ params, payload: { text: "too late" } });
    yield* eventually(() => claude.received.length === 2);
    yield* client.interrupt({ params });
    expect(claude.interrupts()).toBe(1);

    claude.result([0], { subtype: "error_during_execution", is_error: true, errors: ["aborted"] });
    claude.init();
    yield* eventually(() => claude.interrupts() === 2);
    expect(tags()).not.toContain("TurnCompleted");
    claude.result([1], { subtype: "error_during_execution", is_error: true, errors: ["aborted"] });
    expect(yield* waitFor("TurnCompleted")).toMatchObject({ status: "interrupted" });
    expect(tags()).not.toContain("ProviderError");
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: claude.queryFn }))));
});

/** What Claude Code says of a subagent that it starts in the background, in the order it does. */
const inBackground = (claude: ReturnType<typeof makeManualQuery>) => {
  const system = (subtype: string, fields: Record<string, unknown>) => ({ type: "system", subtype, ...fields });
  const from = (parent: string | null, type: "assistant" | "user", ...content: ReadonlyArray<unknown>) => ({
    type,
    parent_tool_use_id: parent,
    message: { role: type, content },
  });
  return {
    state: (state: "running" | "idle") => claude.say(system("session_state_changed", { state })),
    says: (parent: string | null, text: string) => claude.say(from(parent, "assistant", { type: "text", text })),
    /** `call` is what starts it, or has it go on: what it says is always under its first. */
    starts: (task: string, call: string, name = "Agent") =>
      claude.say(
        from(null, "assistant", { type: "tool_use", id: call, name, input: { description: task } }),
        system("task_started", {
          task_id: task,
          tool_use_id: call,
          description: task,
          task_type: "local_agent",
          is_backgrounded: true,
        }),
        from(null, "user", { type: "tool_result", tool_use_id: call, content: "Launched", is_error: false }),
      ),
    ends: (task: string, call: string, status: "completed" | "failed" | "stopped", summary: string) =>
      claude.say(system("task_notification", { task_id: task, tool_use_id: call, status, summary })),
  };
};

test("a turn goes on until the subagents in the background are done, and Claude has answered to them", async () => {
  const claude = makeManualQuery();
  const agents = inBackground(claude);
  const program = Effect.gen(function* () {
    const { feed, waitFor, tags } = yield* startManualThread;
    const completed = (toolUseId: string) =>
      feed.events.flatMap(({ event }) =>
        event._tag === "ToolCompleted" && event.toolUseId === toolUseId ? [event] : [],
      );
    yield* eventually(() => claude.received.length === 1);
    agents.state("running");
    claude.init();
    agents.starts("a", "tu-a");
    agents.starts("b", "tu-b");
    agents.says(null, "Launched both");
    claude.result([0]);

    // Claude's own reply is over, but not what they do.
    agents.says("tu-a", "Found it");
    agents.ends("a", "tu-a", "completed", "Found it");
    yield* eventually(() => completed("tu-a").length > 0);
    expect(completed("tu-a")).toMatchObject([{ isError: false, output: "Found it" }]);
    expect(completed("tu-b")).toEqual([]);
    expect(feed.events.map(({ event }) => event)).toContainEqual(
      expect.objectContaining({ _tag: "MessageCompleted", text: "Found it", parentToolUseId: "tu-a" }),
    );
    claude.init();
    agents.says(null, "One is done");
    claude.result([], { total_cost_usd: 0.02 });

    agents.ends("b", "tu-b", "failed", "No access");
    claude.init();
    agents.says(null, "Both are done");
    claude.result([], { total_cost_usd: 0.03 });
    yield* eventually(() => tags().filter((tag) => tag === "SessionReady").length === 3);
    expect(tags()).not.toContain("TurnCompleted");
    expect(completed("tu-b")).toMatchObject([{ isError: true, output: "No access" }]);

    agents.state("idle");
    expect(yield* waitFor("TurnCompleted")).toMatchObject({ status: "completed", costUsd: 0.03, durationMs: 3000 });
    const said = feed.events.flatMap(({ event }) =>
      event._tag === "MessageCompleted" && event.parentToolUseId === undefined ? [event.text] : [],
    );
    expect(said).toEqual(["Launched both", "One is done", "Both are done"]);
    expect(tags().filter((tag) => tag === "TurnCompleted")).toHaveLength(1);
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: claude.queryFn }))));
});

test("an interrupt ends a turn in which only subagents were at work", async () => {
  const claude = makeManualQuery();
  const agents = inBackground(claude);
  const program = Effect.gen(function* () {
    const { client, params, feed, waitFor } = yield* startManualThread;
    yield* eventually(() => claude.received.length === 1);
    agents.state("running");
    claude.init();
    agents.starts("a", "tu-a");
    claude.result([0]);
    yield* waitFor("ToolStarted");
    yield* client.interrupt({ params });
    expect(claude.interrupts()).toBe(1);

    // Nothing of Claude's own was cut short, so there is no other result.
    agents.ends("a", "tu-a", "stopped", "a");
    agents.state("idle");
    expect(yield* waitFor("TurnCompleted")).toMatchObject({ status: "interrupted" });
    expect(feed.events.map(({ event }) => event._tag)).not.toContain("ToolCompleted");
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: claude.queryFn }))));
});

test("a subagent that Claude writes to again goes on under the call it was started with", async () => {
  const claude = makeManualQuery();
  const agents = inBackground(claude);
  const program = Effect.gen(function* () {
    const { feed, waitFor } = yield* startManualThread;
    yield* eventually(() => claude.received.length === 1);
    agents.state("running");
    claude.init();
    agents.starts("a", "tu-a");
    agents.ends("a", "tu-a", "completed", "One");
    agents.starts("a", "tu-message", "SendMessage");
    agents.ends("a", "tu-message", "completed", "Two");
    claude.result([0]);
    agents.state("idle");
    yield* waitFor("TurnCompleted");
    const calls = feed.events.flatMap(({ event }) => {
      if (event._tag === "ToolCompleted") return [[event.toolUseId, event.output]];
      return event._tag === "SubagentResumed" ? [[event.toolUseId, "resumed"]] : [];
    });
    expect(calls).toEqual([
      ["tu-a", "One"],
      ["tu-a", "resumed"],
      ["tu-message", "Launched"],
      ["tu-a", "Two"],
    ]);
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: claude.queryFn }))));
});

test("queued messages are sent one by one as turns complete, and stay after a turn that did not", async () => {
  const claude = makeManualQuery();
  const program = Effect.gen(function* () {
    const { client, params, feed, waitFor, queued } = yield* startManualThread;
    const texts = () => [...queued().values()];
    claude.init();
    for (const text of ["one", "two", "three", "four"]) yield* client.queueMessage({ params, payload: { text } });
    yield* eventually(() => texts().join() === "one,two,three,four");
    yield* eventually(() => claude.received.length === 1);

    claude.result([0]);
    yield* eventually(() => claude.received.length === 2);
    yield* waitFor("MessageUnqueued");
    expect(claude.received[1]!.text).toBe("one");
    expect(texts()).toEqual(["two", "three", "four"]);

    // An interrupted turn leaves them to the user.
    yield* client.interrupt({ params });
    const from = feed.events.length;
    claude.result([1]);
    yield* waitFor("TurnCompleted", from);
    yield* Effect.sleep("50 millis");
    expect(claude.received).toHaveLength(2);

    const [two, three, four] = [...queued().keys()];
    yield* client.removeQueuedMessage({ params: { ...params, messageId: two! } });
    // Out of turn: the first starts a turn, and the other joins that.
    yield* client.sendQueuedMessage({ params: { ...params, messageId: four! } });
    yield* client.sendQueuedMessage({ params: { ...params, messageId: three! } });
    yield* eventually(() => texts().length === 0 && claude.received.length === 4);
    expect(claude.received.slice(2).map(({ text }) => text)).toEqual(["four", "three"]);
    const last = feed.events
      .map(({ event }) => event)
      .filter((e) => e._tag === "TurnStarted" || e._tag === "TurnSteered");
    expect(last.slice(-2).map((e) => e._tag)).toEqual(["TurnStarted", "TurnSteered"]);

    const gone = yield* Effect.flip(client.sendQueuedMessage({ params: { ...params, messageId: two! } }));
    expect(gone._tag).toBe("QueuedMessageNotFound");
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: claude.queryFn }))));
});

test("a message queued once the turn is over starts one", async () => {
  const claude = makeManualQuery();
  const program = Effect.gen(function* () {
    const { client, params, feed, waitFor, tags } = yield* startManualThread;
    claude.init();
    yield* eventually(() => claude.received.length === 1);
    claude.result([0]);
    yield* waitFor("TurnCompleted");
    const from = feed.events.length;
    yield* client.queueMessage({ params, payload: { text: "late" } });
    expect(yield* waitFor("TurnStarted", from)).toMatchObject({ text: "late" });
    expect(tags()).not.toContain("MessageQueued");
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer({ query: claude.queryFn }))));
});
