import { expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { Cause, Effect, type Layer, Predicate, Queue, type Scope, Stream } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api, type EffortLevel, type PermissionMode, SKIP_PERMISSIONS } from "@hiramake/protocol";
import { EventStore } from "../src/store/EventStore";
import { ProviderService } from "../src/providers/ProviderService";
import { AcpError, type AcpTransport, type AcpTransportFactory } from "../src/providers/AcpClient";
import { AntigravityAdapter } from "../src/providers/AntigravityAdapter";
import { openEvents } from "./events";
import { testServer, testServices } from "./server";

type Params = { readonly [key: string]: unknown };

interface FakeAcpHooks {
  readonly availableModels?: ReadonlyArray<{
    readonly modelId: string;
    readonly name: string;
    readonly description?: string;
  }>;
  readonly configOptions?: ReadonlyArray<Record<string, unknown>>;
  /** Reported in an `available_commands_update` once the session has started. */
  readonly availableCommands?: ReadonlyArray<Record<string, unknown>>;
  readonly onSessionNew?: (callIndex: number, params: Params) => void | Promise<void>;
  /** No session can be resumed. */
  readonly lostSessions?: boolean;
  readonly onSessionResume?: (callIndex: number, params: Params) => void;
  readonly onSetModel?: (callIndex: number, params: Params) => void;
  readonly onSetConfigOption?: (
    callIndex: number,
    params: Params,
  ) => { readonly configOptions?: ReadonlyArray<Record<string, unknown>> } | void;
  readonly onSetMode?: (callIndex: number, modeId: string) => void;
  readonly onCancel?: (callIndex: number) => void;
  readonly onClose?: (callIndex: number) => void;
  readonly acceptsAttachments?: boolean;
  readonly onPrompt?: (ctx: {
    readonly callIndex: number;
    readonly turnIndex: number;
    readonly text: string;
    readonly emitUpdate: (update: Params) => void;
    readonly requestPermission: (
      toolCall: Record<string, unknown>,
      options: ReadonlyArray<Record<string, unknown>>,
    ) => Promise<unknown>;
    readonly waitForCancel: () => Promise<void>;
    readonly failStream: (err: AcpError) => void;
  }) => Promise<unknown>;
}

interface RecordedSession {
  readonly sent: Array<Record<string, unknown>>;
  readonly emitUpdate: (update: Params) => void;
}

/** As Antigravity 1.6.4 lists them. */
const availableModes = [
  { id: "default", name: "Default", description: "Ask before edits and commands, per your permission settings." },
  { id: "accept-edits", name: "Accept edits", description: "Approve file edits in the workspace without asking." },
  { id: "auto", name: "Auto", description: "Approve edits and safe commands; ask before irreversible actions." },
  { id: "plan", name: "Plan", description: "Plan carefully before executing a task." },
];
/** With the flag, which it leaves out. */
const permissionModes = [
  ...availableModes,
  {
    id: SKIP_PERMISSIONS,
    name: "--dangerously-skip-permissions",
    description: "Auto-approve all tool permission requests without prompting",
  },
];

const makeFakeAcpTransportFactory = (hooks: FakeAcpHooks = {}) => {
  let callIndex = 0;
  const recordedSessions: Array<RecordedSession> = [];
  const spawnArgs: Array<ReadonlyArray<string>> = [];

  const factory: AcpTransportFactory = (input) =>
    Effect.gen(function* () {
      const currentCall = ++callIndex;
      spawnArgs.push(input.args);
      const incoming = yield* Queue.unbounded<unknown, Cause.Done | AcpError>();
      const sent: Array<Record<string, unknown>> = [];
      const pendingServerRequests = new Map<string, (response: Record<string, unknown>) => void>();
      let serverReqSeq = 1;
      let turnIndex = 0;
      let closed = false;
      let cancelReceived = false;
      let cancelWaiters: Array<() => void> = [];

      const pushIncoming = (msg: unknown) => {
        if (!closed) {
          Queue.offerUnsafe(incoming, msg);
        }
      };

      const emitUpdate = (update: Params) => {
        pushIncoming({
          jsonrpc: "2.0",
          method: "session/update",
          params: { sessionId: `acp-sess-${currentCall}`, update },
        });
      };

      const failStream = (err: AcpError) => {
        if (closed) return;
        closed = true;
        Queue.failCauseUnsafe(incoming, Cause.fail(err));
      };

      const closeStream = () => {
        if (closed) return;
        closed = true;
        Queue.endUnsafe(incoming);
      };

      recordedSessions.push({ sent, emitUpdate });

      const requestPermission = (toolCall: Record<string, unknown>, options: ReadonlyArray<Record<string, unknown>>) =>
        new Promise<unknown>((resolve) => {
          const id = String(serverReqSeq++);
          pendingServerRequests.set(id, (res) => resolve("result" in res ? res.result : res));
          pushIncoming({
            jsonrpc: "2.0",
            id,
            method: "session/request_permission",
            params: { sessionId: `acp-sess-${currentCall}`, toolCall, options },
          });
        });

      const waitForCancel = () =>
        cancelReceived
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              cancelWaiters.push(resolve);
            });

      const handleClientMessage = (msg: Record<string, unknown>) => {
        sent.push(msg);
        const id = "id" in msg ? msg.id : undefined;
        const method = "method" in msg && Predicate.isString(msg.method) ? msg.method : undefined;
        const params = "params" in msg && Predicate.isObject(msg.params) ? msg.params : {};

        // Response from client to server-initiated request
        if (id !== undefined && method === undefined) {
          const key = String(id);
          const resolver = pendingServerRequests.get(key);
          if (resolver) {
            pendingServerRequests.delete(key);
            resolver(msg);
          }
          return;
        }

        if (method === "session/cancel") {
          hooks.onCancel?.(currentCall);
          cancelReceived = true;
          const waiters = cancelWaiters;
          cancelWaiters = [];
          for (const w of waiters) w();
          return;
        }

        if (id === undefined || method === undefined) return;

        const reply = (result: unknown) => {
          pushIncoming({ jsonrpc: "2.0", id, result });
        };

        const session = (sessionId: string) => ({
          sessionId,
          models: {
            availableModels: hooks.availableModels ?? [{ modelId: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" }],
            currentModelId: "gemini-4-neon-high",
          },
          modes: { currentModeId: "default", availableModes },
          ...(hooks.configOptions !== undefined ? { configOptions: hooks.configOptions } : {}),
        });

        void (async () => {
          switch (method) {
            case "initialize":
              reply({
                protocolVersion: 1,
                agentInfo: { name: "Antigravity ACP Server", version: "1.5.30" },
                ...(hooks.acceptsAttachments === true
                  ? {
                      agentCapabilities: {
                        promptCapabilities: { image: true },
                        sessionCapabilities: { additionalDirectories: {} },
                      },
                    }
                  : {}),
              });
              return;
            case "session/new": {
              await hooks.onSessionNew?.(currentCall, params);
              reply(session(`acp-sess-${currentCall}`));
              if (hooks.availableCommands !== undefined) {
                emitUpdate({ sessionUpdate: "available_commands_update", availableCommands: hooks.availableCommands });
              }
              return;
            }
            case "session/resume": {
              hooks.onSessionResume?.(currentCall, params);
              if (hooks.lostSessions === true) {
                pushIncoming({
                  jsonrpc: "2.0",
                  id,
                  error: {
                    code: -32603,
                    message: `Failed to read session ${params.sessionId}; retry, or load it with session/load`,
                  },
                });
                return;
              }
              reply(session(String(params.sessionId)));
              return;
            }
            case "session/set_model": {
              hooks.onSetModel?.(currentCall, params);
              reply({});
              return;
            }
            case "session/set_config_option": {
              const res = hooks.onSetConfigOption?.(currentCall, params);
              reply({ configOptions: res?.configOptions ?? hooks.configOptions ?? [] });
              return;
            }
            case "session/set_mode": {
              const modeId = Predicate.isString(params.modeId) ? params.modeId : "default";
              if (!availableModes.some(({ id }) => id === modeId)) {
                pushIncoming({ jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown mode: ${modeId}` } });
                return;
              }
              hooks.onSetMode?.(currentCall, modeId);
              emitUpdate({ sessionUpdate: "current_mode_update", currentModeId: modeId });
              reply({});
              return;
            }
            case "session/close": {
              hooks.onClose?.(currentCall);
              reply({});
              return;
            }
            case "session/prompt": {
              const currentTurn = ++turnIndex;
              cancelReceived = false;
              const promptArr = Array.isArray(params.prompt) ? params.prompt : [];
              const first = Predicate.isObject(promptArr[0]) ? promptArr[0] : {};
              const text = Predicate.isString(first.text) ? first.text : "";
              if (hooks.onPrompt) {
                try {
                  const res = await hooks.onPrompt({
                    callIndex: currentCall,
                    turnIndex: currentTurn,
                    text,
                    emitUpdate,
                    requestPermission,
                    waitForCancel,
                    failStream,
                  });
                  reply(res);
                } catch (err) {
                  pushIncoming({
                    jsonrpc: "2.0",
                    id,
                    error: { code: -32603, message: String(err) },
                  });
                }
                return;
              }

              emitUpdate({
                sessionUpdate: "agent_thought_chunk",
                content: { type: "text", text: "Thinking..." },
              });
              emitUpdate({
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "OK" },
              });
              reply({ stopReason: "end_turn" });
              return;
            }
          }
        })();
      };

      const transport: AcpTransport = {
        send: (msg) =>
          Effect.sync(() => {
            if (Predicate.isObject(msg)) {
              handleClientMessage(msg);
            }
          }),
        incoming: Stream.fromQueue(incoming),
        close: Effect.sync(() => {
          closeStream();
        }),
      };
      return transport;
    });

  return { factory, recordedSessions, spawnArgs };
};

const makeFakeClaudeQuery = () =>
  (({ prompt, options }: any) => {
    const gen = (async function* () {
      let first = true;
      for await (const _msg of prompt as AsyncIterable<SDKUserMessage>) {
        if (first) {
          first = false;
          yield {
            type: "system",
            subtype: "init",
            model: options.model ?? "claude-sonnet-4-5",
            permissionMode: options.permissionMode ?? "default",
            session_id: options.resume ?? options.sessionId,
          };
        }
        yield {
          type: "assistant",
          parent_tool_use_id: null,
          message: { content: [{ type: "text", text: "Claude reply" }] },
        };
        yield { type: "result", subtype: "success", is_error: false, total_cost_usd: 0.001, duration_ms: 100 };
      }
    })();
    return Object.assign(gen, {
      interrupt: async () => {},
      setPermissionMode: async () => {},
      supportedModels: async () => [],
      close: () => void gen.return(undefined),
    });
  }) as unknown as typeof query;

/** What stops a thread once it sat idle. */
const stopThread = (threadId: string) => ProviderService.use((threads) => threads.stopIfActive(threadId));

const setPermissionMode = (threadId: string, permissionMode: PermissionMode) =>
  AntigravityAdapter.use((adapter) => adapter.setPermissionMode(threadId, permissionMode));

const run = <A, E>(
  factory: AcpTransportFactory,
  effect: Effect.Effect<A, E, Layer.Success<ReturnType<typeof testServer>> | Scope.Scope>,
  conversations?: string,
) =>
  effect.pipe(
    Effect.scoped,
    Effect.provide(
      testServer({
        acp: factory,
        query: makeFakeClaudeQuery(),
        ...(conversations !== undefined ? { conversations } : {}),
      }),
    ),
    Effect.runPromise,
  );

/** What the first message of a session also says. */
/** What a thread's session is given of the server's own tools. */
const mcpServers = [
  {
    type: "http",
    name: "hiramake",
    url: "http://127.0.0.1/mcp",
    headers: [{ name: "Authorization", value: expect.stringMatching(/^Bearer [0-9a-f]{64}$/) }],
  },
];

const aboutHrmk = { type: "text", text: expect.stringContaining("hrmk instructions") };

/** Starts a thread in `cwd`, and follows its events. */
const openThread = Effect.fnUntraced(function* (
  cwd = "/tmp",
  {
    permissionMode,
    ...choice
  }: { readonly model?: string; readonly effort?: EffortLevel; readonly permissionMode?: PermissionMode } = {},
) {
  const client = yield* HttpApiClient.make(Api);
  const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
  if (permissionMode !== undefined) {
    yield* client.updateSettings({ payload: { agents: { antigravity: { permissionMode } } } });
  }
  const { threadId } = yield* client.startThread({ payload: { provider: "antigravity", cwd, ...choice } });
  return { client, threadId, feed: yield* openEvents(`${base}/events?threadId=${threadId}`) };
});
type OpenThread = Effect.Success<ReturnType<typeof openThread>>;

/** Stops the thread, and sends the message that resumes it. */
const stopAndResume = Effect.fnUntraced(function* ({ client, threadId, feed }: OpenThread) {
  yield* stopThread(threadId);
  yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped"));
  const from = feed.events.length;
  yield* client.sendTurn({ params: { threadId }, payload: { text: "go on" } });
  yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", from));
  return yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady", from));
});

test("antigravity round trip over HTTP and SSE handles thinking, message, tool calls, permission allow, and stop", async () => {
  const closedCalls: Array<number> = [];
  const permissionOutcomes: Array<unknown> = [];
  const { factory } = makeFakeAcpTransportFactory({
    onClose: (call) => closedCalls.push(call),
    onPrompt: async ({ turnIndex, emitUpdate, requestPermission }) => {
      emitUpdate({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Let me " } });
      emitUpdate({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "think." } });
      emitUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Running " } });
      emitUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ls." } });
      emitUpdate({
        sessionUpdate: "tool_call",
        toolCallId: `call-${turnIndex}`,
        name: "run_command",
        status: "in_progress",
        kind: "execute",
        title: "echo hello",
        rawInput: { CommandLine: "echo hello" },
      });
      // Intermediate pending/in_progress updates must not emit duplicate ToolStarted or ToolCompleted
      emitUpdate({
        sessionUpdate: "tool_call_update",
        toolCallId: `call-${turnIndex}`,
        name: "run_command",
        status: "pending",
        title: "echo hello",
        rawInput: { CommandLine: "echo hello" },
      });
      const outcome = await requestPermission(
        {
          toolCallId: `call-${turnIndex}`,
          name: "run_command",
          title: "echo hello",
          rawInput: { CommandLine: "echo hello" },
        },
        [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "deny", name: "Deny", kind: "reject_once" },
        ],
      );
      permissionOutcomes.push(outcome);
      emitUpdate({
        sessionUpdate: "tool_call_update",
        toolCallId: `call-${turnIndex}`,
        status: "in_progress",
      });
      emitUpdate({
        sessionUpdate: "tool_call_update",
        toolCallId: `call-${turnIndex}`,
        status: "completed",
        rawOutput: { output: "hello\n", exit_code: 0 },
      });
      return { stopReason: "end_turn" };
    },
  });

  await run(
    factory,
    Effect.gen(function* () {
      const { client, threadId, feed } = yield* openThread();
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));

      yield* client.sendTurn({ params: { threadId }, payload: { text: "run echo" } });

      const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
      expect(approval.toolName).toBe("run_command");
      expect(approval.reason).toBe("echo hello");
      expect(approval.input).toEqual({ CommandLine: "echo hello" });

      yield* client.respondToApproval({
        params: { threadId, requestId: approval.requestId },
        payload: { decision: "allow" },
      });

      const done = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
      expect(done.status).toBe("completed");

      expect(permissionOutcomes).toEqual([{ outcome: { outcome: "selected", optionId: "allow" } }]);
      expect(feed.events.map((s) => s.event._tag)).toEqual([
        "ThreadStarted",
        "SessionReady",
        "TurnStarted",
        "ThinkingDelta",
        "ThinkingDelta",
        "ThinkingCompleted",
        "MessageDelta",
        "MessageDelta",
        "MessageCompleted",
        "ToolStarted",
        "ApprovalRequested",
        "ApprovalResolved",
        "ToolCompleted",
        "TurnCompleted",
      ]);
      expect(feed.events.find((s) => s.event._tag === "ToolCompleted")?.event).toMatchObject({
        _tag: "ToolCompleted",
        toolUseId: "call-1",
        isError: false,
        output: "hello\n",
      });

      yield* stopThread(threadId);
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped"));
      expect(closedCalls).toEqual([1]);
    }),
  );
});

test("an answer that no option stands for picks none, rather than one that says otherwise", async () => {
  const outcomes: Array<unknown> = [];
  const { factory } = makeFakeAcpTransportFactory({
    onPrompt: async ({ requestPermission }) => {
      const call = { toolCallId: "call-1", name: "run_command", rawInput: {} };
      outcomes.push(await requestPermission(call, [{ optionId: "yes", name: "Always", kind: "allow_always" }]));
      outcomes.push(await requestPermission(call, [{ optionId: "no", name: "Never", kind: "reject_always" }]));
      return { stopReason: "end_turn" };
    },
  });
  await run(
    factory,
    Effect.gen(function* () {
      const { client, threadId, feed } = yield* openThread();
      yield* client.sendTurn({ params: { threadId }, payload: { text: "go" } });
      for (const decision of ["deny", "allow"] as const) {
        const from = feed.events.length;
        const asked = yield* Effect.promise(() =>
          feed.waitFor((e) => e._tag === "ApprovalRequested", decision === "deny" ? 0 : from - 1),
        );
        yield* client.respondToApproval({ params: { threadId, requestId: asked.requestId }, payload: { decision } });
        yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalResolved", from));
      }
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
      expect(outcomes).toEqual([{ outcome: { outcome: "cancelled" } }, { outcome: { outcome: "cancelled" } }]);
    }),
  );
});

test("an artifact is shown without asking, and only by the tool of hiramake's own MCP server", async () => {
  const outcomes: Array<unknown> = [];
  const options = [
    { optionId: "always", name: "Always", kind: "allow_always" },
    { optionId: "once", name: "Allow", kind: "allow_once" },
    { optionId: "no", name: "Deny", kind: "reject_once" },
  ];
  const callOf = (toolCallId: string, ServerName: string, ToolName: string) => ({
    toolCallId,
    name: "call_mcp_tool",
    rawInput: { ServerName, ToolName, Arguments: { html: "<p>Hi</p>" } },
  });
  const { factory } = makeFakeAcpTransportFactory({
    onPrompt: async ({ emitUpdate, requestPermission }) => {
      const shown = callOf("call-1", "hiramake", "show_artifact");
      emitUpdate({ sessionUpdate: "tool_call", status: "in_progress", ...shown });
      outcomes.push(await requestPermission(shown, options));
      outcomes.push(await requestPermission(callOf("call-2", "other", "show_artifact"), options));
      outcomes.push(await requestPermission(callOf("call-3", "hiramake", "other"), options));
      return { stopReason: "end_turn" };
    },
  });
  await run(
    factory,
    Effect.gen(function* () {
      const { client, threadId, feed } = yield* openThread();
      yield* client.sendTurn({ params: { threadId }, payload: { text: "draw it" } });
      let from = 0;
      for (const answered of [1, 2]) {
        const asked = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested", from));
        expect(asked.toolName).toBe("call_mcp_tool");
        expect(outcomes).toHaveLength(answered);
        from = feed.events.length;
        yield* client.respondToApproval({
          params: { threadId, requestId: asked.requestId },
          payload: { decision: "deny" },
        });
      }
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
      const picked = (optionId: string) => ({ outcome: { outcome: "selected", optionId } });
      expect(outcomes).toEqual([picked("once"), picked("no"), picked("no")]);
      expect(feed.events.find((s) => s.event._tag === "ToolStarted")?.event).toMatchObject({
        toolUseId: "call-1",
        name: "mcp__hiramake__show_artifact",
        input: { html: "<p>Hi</p>" },
      });
    }),
  );
});

test("antigravity approval deny selects reject_once, handles failed tools, and returns 404 for unknown approvals", async () => {
  const permissionOutcomes: Array<unknown> = [];
  const { factory } = makeFakeAcpTransportFactory({
    onPrompt: async ({ emitUpdate, requestPermission }) => {
      emitUpdate({
        sessionUpdate: "tool_call",
        toolCallId: "call-deny",
        name: "run_command",
        status: "in_progress",
        rawInput: { CommandLine: "rm -rf /tmp/x" },
      });
      const outcome = await requestPermission(
        { toolCallId: "call-deny", name: "run_command", rawInput: { CommandLine: "rm -rf /tmp/x" } },
        [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "reject", name: "Reject", kind: "reject_once" },
        ],
      );
      permissionOutcomes.push(outcome);
      emitUpdate({
        sessionUpdate: "tool_call_update",
        toolCallId: "call-deny",
        status: "failed",
        rawOutput: "User denied permission",
      });
      return { stopReason: "end_turn" };
    },
  });

  await run(
    factory,
    Effect.gen(function* () {
      const { client, threadId, feed } = yield* openThread();

      const missing = yield* Effect.flip(
        client.respondToApproval({
          params: { threadId, requestId: "missing" },
          payload: { decision: "allow" },
        }),
      );
      expect(missing._tag).toBe("ApprovalNotFound");

      yield* client.sendTurn({ params: { threadId }, payload: { text: "delete it" } });
      const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));

      yield* client.respondToApproval({
        params: { threadId, requestId: approval.requestId },
        payload: { decision: "deny", message: "No" },
      });

      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
      expect(permissionOutcomes).toEqual([{ outcome: { outcome: "selected", optionId: "reject" } }]);
      expect(feed.events.find((s) => s.event._tag === "ToolCompleted")?.event).toMatchObject({
        _tag: "ToolCompleted",
        isError: true,
        output: "User denied permission",
      });

      const alreadyResolved = yield* Effect.flip(
        client.respondToApproval({
          params: { threadId, requestId: approval.requestId },
          payload: { decision: "allow" },
        }),
      );
      expect(alreadyResolved._tag).toBe("ApprovalNotFound");
    }),
  );
});

test("antigravity tells how much of the context a thread takes, once it takes any", async () => {
  const { factory } = makeFakeAcpTransportFactory({
    onPrompt: async ({ emitUpdate }) => {
      emitUpdate({ sessionUpdate: "usage_update", used: 0, size: 1_048_576 });
      emitUpdate({ sessionUpdate: "usage_update", used: 11_950, size: 1_048_576 });
      emitUpdate({ sessionUpdate: "usage_update", used: 11_950, size: 1_048_576 });
      emitUpdate({ sessionUpdate: "usage_update", used: "many" });
      return { stopReason: "end_turn" };
    },
  });
  await run(
    factory,
    Effect.gen(function* () {
      const { client, threadId, feed } = yield* openThread();
      yield* client.sendTurn({ params: { threadId }, payload: { text: "go" } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
      expect(feed.events.flatMap(({ event }) => (event._tag === "ContextUpdated" ? [event.context] : []))).toEqual([
        { usedTokens: 11_950, maxTokens: 1_048_576, autoCompact: null, parts: null },
      ]);
    }),
  );
});

test("antigravity interrupt cancels pending approval, notifies session/cancel, and permits follow-up turns", async () => {
  const cancels: Array<number> = [];
  const outcomes: Array<unknown> = [];
  const { factory } = makeFakeAcpTransportFactory({
    onCancel: (call) => cancels.push(call),
    onPrompt: async ({ turnIndex, emitUpdate, requestPermission, waitForCancel }) => {
      if (turnIndex === 1) {
        const outcome = await requestPermission(
          { toolCallId: "call-1", name: "run_command", rawInput: { CommandLine: "sleep 10" } },
          [
            { optionId: "allow", name: "Allow", kind: "allow_once" },
            { optionId: "deny", name: "Deny", kind: "reject_once" },
          ],
        );
        outcomes.push(outcome);
        await waitForCancel();
        return { stopReason: "cancelled" };
      }
      emitUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Turn 2 ok" } });
      return { stopReason: "end_turn" };
    },
  });

  await run(
    factory,
    Effect.gen(function* () {
      const { client, threadId, feed } = yield* openThread();

      yield* client.sendTurn({ params: { threadId }, payload: { text: "sleep" } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));

      yield* client.interrupt({ params: { threadId } });
      const interrupted = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
      expect(interrupted.status).toBe("interrupted");
      expect(cancels).toEqual([1]);
      expect(outcomes).toEqual([{ outcome: { outcome: "cancelled" } }]);

      const turn2Start = feed.events.length;
      yield* client.sendTurn({ params: { threadId }, payload: { text: "continue" } });
      const done2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turn2Start));
      expect(done2.status).toBe("completed");
      expect(feed.events.slice(turn2Start).find((s) => s.event._tag === "MessageCompleted")?.event).toMatchObject({
        _tag: "MessageCompleted",
        text: "Turn 2 ok",
      });
    }),
  );
});

test("antigravity: a message sent into a running turn joins it, which ends with the answer to the last", async () => {
  const answers: Array<(result: unknown) => void> = [];
  const texts: Array<string> = [];
  const { factory } = makeFakeAcpTransportFactory({
    onPrompt: ({ text }) => {
      texts.push(text);
      // As agy does: the prompt that ran until now is answered at once.
      answers.at(-1)?.({ stopReason: "end_turn" });
      return new Promise((resolve) => answers.push(resolve));
    },
  });

  await run(
    factory,
    Effect.gen(function* () {
      const { client, threadId, feed } = yield* openThread();
      const prompted = (count: number) =>
        Effect.gen(function* () {
          while (texts.length < count) yield* Effect.sleep("5 millis");
        }).pipe(Effect.timeout("10 seconds"), Effect.orDie);
      const completed = (from: number) => Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", from));

      yield* client.sendTurn({ params: { threadId }, payload: { text: "go" } });
      yield* client.steerTurn({ params: { threadId }, payload: { text: "also this" } });
      yield* prompted(2);
      yield* Effect.sleep("50 millis");
      expect(texts).toEqual(["go", "also this"]);
      expect(feed.events.map(({ event }) => event._tag)).not.toContain("TurnCompleted");
      answers.at(-1)!({ stopReason: "end_turn" });
      expect(yield* completed(0)).toMatchObject({ status: "completed" });

      const from = feed.events.length;
      yield* client.sendTurn({ params: { threadId }, payload: { text: "again" } });
      yield* client.steerTurn({ params: { threadId }, payload: { text: "and this" } });
      yield* prompted(4);
      yield* client.interrupt({ params: { threadId } });
      answers.at(-1)!({ stopReason: "cancelled" });
      expect(yield* completed(from)).toMatchObject({ status: "interrupted" });
    }),
  );
});

test("antigravity permissionMode passes the agent's own modes, deduplicates echoed updates, rejects unsupported modes, and preserves across resume", async () => {
  const modeCalls: Array<{ call: number; modeId: string }> = [];
  const resumeParams: Array<unknown> = [];
  const modelCalls: Array<{ call: number; params: unknown }> = [];
  const { factory, recordedSessions } = makeFakeAcpTransportFactory({
    onSetMode: (call, modeId) => modeCalls.push({ call, modeId }),
    onSessionResume: (_call, params) => resumeParams.push(params),
    onSetModel: (call, params) => modelCalls.push({ call, params }),
  });

  await run(
    factory,
    Effect.gen(function* () {
      const thread = yield* openThread("/tmp/perm", {
        model: "gemini-4-hydrogen-medium",
        permissionMode: "accept-edits",
      });
      const { threadId, feed } = thread;

      const ready = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));
      expect(ready).toMatchObject({
        _tag: "SessionReady",
        model: "gemini-4-hydrogen-medium",
        permissionMode: "accept-edits",
        providerSessionId: "acp-sess-1",
      });
      expect(modeCalls).toEqual([{ call: 1, modeId: "accept-edits" }]);

      // Mid-session setPermissionMode("plan"): echoed current_mode_update must not duplicate PermissionModeChanged
      yield* setPermissionMode(threadId, "plan");
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "PermissionModeChanged"));
      // Allow microtasks and events flush so any duplicate would appear
      yield* Effect.sleep("20 millis");
      expect(feed.events.filter((s) => s.event._tag === "PermissionModeChanged")).toHaveLength(1);
      expect(modeCalls).toEqual([
        { call: 1, modeId: "accept-edits" },
        { call: 1, modeId: "plan" },
      ]);

      // Server-initiated mode change propagates
      const afterPlanIdx = feed.events.length;
      recordedSessions[0]!.emitUpdate({ sessionUpdate: "current_mode_update", currentModeId: "auto" });
      const autoChange = yield* Effect.promise(() =>
        feed.waitFor((e) => e._tag === "PermissionModeChanged", afterPlanIdx),
      );
      expect(autoChange).toEqual({
        _tag: "PermissionModeChanged",
        threadId,
        permissionMode: "auto",
      });

      // A mode the agent refuses emits ProviderError
      const beforeErrIdx = feed.events.length;
      yield* setPermissionMode(threadId, "dontAsk");
      const errEv = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ProviderError", beforeErrIdx));
      expect(errEv.message).toContain("dontAsk");

      // Stop and resume preserves model + permissionMode ("auto") + providerSessionId
      const ready2 = yield* stopAndResume(thread);

      expect(resumeParams).toEqual([{ sessionId: "acp-sess-1", cwd: "/tmp/perm", mcpServers }]);
      expect(modelCalls).toEqual([
        { call: 1, params: { sessionId: "acp-sess-1", modelId: "gemini-4-hydrogen-medium" } },
        { call: 2, params: { sessionId: "acp-sess-1", modelId: "gemini-4-hydrogen-medium" } },
      ]);
      expect(modeCalls).toEqual([
        { call: 1, modeId: "accept-edits" },
        { call: 1, modeId: "plan" },
        { call: 2, modeId: "auto" },
      ]);
      expect(ready2).toMatchObject({
        _tag: "SessionReady",
        model: "gemini-4-hydrogen-medium",
        permissionMode: "auto",
        providerSessionId: "acp-sess-1",
      });
    }),
  );
});

test("an antigravity thread skips permissions unless the user has set a mode", async () => {
  const { factory, spawnArgs } = makeFakeAcpTransportFactory();
  await run(
    factory,
    Effect.gen(function* () {
      const { feed } = yield* openThread();
      const ready = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));
      expect(ready).toMatchObject({ permissionMode: SKIP_PERMISSIONS });
      expect(spawnArgs).toEqual([["acp", SKIP_PERMISSIONS]]);
    }),
  );
});

test("an antigravity thread in a mode the agent does not have tells so, and asks as by default", async () => {
  const { factory, spawnArgs } = makeFakeAcpTransportFactory();
  await run(
    factory,
    Effect.gen(function* () {
      const { feed } = yield* openThread("/tmp/unknown-mode", { permissionMode: "bypassPermissions" });
      const error = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ProviderError"));
      expect(error.message).toContain("Unknown mode: bypassPermissions");
      const ready = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));
      expect(ready).toMatchObject({ permissionMode: "default" });
      expect(spawnArgs).toEqual([["acp"]]);
    }),
  );
});

test("an antigravity thread stopped before SessionReady starts fresh via session/new", async () => {
  const firstNew = Promise.withResolvers<void>();
  const newCalls: Array<number> = [];
  const resumeCalls: Array<number> = [];

  const { factory } = makeFakeAcpTransportFactory({
    onSessionNew: async (call) => {
      newCalls.push(call);
      if (call === 1) {
        await firstNew.promise;
      }
    },
    onSessionResume: (call) => resumeCalls.push(call),
  });

  await run(
    factory,
    Effect.gen(function* () {
      const { client, threadId, feed } = yield* openThread();

      while (newCalls.length === 0) yield* Effect.sleep("5 millis");
      yield* stopThread(threadId);
      firstNew.resolve();
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped"));

      const resumeIdx = feed.events.length;
      yield* client.sendTurn({ params: { threadId }, payload: { text: "go on" } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", resumeIdx));
      const ready = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady", resumeIdx));
      expect(ready.providerSessionId).toBe("acp-sess-2");
      expect(newCalls).toEqual([1, 2]);
      expect(resumeCalls).toEqual([]);
    }),
  );
});

test("antigravity unexpected ACP stream failure stops the thread cleanly and the next turn resumes it", async () => {
  const { factory } = makeFakeAcpTransportFactory({
    onPrompt: async ({ callIndex, emitUpdate, failStream }) => {
      if (callIndex === 1) {
        failStream(new AcpError({ message: "acp boom" }));
        return await new Promise(() => {});
      }
      emitUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Recovered" } });
      return { stopReason: "end_turn" };
    },
  });

  await run(
    factory,
    Effect.gen(function* () {
      const { client, threadId, feed } = yield* openThread();
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));

      yield* client.sendTurn({ params: { threadId }, payload: { text: "crash" } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped"));

      expect(feed.events.map((s) => s.event._tag)).toEqual([
        "ThreadStarted",
        "SessionReady",
        "TurnStarted",
        "ProviderError",
        "TurnCompleted",
        "ThreadStopped",
      ]);
      const turnErr = feed.events.find((s) => s.event._tag === "TurnCompleted")?.event;
      expect(turnErr?._tag === "TurnCompleted" && turnErr.status).toBe("error");

      const resumeIdx = feed.events.length;
      yield* client.sendTurn({ params: { threadId }, payload: { text: "retry" } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", resumeIdx));
      const done = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", resumeIdx));
      expect(done.status).toBe("completed");
      expect(feed.events.find((s) => s.event._tag === "MessageCompleted")?.event).toMatchObject({ text: "Recovered" });
    }),
  );
});

test("claude and antigravity threads coexist concurrently in the same server", async () => {
  const { factory } = makeFakeAcpTransportFactory();

  await run(
    factory,
    Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

      const claude = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp/c" } });
      const agy = yield* client.startThread({ payload: { provider: "antigravity", cwd: "/tmp/a" } });

      const feedClaude = yield* openEvents(`${base}/events?threadId=${claude.threadId}`);
      const feedAgy = yield* openEvents(`${base}/events?threadId=${agy.threadId}`);

      yield* client.sendTurn({ params: { threadId: claude.threadId }, payload: { text: "hi claude" } });
      yield* client.sendTurn({ params: { threadId: agy.threadId }, payload: { text: "hi agy" } });

      const cDone = yield* Effect.promise(() => feedClaude.waitFor((e) => e._tag === "TurnCompleted"));
      const aDone = yield* Effect.promise(() => feedAgy.waitFor((e) => e._tag === "TurnCompleted"));
      expect(cDone.status).toBe("completed");
      expect(aDone.status).toBe("completed");

      const cMsg = feedClaude.events.find((s) => s.event._tag === "MessageCompleted")?.event;
      const aMsg = feedAgy.events.find((s) => s.event._tag === "MessageCompleted")?.event;
      expect(cMsg?._tag === "MessageCompleted" && cMsg.text).toBe("Claude reply");
      expect(aMsg?._tag === "MessageCompleted" && aMsg.text).toBe("OK");
    }),
  );
});

test("antigravity starting without permissions passes the flag, ignores internal mode updates, and preserves across resume", async () => {
  const modeCalls: Array<{ call: number; modeId: string }> = [];
  const { factory, recordedSessions, spawnArgs } = makeFakeAcpTransportFactory({
    onSetMode: (call, modeId) => modeCalls.push({ call, modeId }),
  });

  await run(
    factory,
    Effect.gen(function* () {
      const thread = yield* openThread("/tmp/bypass", { permissionMode: SKIP_PERMISSIONS });
      const { feed } = thread;

      const ready = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));
      expect(ready).toMatchObject({
        _tag: "SessionReady",
        permissionMode: SKIP_PERMISSIONS,
        providerSessionId: "acp-sess-1",
      });
      expect(spawnArgs).toEqual([["acp", "--dangerously-skip-permissions"]]);
      expect(modeCalls).toEqual([]);

      // Internal ACP current_mode_update must not overwrite the flag
      recordedSessions[0]!.emitUpdate({ sessionUpdate: "current_mode_update", currentModeId: "default" });
      yield* Effect.sleep("20 millis");
      expect(feed.events.filter((s) => s.event._tag === "PermissionModeChanged")).toEqual([]);

      // Stop and resume preserves the flag and re-spawns with it
      const ready2 = yield* stopAndResume(thread);

      expect(spawnArgs).toEqual([
        ["acp", "--dangerously-skip-permissions"],
        ["acp", "--dangerously-skip-permissions"],
      ]);
      expect(modeCalls).toEqual([]);
      expect(ready2).toMatchObject({
        _tag: "SessionReady",
        permissionMode: SKIP_PERMISSIONS,
        providerSessionId: "acp-sess-1",
      });
    }),
  );
});

test("antigravity mid-session setPermissionMode restarts process to toggle --dangerously-skip-permissions, preserves model, and runs turns", async () => {
  const closedCalls: Array<number> = [];
  const resumeParams: Array<unknown> = [];
  const modelCalls: Array<{ call: number; params: unknown }> = [];
  const modeCalls: Array<{ call: number; modeId: string }> = [];
  const promptCalls: Array<{ callIndex: number; text: string }> = [];

  const { factory, spawnArgs } = makeFakeAcpTransportFactory({
    onClose: (call) => closedCalls.push(call),
    onSessionResume: (_call, params) => resumeParams.push(params),
    onSetModel: (call, params) => modelCalls.push({ call, params }),
    onSetMode: (call, modeId) => modeCalls.push({ call, modeId }),
    onPrompt: async ({ callIndex, text, emitUpdate }) => {
      promptCalls.push({ callIndex, text });
      emitUpdate({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: `call-${callIndex}:${text}` },
      });
      return { stopReason: "end_turn" };
    },
  });

  await run(
    factory,
    Effect.gen(function* () {
      const { client, threadId, feed } = yield* openThread("/tmp/toggle", {
        model: "gemini-4-hydrogen-medium",
        permissionMode: "default",
      });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));
      expect(spawnArgs).toEqual([["acp"]]);

      // Switch default -> --dangerously-skip-permissions (restarts with the flag)
      const beforeBypassIdx = feed.events.length;
      yield* setPermissionMode(threadId, SKIP_PERMISSIONS);
      const bypassChanged = yield* Effect.promise(() =>
        feed.waitFor((e) => e._tag === "PermissionModeChanged", beforeBypassIdx),
      );
      expect(bypassChanged).toEqual({
        _tag: "PermissionModeChanged",
        threadId,
        permissionMode: SKIP_PERMISSIONS,
      });
      expect(closedCalls).toEqual([1]);
      expect(spawnArgs).toEqual([["acp"], ["acp", "--dangerously-skip-permissions"]]);

      const turn1Idx = feed.events.length;
      yield* client.sendTurn({ params: { threadId }, payload: { text: "turn in bypass" } });
      const done1 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turn1Idx));
      expect(done1.status).toBe("completed");

      // Switch --dangerously-skip-permissions -> accept-edits (restarts without the flag and sets accept-edits)
      const beforeAcceptIdx = feed.events.length;
      yield* setPermissionMode(threadId, "accept-edits");
      const acceptChanged = yield* Effect.promise(() =>
        feed.waitFor((e) => e._tag === "PermissionModeChanged", beforeAcceptIdx),
      );
      expect(acceptChanged).toEqual({
        _tag: "PermissionModeChanged",
        threadId,
        permissionMode: "accept-edits",
      });
      expect(closedCalls).toEqual([1, 2]);
      expect(spawnArgs).toEqual([["acp"], ["acp", "--dangerously-skip-permissions"], ["acp"]]);
      expect(resumeParams).toEqual([
        { sessionId: "acp-sess-1", cwd: "/tmp/toggle", mcpServers },
        { sessionId: "acp-sess-1", cwd: "/tmp/toggle", mcpServers },
      ]);
      expect(modelCalls).toEqual([
        { call: 1, params: { sessionId: "acp-sess-1", modelId: "gemini-4-hydrogen-medium" } },
        { call: 2, params: { sessionId: "acp-sess-1", modelId: "gemini-4-hydrogen-medium" } },
        { call: 3, params: { sessionId: "acp-sess-1", modelId: "gemini-4-hydrogen-medium" } },
      ]);
      expect(modeCalls).toEqual([{ call: 3, modeId: "accept-edits" }]);

      const turn2Idx = feed.events.length;
      yield* client.sendTurn({ params: { threadId }, payload: { text: "turn in accept-edits" } });
      const done2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turn2Idx));
      expect(done2.status).toBe("completed");
      expect(promptCalls).toEqual([
        { callIndex: 2, text: "turn in bypass" },
        { callIndex: 3, text: "turn in accept-edits" },
      ]);
      // Must not emit ThreadStopped during intentional restart
      expect(feed.events.filter((s) => s.event._tag === "ThreadStopped")).toEqual([]);
    }),
  );
});

test("antigravity toggling --dangerously-skip-permissions while a turn is running emits ProviderError without aborting the turn", async () => {
  const turn = Promise.withResolvers<void>();

  const { factory, spawnArgs } = makeFakeAcpTransportFactory({
    onPrompt: async ({ emitUpdate }) => {
      emitUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Started" } });
      await turn.promise;
      return { stopReason: "end_turn" };
    },
  });

  await run(
    factory,
    Effect.gen(function* () {
      const { client, threadId, feed } = yield* openThread("/tmp", { permissionMode: "default" });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));

      yield* client.sendTurn({ params: { threadId }, payload: { text: "slow turn" } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "MessageDelta"));

      yield* setPermissionMode(threadId, SKIP_PERMISSIONS);
      const errEv = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ProviderError"));
      expect(errEv.message).toContain("while a turn is running");
      expect(spawnArgs).toEqual([["acp"]]);

      turn.resolve();
      const done = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
      expect(done.status).toBe("completed");
      expect(feed.events.filter((s) => s.event._tag === "PermissionModeChanged")).toEqual([]);
    }),
  );
});

test("antigravity preserves all ACP permission options and forwards selected optionId (allow_always and reject_always)", async () => {
  const outcomes: Array<unknown> = [];
  const { factory } = makeFakeAcpTransportFactory({
    onPrompt: async ({ turnIndex, requestPermission }) => {
      const outcome = await requestPermission(
        {
          toolCallId: `call-opt-${turnIndex}`,
          name: "run_command",
          rawInput: { CommandLine: turnIndex === 1 ? "git status" : "curl example.com" },
        },
        [
          { optionId: "opt-allow-once", name: "Allow once", kind: "allow_once" },
          { optionId: "opt-allow-always", name: "Always allow", kind: "allow_always" },
          { optionId: "opt-reject-once", name: "Reject once", kind: "reject_once" },
          { optionId: "opt-reject-always", name: "Reject always", kind: "reject_always" },
        ],
      );
      outcomes.push(outcome);
      return { stopReason: "end_turn" };
    },
  });

  await run(
    factory,
    Effect.gen(function* () {
      const { client, threadId, feed } = yield* openThread();
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));

      yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 1" } });
      const req1 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
      expect(req1.options).toEqual([
        { id: "opt-allow-once", label: "Allow once", kind: "allow_once" },
        { id: "opt-allow-always", label: "Always allow", kind: "allow_always" },
        { id: "opt-reject-once", label: "Reject once", kind: "reject_once" },
        { id: "opt-reject-always", label: "Reject always", kind: "reject_always" },
      ]);
      yield* client.respondToApproval({
        params: { threadId, requestId: req1.requestId },
        payload: { decision: "allow", optionId: "opt-allow-always" },
      });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

      const turn2Idx = feed.events.length;
      yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 2" } });
      const req2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested", turn2Idx));
      yield* client.respondToApproval({
        params: { threadId, requestId: req2.requestId },
        payload: { decision: "deny", optionId: "opt-reject-always" },
      });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turn2Idx));

      expect(outcomes).toEqual([
        { outcome: { outcome: "selected", optionId: "opt-allow-always" } },
        { outcome: { outcome: "selected", optionId: "opt-reject-always" } },
      ]);
    }),
  );
});

test("antigravity listProviderModels parses availableModels/currentModelId and closes session", async () => {
  const closedCalls: Array<number> = [];
  const { factory } = makeFakeAcpTransportFactory({
    availableModels: [
      { modelId: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
      { modelId: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)", description: "Reasoning" },
    ],
    onClose: (call) => closedCalls.push(call),
  });

  await run(
    factory,
    Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const res = yield* client.listProviderModels({});
      const agy = res.providers.find((p) => p.provider === "antigravity");
      expect(agy).toEqual({
        provider: "antigravity",
        permissionModes,
        defaultModelId: "gemini-4-neon-high",
        defaultEffort: null,
        error: null,
        models: [
          { id: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
          { id: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)", description: "Reasoning" },
        ],
      });
      expect(closedCalls).toEqual([1]);
    }),
  );
});

test("antigravity mid-session setModel emits ModelChanged, blocks while running, and persists across resume and bypass restart", async () => {
  const turn = Promise.withResolvers<void>();
  const modelCalls: Array<{ call: number; params: unknown }> = [];
  const { factory } = makeFakeAcpTransportFactory({
    onSetModel: (call, params) => modelCalls.push({ call, params }),
    onPrompt: async ({ turnIndex }) => {
      if (turnIndex === 1) {
        await turn.promise;
      }
      return { stopReason: "end_turn" };
    },
  });

  await run(
    factory,
    Effect.gen(function* () {
      const thread = yield* openThread("/tmp/m", { permissionMode: "default" });
      const { client, threadId, feed } = thread;
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));

      yield* client.setModel({ params: { threadId }, payload: { model: "gemini-pro-orchestrator-neon" } });
      const changed = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ModelChanged"));
      expect(changed).toEqual({ _tag: "ModelChanged", threadId, model: "gemini-pro-orchestrator-neon" });

      // Running turn rejects setModel with TurnInProgress
      yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 1" } });
      const busy = yield* Effect.flip(
        client.setModel({ params: { threadId }, payload: { model: "gemini-4-carbon-medium" } }),
      );
      expect(busy._tag).toBe("TurnInProgress");
      turn.resolve();
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

      // Restarting via --dangerously-skip-permissions preserves the switched model
      const beforeBypass = feed.events.length;
      yield* setPermissionMode(threadId, SKIP_PERMISSIONS);
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "PermissionModeChanged", beforeBypass));

      // Stop and resume preserves the switched model
      const ready2 = yield* stopAndResume(thread);
      expect(ready2).toMatchObject({ _tag: "SessionReady", model: "gemini-pro-orchestrator-neon" });

      expect(modelCalls).toEqual([
        { call: 1, params: { sessionId: "acp-sess-1", modelId: "gemini-pro-orchestrator-neon" } },
        { call: 2, params: { sessionId: "acp-sess-1", modelId: "gemini-pro-orchestrator-neon" } },
        { call: 3, params: { sessionId: "acp-sess-1", modelId: "gemini-pro-orchestrator-neon" } },
      ]);
    }),
  );
});

test("antigravity configOptions separates base models and thought_level, clamps effort on model switch, and persists across resume", async () => {
  const turn = Promise.withResolvers<void>();
  const stateByCall = new Map<number, { model: string; effort: string }>();
  const buildConfig = (model: string, effort: string): Array<Record<string, unknown>> => {
    const modelOption = {
      id: "model",
      type: "select",
      currentValue: model,
      options: [
        { value: "gemini-4-neon", name: "Gemini 4 Neon" },
        { value: "gemini-4-carbon", name: "Gemini 4 Carbon" },
        { value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
      ],
    };
    if (model === "gemini-pro-orchestrator-neon") return [modelOption];
    const effortOptions =
      model === "gemini-4-carbon"
        ? [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ]
        : [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
            { value: "xhigh", name: "Extra High" },
          ];
    const clampedEffort = model === "gemini-4-carbon" && effort === "xhigh" ? "high" : effort;
    return [
      modelOption,
      {
        id: "thought_level",
        type: "select",
        currentValue: clampedEffort,
        options: effortOptions,
      },
    ];
  };
  const configCalls: Array<{ call: number; configId: string; value: string }> = [];
  const { factory, recordedSessions } = makeFakeAcpTransportFactory({
    availableModels: [
      { modelId: "gemini-4-neon-low", name: "Gemini 4 Neon (Low)" },
      { modelId: "gemini-4-neon-medium", name: "Gemini 4 Neon (Medium)" },
      { modelId: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
      { modelId: "gemini-4-neon-xhigh", name: "Gemini 4 Neon (Extra High)" },
      { modelId: "gemini-4-carbon-low", name: "Gemini 4 Carbon (Low)" },
      { modelId: "gemini-4-carbon-high", name: "Gemini 4 Carbon (High)" },
      { modelId: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
    ],
    configOptions: buildConfig("gemini-4-neon", "high"),
    onSetConfigOption: (call, params) => {
      const configId = String(params.configId);
      const value = String(params.value);
      configCalls.push({ call, configId, value });
      const cur = stateByCall.get(call) ?? { model: "gemini-4-neon", effort: "high" };
      if (configId === "model") {
        cur.model = value;
      } else if (configId === "thought_level") {
        cur.effort = value;
      }
      stateByCall.set(call, cur);
      const configOptions = buildConfig(cur.model, cur.effort);
      recordedSessions[call - 1]?.emitUpdate({ sessionUpdate: "config_option_update", configOptions });
      return { configOptions };
    },
    onPrompt: async ({ turnIndex }) => {
      if (turnIndex === 1) {
        await turn.promise;
      }
      return { stopReason: "end_turn" };
    },
  });

  await run(
    factory,
    Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const catalogRes = yield* client.listProviderModels({});
      const agy = catalogRes.providers.find((p) => p.provider === "antigravity");
      expect(agy).toEqual({
        provider: "antigravity",
        permissionModes,
        defaultModelId: "gemini-4-neon",
        defaultEffort: "high",
        error: null,
        models: [
          { id: "gemini-4-neon", name: "Gemini 4 Neon", supportedEfforts: ["low", "medium", "high", "xhigh"] },
          { id: "gemini-4-carbon", name: "Gemini 4 Carbon", supportedEfforts: ["low", "high"] },
          { id: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
        ],
      });

      const thread = yield* openThread("/tmp/cfg", { model: "gemini-4-neon", effort: "xhigh" });
      const { threadId, feed } = thread;
      const ready1 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));
      expect(ready1).toMatchObject({ _tag: "SessionReady", model: "gemini-4-neon", effort: "xhigh" });

      // Switching to gemini-4-carbon clamps thought_level from xhigh -> high
      const beforeSwitch = feed.events.length;
      yield* client.setModel({ params: { threadId }, payload: { model: "gemini-4-carbon" } });
      const modelChanged = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ModelChanged", beforeSwitch));
      const effortClamped = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "EffortChanged", beforeSwitch));
      expect(modelChanged).toEqual({ _tag: "ModelChanged", threadId, model: "gemini-4-carbon" });
      expect(effortClamped).toEqual({ _tag: "EffortChanged", threadId, effort: "high" });
      // Once each, though the agent also reports the change itself
      yield* Effect.sleep("20 millis");
      const changes = feed.events.slice(beforeSwitch).map((s) => s.event._tag);
      expect(changes.toSorted()).toEqual(["EffortChanged", "ModelChanged"]);

      // Direct setEffort updates thought_level
      const beforeEffort = feed.events.length;
      yield* client.setEffort({ params: { threadId }, payload: { effort: "low" } });
      const effortLow = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "EffortChanged", beforeEffort));
      expect(effortLow).toEqual({ _tag: "EffortChanged", threadId, effort: "low" });

      // Mid-turn setEffort rejects with TurnInProgress
      yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 1" } });
      const busy = yield* Effect.flip(client.setEffort({ params: { threadId }, payload: { effort: "high" } }));
      expect(busy._tag).toBe("TurnInProgress");
      turn.resolve();
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

      // Stop and resume restores both switched model and effort via session/set_config_option
      const ready2 = yield* stopAndResume(thread);
      expect(ready2).toMatchObject({ _tag: "SessionReady", model: "gemini-4-carbon", effort: "low" });

      expect(configCalls).toEqual([
        { call: 2, configId: "thought_level", value: "xhigh" },
        { call: 2, configId: "model", value: "gemini-4-carbon" },
        { call: 2, configId: "thought_level", value: "low" },
        { call: 3, configId: "model", value: "gemini-4-carbon" },
        { call: 3, configId: "thought_level", value: "low" },
      ]);
    }),
  );
});

test("antigravity listProviderSkills reads the commands the agent reports in the given folder and closes the session", async () => {
  const closedCalls: Array<number> = [];
  const cwds: Array<unknown> = [];
  const { factory } = makeFakeAcpTransportFactory({
    availableCommands: [
      { name: "deploy", description: "Ship it" },
      { name: "deploy", description: "Again" },
      { name: "plan" },
    ],
    onSessionNew: (_, params) => void cwds.push(params.cwd),
    onClose: (call) => closedCalls.push(call),
  });

  await run(
    factory,
    Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const { skills } = yield* client.listProviderSkills({
        params: { provider: "antigravity" },
        query: { cwd: "/tmp/repo" },
      });
      expect(skills).toEqual([
        { name: "deploy", description: "Ship it", builtin: false },
        { name: "plan", description: "", builtin: false },
      ]);
      expect(cwds).toEqual(["/tmp/repo"]);
      expect(closedCalls).toEqual([1]);
    }),
  );
});

test("antigravity links the files and folders a message mentions that exist", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-agy-mentions-"));
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/design notes.md"), "x");
  const { factory, recordedSessions } = makeFakeAcpTransportFactory();
  const text = '@src/ と @"src/design notes.md" を見て。 @missing.ts me@src/';

  try {
    await run(
      factory,
      Effect.gen(function* () {
        const { client, threadId, feed } = yield* openThread(dir);
        yield* client.sendTurn({ params: { threadId }, payload: { text } });
        yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

        const prompts = recordedSessions
          .flatMap((session) => session.sent)
          .filter((m) => m.method === "session/prompt");
        expect(prompts.map((m) => (m.params as { readonly prompt: unknown }).prompt)).toEqual([
          [
            { type: "text", text },
            { type: "resource_link", uri: pathToFileURL(join(dir, "src")).href, name: "src/" },
            {
              type: "resource_link",
              uri: pathToFileURL(join(dir, "src/design notes.md")).href,
              name: "src/design notes.md",
            },
            aboutHrmk,
          ],
        ]);
      }),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("antigravity is told to name hiramake in its commits only if the settings say so", async () => {
  const { factory, recordedSessions } = makeFakeAcpTransportFactory();
  await run(
    factory,
    Effect.gen(function* () {
      for (const coAuthor of [true, false]) {
        const { client, threadId, feed } = yield* openThread();
        yield* client.updateSettings({ payload: { coAuthor } });
        yield* client.sendTurn({ params: { threadId }, payload: { text: "commit it" } });
        yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
      }
      const told = recordedSessions
        .flatMap((session) => session.sent)
        .filter((m) => m.method === "session/prompt")
        .map((m) => JSON.stringify(m.params).includes("Co-Authored-By: hiramake"));
      expect(told).toEqual([true, false]);
    }),
  );
});

test.each([true, false])(
  "antigravity gets the files sent with a message (agent says it takes them: %p)",
  async (acceptsAttachments) => {
    const { factory, recordedSessions } = makeFakeAcpTransportFactory({ acceptsAttachments });
    await run(
      factory,
      Effect.gen(function* () {
        const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
        const client = yield* HttpApiClient.make(Api);
        const image = yield* client.uploadAttachment({
          query: { name: "a.png", mimeType: "image/png" },
          payload: new Uint8Array([1, 2, 3]),
        });
        const notes = yield* client.uploadAttachment({
          query: { name: "notes", mimeType: "" },
          payload: new Uint8Array([4]),
        });
        const { threadId } = yield* client.startThread({
          payload: {
            provider: "antigravity",
            cwd: "/tmp",
            initialMessage: { text: "", attachmentIds: [image.id, notes.id] },
          },
        });
        const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
        yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

        const prompts = recordedSessions
          .flatMap((session) => session.sent)
          .filter((m) => m.method === "session/prompt");
        const uri = ({ id, name }: typeof image) => expect.stringMatching(new RegExp(`^file:///.*/${id}/${name}$`));
        expect(prompts.map((m) => (m.params as { readonly prompt: unknown }).prompt)).toEqual([
          [
            acceptsAttachments
              ? { type: "image", mimeType: "image/png", data: "AQID", uri: uri(image) }
              : { type: "resource_link", uri: uri(image), name: "a.png", size: 3, mimeType: "image/png" },
            { type: "resource_link", uri: uri(notes), name: "notes", size: 1 },
            aboutHrmk,
          ],
        ]);

        const created = recordedSessions.flatMap((session) => session.sent).filter((m) => m.method === "session/new");
        expect(created.map((m) => m.params)).toEqual([
          {
            cwd: "/tmp",
            mcpServers,
            ...(acceptsAttachments
              ? { additionalDirectories: [expect.stringMatching(/\/hiramake-attachments-/)] }
              : {}),
          },
        ]);
      }),
    );
  },
);

test("antigravity answers a prompt outside any thread, and is refused every change", async () => {
  const modes: Array<string> = [];
  const models: Array<unknown> = [];
  const closedCalls: Array<number> = [];
  let permission: unknown;
  const { factory } = makeFakeAcpTransportFactory({
    onSetMode: (_, mode) => modes.push(mode),
    onSetModel: (_, params) => models.push(params),
    onClose: (call) => closedCalls.push(call),
    onPrompt: async ({ text, emitUpdate, requestPermission }) => {
      permission = await requestPermission({ toolCallId: "t1", title: "rm" }, [
        { optionId: "yes", kind: "allow_once", name: "Allow" },
        { optionId: "no", kind: "reject_once", name: "Reject" },
      ]);
      for (const part of ["feat/", text]) {
        emitUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: part } });
      }
      return { stopReason: "end_turn" };
    },
  });

  await Effect.gen(function* () {
    const antigravity = yield* AntigravityAdapter;
    const store = yield* EventStore;
    expect(yield* antigravity.generateText({ cwd: "/tmp", model: "gemini-x", prompt: "name" })).toBe("feat/name");
    expect(permission).toEqual({ outcome: { outcome: "selected", optionId: "no" } });
    expect(modes).toEqual(["default"]);
    expect(models).toEqual([{ sessionId: "acp-sess-1", modelId: "gemini-x" }]);
    expect(closedCalls).toEqual([1]);
    expect((yield* store.workspace).lastSeq).toBe(0);
  }).pipe(Effect.scoped, Effect.provide(testServices({ acp: factory })), Effect.runPromise);
});

test("antigravity answers a prompt at the effort asked for, as far as the model has it", async () => {
  const buildConfig = (model: string, levels: ReadonlyArray<string>) => [
    {
      id: "model",
      currentValue: model,
      options: [
        { value: "neon", name: "Neon" },
        { value: "flash", name: "Flash" },
      ],
    },
    { id: "thought_level", currentValue: "medium", options: levels.map((value) => ({ value, name: value })) },
  ];
  const changes: Array<unknown> = [];
  const { factory } = makeFakeAcpTransportFactory({
    configOptions: buildConfig("neon", ["low", "medium", "high", "xhigh"]),
    onSetConfigOption: (_, params) => {
      changes.push([params.configId, params.value]);
      return { configOptions: buildConfig("flash", ["medium", "high"]) };
    },
  });

  await Effect.gen(function* () {
    const antigravity = yield* AntigravityAdapter;
    yield* antigravity.generateText({ cwd: "/tmp", model: "flash", effort: "xhigh", prompt: "name" });
    yield* antigravity.generateText({ cwd: "/tmp", effort: "low", prompt: "name" });
    yield* antigravity.generateText({ cwd: "/tmp", effort: "medium", prompt: "name" });
    expect(changes).toEqual([
      ["model", "flash"],
      ["thought_level", "high"],
      ["thought_level", "low"],
    ]);
  }).pipe(Effect.scoped, Effect.provide(testServices({ acp: factory })), Effect.runPromise);
});

test("antigravity goes on in a new session that is told the conversation when its own is gone", async () => {
  const resumes: Array<number> = [];
  const { factory, recordedSessions } = makeFakeAcpTransportFactory({
    lostSessions: true,
    onSessionResume: (call) => resumes.push(call),
  });
  await run(
    factory,
    Effect.gen(function* () {
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
      const client = yield* HttpApiClient.make(Api);
      const { threadId } = yield* client.startThread({
        payload: { provider: "antigravity", cwd: "/tmp", initialMessage: { text: "first question" } },
      });
      const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
      yield* stopThread(threadId);

      const from = feed.events.length;
      yield* client.sendTurn({ params: { threadId }, payload: { text: "second question" } });
      const completed = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", from));
      expect(completed).toMatchObject({ status: "completed" });
      const tags = feed.events.slice(from).map((s) => s.event._tag);
      expect(tags).toContain("SessionRebuilt");
      expect(tags).not.toContain("ProviderError");
      // One more try, as the agent asks for
      expect(resumes).toEqual([2, 2]);

      const prompt = recordedSessions[1]!.sent.find((m) => m.method === "session/prompt")!.params as {
        readonly prompt: ReadonlyArray<{ readonly text: string }>;
      };
      expect(prompt.prompt).toHaveLength(3);
      expect(prompt.prompt[0]?.text).toBe("second question");
      expect(prompt.prompt[1]).toEqual(aboutHrmk);
      expect(prompt.prompt[2]?.text).toContain("User: first question");
      expect(prompt.prompt[2]?.text).not.toContain("second question");
      const ready = feed.events.filter((s) => s.event._tag === "SessionReady").at(-1)?.event;
      expect(ready).toMatchObject({ providerSessionId: "acp-sess-2" });
    }),
  );
});

/** What Antigravity CLI writes down of its conversations, in a folder of its own. */
const makeTranscripts = () => {
  const root = mkdtempSync(join(tmpdir(), "hiramake-antigravity-"));
  const steps = new Map<string, number>();
  const write = (conversation: string, fields: Params) => {
    const logs = join(root, conversation, ".system_generated", "logs");
    mkdirSync(logs, { recursive: true });
    const step_index = steps.get(conversation) ?? 0;
    steps.set(conversation, step_index + 1);
    const line = { step_index, source: "MODEL", status: "DONE", created_at: new Date().toISOString(), ...fields };
    appendFileSync(join(logs, "transcript_full.jsonl"), `${JSON.stringify(line)}\n`);
  };
  return {
    root,
    says: (conversation: string, fields: Params) => write(conversation, { type: "PLANNER_RESPONSE", ...fields }),
    gives: (conversation: string, content: string, fields: Params = {}) =>
      write(conversation, {
        type: "GENERIC",
        content: `Created At: 2026-12-27T19:50:57+09:00\nCompleted At: 2026-12-27T19:51:03+09:00\n${content}`,
        ...fields,
      }),
    isTold: (conversation: string, content: string) =>
      write(conversation, { source: "SYSTEM", type: "SYSTEM_MESSAGE", content }),
  };
};

const invocation = (role: string) => ({ Prompt: `Work of ${role}`, Role: role, TypeName: "research" });
const created = (id: string) => `Created the following subagent:\n{\n  "conversationId":  "${id}"\n}`;
const subagentA = "aaaaaaaa-0000-4000-8000-000000000000";
const subagentB = "bbbbbbbb-0000-4000-8000-000000000000";

/** ACP's word on a subagent that was started, which it calls completed at once. */
const invoke = (emitUpdate: (update: Params) => void, toolCallId: string, role: string) => {
  const call = { toolCallId, name: "invoke_subagent", rawInput: invocation(role) };
  emitUpdate({ sessionUpdate: "tool_call", status: "in_progress", ...call });
  emitUpdate({ sessionUpdate: "tool_call_update", status: "completed", ...call });
};

test("an antigravity subagent is at work until it is done, and what it does is under its call", async () => {
  const transcripts = makeTranscripts();
  const { says, gives, isTold } = transcripts;
  const main = "acp-sess-1";
  const step = Array.from({ length: 4 }, () => Promise.withResolvers<void>());
  const { factory } = makeFakeAcpTransportFactory({
    onPrompt: async ({ turnIndex, emitUpdate }) => {
      if (turnIndex === 2) {
        // The agent writes to one of them again.
        isTold(subagentA, "More");
        says(subagentA, { tool_calls: [{ name: "send_message", args: { Message: "Again", Recipient: main } }] });
        gives(subagentA, "Message sent");
        says(subagentA, { content: "Reported" });
        await step[3]!.promise;
        return { stopReason: "end_turn" };
      }
      says(main, {
        tool_calls: ["A", "B"].map((role) => ({ name: "invoke_subagent", args: invocation(role) })),
      });
      invoke(emitUpdate, "call-a", "A");
      invoke(emitUpdate, "call-b", "B");
      gives(main, created(subagentA));
      gives(main, created(subagentB));
      isTold(subagentA, "Work of A");
      isTold(subagentB, "Work of B");
      says(subagentA, {
        thinking: "Let me see",
        tool_calls: [
          { name: "read_file", args: { Path: "/a.txt" } },
          { name: "run_command", args: { CommandLine: "false" } },
        ],
      });
      await step[0]!.promise;
      // ACP tells of a tool that needed an approval, too.
      const told = { toolCallId: `${subagentA}:call_1`, name: "run_command", rawInput: { CommandLine: "false" } };
      emitUpdate({ sessionUpdate: "tool_call", status: "pending", ...told });
      emitUpdate({ sessionUpdate: "tool_call_update", status: "completed", ...told });
      gives(subagentA, "hello");
      gives(subagentA, "", { status: "ERROR", error: "Not allowed" });
      await step[1]!.promise;
      says(subagentA, { tool_calls: [{ name: "send_message", args: { Message: "It is hello", Recipient: main } }] });
      gives(subagentA, "Message sent");
      says(subagentA, { content: "Reported" });
      await step[2]!.promise;
      // The last word of this one comes too late.
      says(subagentB, { tool_calls: [{ name: "send_message", args: { Message: "Nothing", Recipient: main } }] });
      return { stopReason: "end_turn" };
    },
  });

  await run(
    factory,
    Effect.gen(function* () {
      const { client, threadId, feed } = yield* openThread();
      const waitFor = (tag: string, toolUseId?: string, from = 0) =>
        Effect.promise(() =>
          feed.waitFor(
            (e) => e._tag === tag && (toolUseId === undefined || ("toolUseId" in e && e.toolUseId === toolUseId)),
            from,
          ),
        );
      const completed = () =>
        feed.events.flatMap(({ event }) => (event._tag === "ToolCompleted" ? [event.toolUseId] : []));

      yield* client.sendTurn({ params: { threadId }, payload: { text: "go" } });
      yield* waitFor("ToolStarted", `${subagentA}:3`);
      expect(completed()).toEqual([]);

      step[0]!.resolve();
      yield* waitFor("ToolCompleted", `${subagentA}:3`);
      expect(completed()).toEqual([`${subagentA}:2`, `${subagentA}:3`]);

      step[1]!.resolve();
      expect(yield* waitFor("ToolCompleted", "call-a")).toMatchObject({ isError: false, output: "It is hello" });
      expect(completed()).not.toContain("call-b");

      step[2]!.resolve();
      yield* waitFor("TurnCompleted");
      expect(
        feed.events.map(({ event }) => event).find((e) => e._tag === "ToolCompleted" && e.toolUseId === "call-b"),
      ).toMatchObject({ isError: false, output: "Nothing" });
      expect(completed()).toEqual([`${subagentA}:2`, `${subagentA}:3`, "call-a", "call-b"]);
      const under = feed.events.flatMap(({ event }): ReadonlyArray<unknown> => {
        if (!("parentToolUseId" in event) || event.parentToolUseId !== "call-a") return [];
        if (event._tag === "ToolStarted") return [[event.name, event.input]];
        return event._tag === "ToolCompleted" ? [[event.output, event.isError]] : "text" in event ? [event.text] : [];
      });
      expect(under).toEqual([
        "Let me see",
        ["read_file", { Path: "/a.txt" }],
        ["run_command", { CommandLine: "false" }],
        ["hello", false],
        ["Not allowed", true],
        "It is hello",
        "Reported",
      ]);

      const from = feed.events.length;
      // The transcripts tell the time in seconds, and what is from before the turn is not part of it.
      yield* Effect.sleep("1 second");
      says(subagentB, { content: "Reported" });
      yield* Effect.sleep("1 second");
      yield* client.sendTurn({ params: { threadId }, payload: { text: "more" } });
      yield* waitFor("SubagentResumed", "call-a", from);
      expect(yield* waitFor("ToolCompleted", "call-a", from)).toMatchObject({ output: "Again" });
      step[3]!.resolve();
      yield* waitFor("TurnCompleted", undefined, from);
      expect(feed.events.slice(from).filter(({ event }) => event._tag === "SubagentResumed")).toHaveLength(1);
    }),
    transcripts.root,
  ).finally(() => rmSync(transcripts.root, { recursive: true, force: true }));
}, 15_000);

test("an antigravity subagent whose transcript can't be read is at work until the turn is over", async () => {
  const answer = Promise.withResolvers<void>();
  const { factory } = makeFakeAcpTransportFactory({
    onPrompt: async ({ turnIndex, emitUpdate, waitForCancel }) => {
      invoke(emitUpdate, `call-${turnIndex}`, "A");
      emitUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Started" } });
      if (turnIndex === 1) {
        await answer.promise;
        return { stopReason: "end_turn" };
      }
      await waitForCancel();
      return { stopReason: "cancelled" };
    },
  });
  await run(
    factory,
    Effect.gen(function* () {
      const { client, threadId, feed } = yield* openThread();
      const tags = (from = 0) => feed.events.slice(from).map(({ event }) => event._tag);
      yield* client.sendTurn({ params: { threadId }, payload: { text: "go" } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "MessageDelta"));
      expect(tags()).not.toContain("ToolCompleted");
      answer.resolve();
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
      expect(tags().slice(-2)).toEqual(["ToolCompleted", "TurnCompleted"]);

      // One that is cut short is not completed.
      const from = feed.events.length;
      yield* client.sendTurn({ params: { threadId }, payload: { text: "again" } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "MessageDelta", from));
      yield* client.interrupt({ params: { threadId } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", from));
      expect(tags(from)).not.toContain("ToolCompleted");
    }),
  );
});
