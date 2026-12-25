import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { BunHttpServer, BunServices } from "@effect/platform-bun";
import { Cause, Effect, Layer, Predicate, Queue, Stream } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api, type PermissionMode } from "@hiramake/protocol";
import * as Database from "../src/store/Database";
import { EventStore } from "../src/store/EventStore";
import { Git } from "../src/git/Git";
import { GitActionService } from "../src/git/GitActionService";
import { GitService } from "../src/git/GitService";
import { PrimaryBranchSync } from "../src/git/PrimaryBranchSync";
import { EventStreams } from "../src/http/EventStreams";
import { HttpLive } from "../src/http/Http";
import { ProjectService } from "../src/projects/ProjectService";
import { ProviderService } from "../src/providers/ProviderService";
import { UsageService } from "../src/providers/UsageService";
import { AcpError, type AcpTransport, type AcpTransportFactory } from "../src/providers/AcpClient";
import { AntigravityAdapter } from "../src/providers/AntigravityAdapter";
import { ClaudeAdapter } from "../src/providers/ClaudeAdapter";
import { WorktreeService } from "../src/projects/WorktreeService";
import { WorktreeSetupService } from "../src/projects/WorktreeSetupService";
import { TerminalService } from "../src/host/TerminalService";
import { tempAttachmentsLayer } from "./attachments";
import { hostLayer } from "./host";
import { openEvents } from "./events";

interface FakeAcpHooks {
  readonly availableModels?: ReadonlyArray<{
    readonly modelId: string;
    readonly name: string;
    readonly description?: string;
  }>;
  readonly configOptions?: ReadonlyArray<Record<string, unknown>>;
  /** Reported in an `available_commands_update` once the session has started. */
  readonly availableCommands?: ReadonlyArray<Record<string, unknown>>;
  readonly onSessionNew?: (callIndex: number, params: unknown) => void | Promise<void>;
  /** No session can be resumed. */
  readonly lostSessions?: boolean;
  readonly onSessionResume?: (callIndex: number, params: unknown) => void;
  readonly onSetModel?: (callIndex: number, params: unknown) => void;
  readonly onSetConfigOption?: (
    callIndex: number,
    params: unknown,
  ) => { readonly configOptions?: ReadonlyArray<Record<string, unknown>> } | void;
  readonly onSetMode?: (callIndex: number, modeId: string) => void;
  readonly onCancel?: (callIndex: number) => void;
  readonly onClose?: (callIndex: number) => void;
  readonly emitEchoedModeUpdate?: boolean;
  readonly acceptsAttachments?: boolean;
  readonly onPrompt?: (ctx: {
    readonly callIndex: number;
    readonly turnIndex: number;
    readonly text: string;
    readonly emitNotification: (method: string, params: unknown) => void;
    readonly requestPermission: (
      toolCall: Record<string, unknown>,
      options: ReadonlyArray<Record<string, unknown>>,
    ) => Promise<unknown>;
    readonly waitForCancel: () => Promise<void>;
    readonly failStream: (err?: AcpError) => void;
    readonly closeStream: () => void;
  }) => Promise<unknown>;
}

interface RecordedSession {
  readonly callIndex: number;
  readonly args: ReadonlyArray<string>;
  readonly sent: Array<Record<string, unknown>>;
  readonly emitNotification: (method: string, params: unknown) => void;
  readonly failStream: (err?: AcpError) => void;
  readonly closeStream: () => void;
}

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

      const emitNotification = (method: string, params: unknown) => {
        pushIncoming({ jsonrpc: "2.0", method, params });
      };

      const failStream = (err = new AcpError({ message: "ACP process crashed" })) => {
        if (closed) return;
        closed = true;
        Queue.failCauseUnsafe(incoming, Cause.fail(err));
      };

      const closeStream = () => {
        if (closed) return;
        closed = true;
        Queue.endUnsafe(incoming);
      };

      const recorded: RecordedSession = {
        callIndex: currentCall,
        args: input.args,
        sent,
        emitNotification,
        failStream,
        closeStream,
      };
      recordedSessions.push(recorded);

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
              reply({
                sessionId: `acp-sess-${currentCall}`,
                models: {
                  availableModels: hooks.availableModels ?? [
                    { modelId: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
                  ],
                  currentModelId: "gemini-4-neon-high",
                },
                modes: { currentModeId: "default" },
                ...(hooks.configOptions !== undefined ? { configOptions: hooks.configOptions } : {}),
              });
              if (hooks.availableCommands !== undefined) {
                emitNotification("session/update", {
                  sessionId: `acp-sess-${currentCall}`,
                  update: { sessionUpdate: "available_commands_update", availableCommands: hooks.availableCommands },
                });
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
              const resumedId = Predicate.isString(params.sessionId) ? params.sessionId : `acp-sess-${currentCall}`;
              reply({
                sessionId: resumedId,
                models: {
                  availableModels: hooks.availableModels ?? [
                    { modelId: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
                  ],
                  currentModelId: "gemini-4-neon-high",
                },
                modes: { currentModeId: "default" },
                ...(hooks.configOptions !== undefined ? { configOptions: hooks.configOptions } : {}),
              });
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
              hooks.onSetMode?.(currentCall, modeId);
              if (hooks.emitEchoedModeUpdate !== false) {
                emitNotification("session/update", {
                  sessionId: `acp-sess-${currentCall}`,
                  update: { sessionUpdate: "current_mode_update", currentModeId: modeId },
                });
              }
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
                    emitNotification,
                    requestPermission,
                    waitForCancel,
                    failStream,
                    closeStream,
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

              emitNotification("session/update", {
                sessionId: `acp-sess-${currentCall}`,
                update: {
                  sessionUpdate: "agent_thought_chunk",
                  content: { type: "text", text: "Thinking..." },
                },
              });
              emitNotification("session/update", {
                sessionId: `acp-sess-${currentCall}`,
                update: {
                  sessionUpdate: "agent_message_chunk",
                  content: { type: "text", text: "OK" },
                },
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
      setModel: async () => {},
      applyFlagSettings: async () => {},
      supportedModels: async () => [],
      close: () => void gen.return(undefined),
    });
  }) as unknown as typeof query;

/** What stops a thread once it sat idle. */
const stopThread = (threadId: string) => ProviderService.use((threads) => threads.stopIfActive(threadId));

const setPermissionMode = (threadId: string, permissionMode: PermissionMode) =>
  AntigravityAdapter.use((adapter) => adapter.setPermissionMode(threadId, permissionMode));

const makeTestLive = (factory: AcpTransportFactory) =>
  HttpRouter.serve(HttpLive, { disableLogger: true, disableListenLog: true }).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        ProjectService.layer,
        WorktreeService.layer({ defaultRoot: join(tmpdir(), "hiramake-antigravity-test-worktrees") }),
        GitActionService.layer.pipe(Layer.provideMerge(GitService.layer)),
        PrimaryBranchSync.layer,
      ).pipe(
        Layer.provideMerge(Layer.mergeAll(ProviderService.layer, UsageService.layer)),
        Layer.provideMerge(TerminalService.layer),
        Layer.provideMerge(WorktreeSetupService.layer),
        Layer.provideMerge(ClaudeAdapter.layerWith(makeFakeClaudeQuery())),
        Layer.provideMerge(AntigravityAdapter.layerWith(factory)),
        Layer.provideMerge(EventStore.layer),
        Layer.provideMerge(tempAttachmentsLayer),
        Layer.provideMerge(Database.layer(":memory:")),
        Layer.provideMerge(Git.layer),
        Layer.provideMerge(hostLayer),
        Layer.provideMerge(BunServices.layer),
      ),
    ),
    Layer.provide(EventStreams.layer),
    Layer.provideMerge(BunHttpServer.layerTest),
  );

test("antigravity round trip over HTTP and SSE handles thinking, message, tool calls, permission allow, and stop", async () => {
  const closedCalls: Array<number> = [];
  const permissionOutcomes: Array<unknown> = [];
  const { factory } = makeFakeAcpTransportFactory({
    onClose: (call) => closedCalls.push(call),
    onPrompt: async ({ callIndex, turnIndex, emitNotification, requestPermission }) => {
      const sessionId = `acp-sess-${callIndex}`;
      emitNotification("session/update", {
        sessionId,
        update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Let me " } },
      });
      emitNotification("session/update", {
        sessionId,
        update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "think." } },
      });
      emitNotification("session/update", {
        sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Running " } },
      });
      emitNotification("session/update", {
        sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ls." } },
      });
      emitNotification("session/update", {
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: `call-${turnIndex}`,
          name: "run_command",
          status: "in_progress",
          kind: "execute",
          title: "echo hello",
          rawInput: { CommandLine: "echo hello" },
        },
      });
      // Intermediate pending/in_progress updates must not emit duplicate ToolStarted or ToolCompleted
      emitNotification("session/update", {
        sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: `call-${turnIndex}`,
          name: "run_command",
          status: "pending",
          title: "echo hello",
          rawInput: { CommandLine: "echo hello" },
        },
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
      emitNotification("session/update", {
        sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: `call-${turnIndex}`,
          status: "in_progress",
        },
      });
      emitNotification("session/update", {
        sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: `call-${turnIndex}`,
          status: "completed",
          rawOutput: { output: "hello\n", exit_code: 0 },
        },
      });
      return { stopReason: "end_turn" };
    },
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "antigravity", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));

    yield* client.sendTurn({ params: { threadId }, payload: { text: "run echo" } });

    const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
    if (approval._tag !== "ApprovalRequested") throw new Error("unreachable");
    expect(approval.toolName).toBe("run_command");
    expect(approval.reason).toBe("echo hello");
    expect(approval.input).toEqual({ CommandLine: "echo hello" });

    yield* client.respondToApproval({
      params: { threadId, requestId: approval.requestId },
      payload: { decision: "allow" },
    });

    const done = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
    expect(done._tag === "TurnCompleted" && done.status).toBe("completed");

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
    expect(feed.events.filter((s) => s.event._tag === "ToolStarted")).toHaveLength(1);
    expect(feed.events.find((s) => s.event._tag === "ToolCompleted")?.event).toMatchObject({
      _tag: "ToolCompleted",
      toolUseId: "call-1",
      isError: false,
      output: "hello\n",
    });

    yield* stopThread(threadId);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped"));
    expect(closedCalls).toEqual([1]);
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(factory))));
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
  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
    const { threadId } = yield* client.startThread({ payload: { provider: "antigravity", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    yield* client.sendTurn({ params: { threadId }, payload: { text: "go" } });
    for (const decision of ["deny", "allow"] as const) {
      const from = feed.events.length;
      const asked = yield* Effect.promise(() =>
        feed.waitFor((e) => e._tag === "ApprovalRequested", decision === "deny" ? 0 : from - 1),
      );
      if (asked._tag !== "ApprovalRequested") throw new Error("unreachable");
      yield* client.respondToApproval({ params: { threadId, requestId: asked.requestId }, payload: { decision } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalResolved", from));
    }
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
    expect(outcomes).toEqual([{ outcome: { outcome: "cancelled" } }, { outcome: { outcome: "cancelled" } }]);
  }).pipe(Effect.scoped, Effect.provide(makeTestLive(factory)), Effect.runPromise);
});

test("antigravity approval deny selects reject_once, handles failed tools, and returns 404 for unknown approvals", async () => {
  const permissionOutcomes: Array<unknown> = [];
  const { factory } = makeFakeAcpTransportFactory({
    onPrompt: async ({ callIndex, emitNotification, requestPermission }) => {
      const sessionId = `acp-sess-${callIndex}`;
      emitNotification("session/update", {
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "call-deny",
          name: "run_command",
          status: "in_progress",
          rawInput: { CommandLine: "rm -rf /tmp/x" },
        },
      });
      const outcome = await requestPermission(
        { toolCallId: "call-deny", name: "run_command", rawInput: { CommandLine: "rm -rf /tmp/x" } },
        [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "reject", name: "Reject", kind: "reject_once" },
        ],
      );
      permissionOutcomes.push(outcome);
      emitNotification("session/update", {
        sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "call-deny",
          status: "failed",
          rawOutput: "User denied permission",
        },
      });
      return { stopReason: "end_turn" };
    },
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "antigravity", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    const missing = yield* Effect.flip(
      client.respondToApproval({
        params: { threadId, requestId: "missing" },
        payload: { decision: "allow" },
      }),
    );
    expect(missing._tag).toBe("ApprovalNotFound");

    yield* client.sendTurn({ params: { threadId }, payload: { text: "delete it" } });
    const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
    if (approval._tag !== "ApprovalRequested") throw new Error("unreachable");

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
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(factory))));
});

test("antigravity interrupt cancels pending approval, notifies session/cancel, and permits follow-up turns", async () => {
  const cancels: Array<number> = [];
  const outcomes: Array<unknown> = [];
  const { factory } = makeFakeAcpTransportFactory({
    onCancel: (call) => cancels.push(call),
    onPrompt: async ({ turnIndex, emitNotification, requestPermission, waitForCancel }) => {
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
      emitNotification("session/update", {
        sessionId: "acp-sess-1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Turn 2 ok" } },
      });
      return { stopReason: "end_turn" };
    },
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "antigravity", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    yield* client.sendTurn({ params: { threadId }, payload: { text: "sleep" } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));

    yield* client.interrupt({ params: { threadId } });
    const interrupted = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
    expect(interrupted._tag === "TurnCompleted" && interrupted.status).toBe("interrupted");
    expect(cancels).toEqual([1]);
    expect(outcomes).toEqual([{ outcome: { outcome: "cancelled" } }]);

    const turn2Start = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "continue" } });
    const done2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turn2Start));
    expect(done2._tag === "TurnCompleted" && done2.status).toBe("completed");
    expect(feed.events.slice(turn2Start).find((s) => s.event._tag === "MessageCompleted")?.event).toMatchObject({
      _tag: "MessageCompleted",
      text: "Turn 2 ok",
    });
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(factory))));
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

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
    const { threadId } = yield* client.startThread({ payload: { provider: "antigravity", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    const prompted = (count: number) =>
      Effect.gen(function* () {
        while (texts.length < count) yield* Effect.sleep("5 millis");
      }).pipe(Effect.timeout("3 seconds"), Effect.orDie);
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
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(factory))));
});

test("antigravity permissionMode maps modes, deduplicates echoed updates, rejects unsupported modes, and preserves across resume", async () => {
  const modeCalls: Array<{ call: number; modeId: string }> = [];
  const resumeParams: Array<unknown> = [];
  const modelCalls: Array<{ call: number; params: unknown }> = [];
  const { factory, recordedSessions } = makeFakeAcpTransportFactory({
    onSetMode: (call, modeId) => modeCalls.push({ call, modeId }),
    onSessionResume: (_call, params) => resumeParams.push(params),
    onSetModel: (call, params) => modelCalls.push({ call, params }),
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({
      payload: {
        provider: "antigravity",
        cwd: "/tmp/perm",
        model: "gemini-4-hydrogen-medium",
        permissionMode: "acceptEdits",
      },
    });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    const ready = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));
    expect(ready).toMatchObject({
      _tag: "SessionReady",
      model: "gemini-4-hydrogen-medium",
      permissionMode: "acceptEdits",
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
    recordedSessions[0]!.emitNotification("session/update", {
      sessionId: "acp-sess-1",
      update: { sessionUpdate: "current_mode_update", currentModeId: "auto" },
    });
    const autoChange = yield* Effect.promise(() =>
      feed.waitFor((e) => e._tag === "PermissionModeChanged", afterPlanIdx),
    );
    expect(autoChange).toEqual({
      _tag: "PermissionModeChanged",
      threadId,
      permissionMode: "auto",
    });

    // Unsupported mode emits ProviderError
    const beforeErrIdx = feed.events.length;
    yield* setPermissionMode(threadId, "dontAsk");
    const errEv = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ProviderError", beforeErrIdx));
    expect(errEv._tag === "ProviderError" && errEv.message).toContain("dontAsk");

    // Stop and resume preserves model + permissionMode ("auto") + providerSessionId
    const stopIdx = feed.events.length;
    yield* stopThread(threadId);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped", stopIdx));

    const resumeIdx = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "go on" } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", resumeIdx));
    const ready2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady", resumeIdx));

    expect(resumeParams).toEqual([{ sessionId: "acp-sess-1", cwd: "/tmp/perm", mcpServers: [] }]);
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
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(factory))));
});

test("an antigravity thread stopped before SessionReady starts fresh via session/new", async () => {
  let releaseFirstNew!: () => void;
  const firstNewGate = new Promise<void>((resolve) => {
    releaseFirstNew = resolve;
  });
  const newCalls: Array<number> = [];
  const resumeCalls: Array<number> = [];

  const { factory } = makeFakeAcpTransportFactory({
    onSessionNew: async (call) => {
      newCalls.push(call);
      if (call === 1) {
        await firstNewGate;
      }
    },
    onSessionResume: (call) => resumeCalls.push(call),
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "antigravity", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    // Wait briefly until session/new #1 is entered, then stop before SessionReady
    yield* Effect.sleep("20 millis");
    yield* stopThread(threadId);
    releaseFirstNew();
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped"));

    const resumeIdx = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "go on" } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", resumeIdx));
    const ready = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady", resumeIdx));
    expect(ready._tag === "SessionReady" && ready.providerSessionId).toBe("acp-sess-2");
    expect(newCalls).toEqual([1, 2]);
    expect(resumeCalls).toEqual([]);
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(factory))));
});

test("antigravity unexpected ACP stream failure stops the thread cleanly and the next turn resumes it", async () => {
  const { factory } = makeFakeAcpTransportFactory({
    onPrompt: async ({ callIndex, emitNotification, failStream }) => {
      if (callIndex === 1) {
        failStream(new AcpError({ message: "acp boom" }));
        return await new Promise(() => {});
      }
      emitNotification("session/update", {
        sessionId: "acp-sess-1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Recovered" } },
      });
      return { stopReason: "end_turn" };
    },
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "antigravity", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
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
    expect(done._tag === "TurnCompleted" && done.status).toBe("completed");
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(factory))));
});

test("claude and antigravity threads coexist concurrently in the same server", async () => {
  const { factory } = makeFakeAcpTransportFactory();

  const program = Effect.gen(function* () {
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
    expect(cDone._tag === "TurnCompleted" && cDone.status).toBe("completed");
    expect(aDone._tag === "TurnCompleted" && aDone.status).toBe("completed");

    const cMsg = feedClaude.events.find((s) => s.event._tag === "MessageCompleted")?.event;
    const aMsg = feedAgy.events.find((s) => s.event._tag === "MessageCompleted")?.event;
    expect(cMsg?._tag === "MessageCompleted" && cMsg.text).toBe("Claude reply");
    expect(aMsg?._tag === "MessageCompleted" && aMsg.text).toBe("OK");
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(factory))));
});

test("antigravity starting in bypassPermissions passes --dangerously-skip-permissions, ignores internal mode updates, and preserves across resume", async () => {
  const modeCalls: Array<{ call: number; modeId: string }> = [];
  const { factory, recordedSessions, spawnArgs } = makeFakeAcpTransportFactory({
    onSetMode: (call, modeId) => modeCalls.push({ call, modeId }),
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({
      payload: { provider: "antigravity", cwd: "/tmp/bypass", permissionMode: "bypassPermissions" },
    });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    const ready = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));
    expect(ready).toMatchObject({
      _tag: "SessionReady",
      permissionMode: "bypassPermissions",
      providerSessionId: "acp-sess-1",
    });
    expect(spawnArgs).toEqual([["acp", "--dangerously-skip-permissions"]]);
    expect(modeCalls).toEqual([]);

    // Internal ACP current_mode_update must not overwrite bypassPermissions
    recordedSessions[0]!.emitNotification("session/update", {
      sessionId: "acp-sess-1",
      update: { sessionUpdate: "current_mode_update", currentModeId: "default" },
    });
    yield* Effect.sleep("20 millis");
    expect(feed.events.filter((s) => s.event._tag === "PermissionModeChanged")).toEqual([]);

    // Stop and resume preserves bypassPermissions and re-spawns with --dangerously-skip-permissions
    const stopIdx = feed.events.length;
    yield* stopThread(threadId);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped", stopIdx));

    const resumeIdx = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "go on" } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", resumeIdx));
    const ready2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady", resumeIdx));

    expect(spawnArgs).toEqual([
      ["acp", "--dangerously-skip-permissions"],
      ["acp", "--dangerously-skip-permissions"],
    ]);
    expect(modeCalls).toEqual([]);
    expect(ready2).toMatchObject({
      _tag: "SessionReady",
      permissionMode: "bypassPermissions",
      providerSessionId: "acp-sess-1",
    });
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(factory))));
});

test("antigravity mid-session setPermissionMode restarts process to toggle bypassPermissions, preserves model, and runs turns", async () => {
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
    onPrompt: async ({ callIndex, text, emitNotification }) => {
      promptCalls.push({ callIndex, text });
      emitNotification("session/update", {
        sessionId: "acp-sess-1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `call-${callIndex}:${text}` } },
      });
      return { stopReason: "end_turn" };
    },
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({
      payload: {
        provider: "antigravity",
        cwd: "/tmp/toggle",
        model: "gemini-4-hydrogen-medium",
        permissionMode: "default",
      },
    });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));
    expect(spawnArgs).toEqual([["acp"]]);

    // Switch default -> bypassPermissions (restarts with --dangerously-skip-permissions)
    const beforeBypassIdx = feed.events.length;
    yield* setPermissionMode(threadId, "bypassPermissions");
    const bypassChanged = yield* Effect.promise(() =>
      feed.waitFor((e) => e._tag === "PermissionModeChanged", beforeBypassIdx),
    );
    expect(bypassChanged).toEqual({
      _tag: "PermissionModeChanged",
      threadId,
      permissionMode: "bypassPermissions",
    });
    expect(closedCalls).toEqual([1]);
    expect(spawnArgs).toEqual([["acp"], ["acp", "--dangerously-skip-permissions"]]);
    // Must not emit ThreadStopped during intentional restart
    expect(feed.events.filter((s) => s.event._tag === "ThreadStopped")).toEqual([]);

    // Run a turn on the restarted bypass process
    const turn1Idx = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "turn in bypass" } });
    const done1 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turn1Idx));
    expect(done1._tag === "TurnCompleted" && done1.status).toBe("completed");

    // Switch bypassPermissions -> acceptEdits (restarts without --dangerously-skip-permissions and sets accept-edits)
    const beforeAcceptIdx = feed.events.length;
    yield* setPermissionMode(threadId, "acceptEdits");
    const acceptChanged = yield* Effect.promise(() =>
      feed.waitFor((e) => e._tag === "PermissionModeChanged", beforeAcceptIdx),
    );
    expect(acceptChanged).toEqual({
      _tag: "PermissionModeChanged",
      threadId,
      permissionMode: "acceptEdits",
    });
    expect(closedCalls).toEqual([1, 2]);
    expect(spawnArgs).toEqual([["acp"], ["acp", "--dangerously-skip-permissions"], ["acp"]]);
    expect(resumeParams).toEqual([
      { sessionId: "acp-sess-1", cwd: "/tmp/toggle", mcpServers: [] },
      { sessionId: "acp-sess-1", cwd: "/tmp/toggle", mcpServers: [] },
    ]);
    expect(modelCalls).toEqual([
      { call: 1, params: { sessionId: "acp-sess-1", modelId: "gemini-4-hydrogen-medium" } },
      { call: 2, params: { sessionId: "acp-sess-1", modelId: "gemini-4-hydrogen-medium" } },
      { call: 3, params: { sessionId: "acp-sess-1", modelId: "gemini-4-hydrogen-medium" } },
    ]);
    expect(modeCalls).toEqual([{ call: 3, modeId: "accept-edits" }]);

    // Run a turn on the third process
    const turn2Idx = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "turn in acceptEdits" } });
    const done2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turn2Idx));
    expect(done2._tag === "TurnCompleted" && done2.status).toBe("completed");
    expect(promptCalls).toEqual([
      { callIndex: 2, text: "turn in bypass" },
      { callIndex: 3, text: "turn in acceptEdits" },
    ]);
    expect(feed.events.filter((s) => s.event._tag === "ThreadStopped")).toEqual([]);
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(factory))));
});

test("antigravity toggling bypassPermissions while a turn is running emits ProviderError without aborting the turn", async () => {
  let releaseTurn!: () => void;
  const turnGate = new Promise<void>((resolve) => {
    releaseTurn = resolve;
  });

  const { factory, spawnArgs } = makeFakeAcpTransportFactory({
    onPrompt: async ({ emitNotification }) => {
      emitNotification("session/update", {
        sessionId: "acp-sess-1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Started" } },
      });
      await turnGate;
      return { stopReason: "end_turn" };
    },
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({
      payload: { provider: "antigravity", cwd: "/tmp", permissionMode: "default" },
    });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));

    yield* client.sendTurn({ params: { threadId }, payload: { text: "slow turn" } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "MessageDelta"));

    yield* setPermissionMode(threadId, "bypassPermissions");
    const errEv = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ProviderError"));
    expect(errEv._tag === "ProviderError" && errEv.message).toContain("ターン実行中");
    expect(spawnArgs).toEqual([["acp"]]);

    releaseTurn();
    const done = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
    expect(done._tag === "TurnCompleted" && done.status).toBe("completed");
    expect(feed.events.filter((s) => s.event._tag === "PermissionModeChanged")).toEqual([]);
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(factory))));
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

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "antigravity", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));

    // Turn 1: choose allow_always
    yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 1" } });
    const req1 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
    if (req1._tag !== "ApprovalRequested") throw new Error("unreachable");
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

    // Turn 2: choose reject_always
    const turn2Idx = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 2" } });
    const req2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested", turn2Idx));
    if (req2._tag !== "ApprovalRequested") throw new Error("unreachable");
    yield* client.respondToApproval({
      params: { threadId, requestId: req2.requestId },
      payload: { decision: "deny", optionId: "opt-reject-always" },
    });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turn2Idx));

    expect(outcomes).toEqual([
      { outcome: { outcome: "selected", optionId: "opt-allow-always" } },
      { outcome: { outcome: "selected", optionId: "opt-reject-always" } },
    ]);
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(factory))));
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

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const res = yield* client.listProviderModels({});
    const agy = res.providers.find((p) => p.provider === "antigravity");
    expect(agy).toEqual({
      provider: "antigravity",
      defaultModelId: "gemini-4-neon-high",
      defaultEffort: null,
      error: null,
      models: [
        { id: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
        { id: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)", description: "Reasoning" },
      ],
    });
    expect(closedCalls).toEqual([1]);
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(factory))));
});

test("antigravity mid-session setModel emits ModelChanged, blocks while running, and persists across resume and bypass restart", async () => {
  let releaseTurn!: () => void;
  const turnGate = new Promise<void>((resolve) => {
    releaseTurn = resolve;
  });
  const modelCalls: Array<{ call: number; params: unknown }> = [];
  const { factory } = makeFakeAcpTransportFactory({
    onSetModel: (call, params) => modelCalls.push({ call, params }),
    onPrompt: async ({ turnIndex }) => {
      if (turnIndex === 1) {
        await turnGate;
      }
      return { stopReason: "end_turn" };
    },
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "antigravity", cwd: "/tmp/m" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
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
    releaseTurn();
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

    // Restarting via bypassPermissions preserves the switched model
    const beforeBypass = feed.events.length;
    yield* setPermissionMode(threadId, "bypassPermissions");
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "PermissionModeChanged", beforeBypass));

    // Stop and resume preserves the switched model
    const stopIdx = feed.events.length;
    yield* stopThread(threadId);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped", stopIdx));
    const resumeIdx = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "go on" } });
    const ready2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady", resumeIdx));
    expect(ready2).toMatchObject({ _tag: "SessionReady", model: "gemini-pro-orchestrator-neon" });

    expect(modelCalls).toEqual([
      { call: 1, params: { sessionId: "acp-sess-1", modelId: "gemini-pro-orchestrator-neon" } },
      { call: 2, params: { sessionId: "acp-sess-1", modelId: "gemini-pro-orchestrator-neon" } },
      { call: 3, params: { sessionId: "acp-sess-1", modelId: "gemini-pro-orchestrator-neon" } },
    ]);
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(factory))));
});

test("antigravity configOptions separates base models and thought_level, clamps effort on model switch, and persists across resume", async () => {
  let releaseTurn!: () => void;
  const turnGate = new Promise<void>((resolve) => {
    releaseTurn = resolve;
  });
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
    onSessionNew: (call) => {
      stateByCall.set(call, { model: "gemini-4-neon", effort: "high" });
    },
    onSessionResume: (call) => {
      stateByCall.set(call, { model: "gemini-4-neon", effort: "high" });
    },
    onSetConfigOption: (call, params) => {
      const p = Predicate.isObject(params) ? params : {};
      const configId = Predicate.isString(p.configId) ? p.configId : "";
      const value = Predicate.isString(p.value) ? p.value : "";
      configCalls.push({ call, configId, value });
      const cur = stateByCall.get(call) ?? { model: "gemini-4-neon", effort: "high" };
      if (configId === "model") {
        cur.model = value;
        if (cur.model === "gemini-4-carbon" && cur.effort === "xhigh") {
          cur.effort = "high";
        }
      } else if (configId === "thought_level") {
        cur.effort = value;
      }
      stateByCall.set(call, cur);
      const configOptions = buildConfig(cur.model, cur.effort);
      recordedSessions[call - 1]?.emitNotification("session/update", {
        sessionId: `acp-sess-${call}`,
        update: { sessionUpdate: "config_option_update", configOptions },
      });
      return { configOptions };
    },
    onPrompt: async ({ turnIndex }) => {
      if (turnIndex === 1) {
        await turnGate;
      }
      return { stopReason: "end_turn" };
    },
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const catalogRes = yield* client.listProviderModels({});
    const agy = catalogRes.providers.find((p) => p.provider === "antigravity");
    expect(agy).toEqual({
      provider: "antigravity",
      defaultModelId: "gemini-4-neon",
      defaultEffort: "high",
      error: null,
      models: [
        { id: "gemini-4-neon", name: "Gemini 4 Neon", supportedEfforts: ["low", "medium", "high", "xhigh"] },
        { id: "gemini-4-carbon", name: "Gemini 4 Carbon", supportedEfforts: ["low", "high"] },
        { id: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
      ],
    });

    const { threadId } = yield* client.startThread({
      payload: { provider: "antigravity", cwd: "/tmp/cfg", model: "gemini-4-neon", effort: "xhigh" },
    });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
    const ready1 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady"));
    expect(ready1).toMatchObject({ _tag: "SessionReady", model: "gemini-4-neon", effort: "xhigh" });

    // Switching to gemini-4-carbon clamps thought_level from xhigh -> high without duplicate EffortChanged events
    const beforeSwitch = feed.events.length;
    yield* client.setModel({ params: { threadId }, payload: { model: "gemini-4-carbon" } });
    const modelChanged = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ModelChanged", beforeSwitch));
    const effortClamped = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "EffortChanged", beforeSwitch));
    expect(modelChanged).toEqual({ _tag: "ModelChanged", threadId, model: "gemini-4-carbon" });
    expect(effortClamped).toEqual({ _tag: "EffortChanged", threadId, effort: "high" });

    // Direct setEffort updates thought_level
    const beforeEffort = feed.events.length;
    yield* client.setEffort({ params: { threadId }, payload: { effort: "low" } });
    const effortLow = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "EffortChanged", beforeEffort));
    expect(effortLow).toEqual({ _tag: "EffortChanged", threadId, effort: "low" });

    // Mid-turn setEffort rejects with TurnInProgress
    yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 1" } });
    const busy = yield* Effect.flip(client.setEffort({ params: { threadId }, payload: { effort: "high" } }));
    expect(busy._tag).toBe("TurnInProgress");
    releaseTurn();
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

    // Stop and resume restores both switched model and effort via session/set_config_option
    const stopIdx = feed.events.length;
    yield* stopThread(threadId);
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped", stopIdx));
    const resumeIdx = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "go on" } });
    const ready2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "SessionReady", resumeIdx));
    expect(ready2).toMatchObject({ _tag: "SessionReady", model: "gemini-4-carbon", effort: "low" });

    expect(configCalls).toEqual([
      { call: 2, configId: "thought_level", value: "xhigh" },
      { call: 2, configId: "model", value: "gemini-4-carbon" },
      { call: 2, configId: "thought_level", value: "low" },
      { call: 3, configId: "model", value: "gemini-4-carbon" },
      { call: 3, configId: "thought_level", value: "low" },
    ]);
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(factory))));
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
    onSessionNew: (_, params) => {
      if (Predicate.isObject(params)) cwds.push(params.cwd);
    },
    onClose: (call) => closedCalls.push(call),
  });

  await Effect.gen(function* () {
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
  }).pipe(Effect.scoped, Effect.provide(makeTestLive(factory)), Effect.runPromise);
});

test("antigravity links the files and folders a message mentions that exist", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-agy-mentions-"));
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/design notes.md"), "x");
  const { factory, recordedSessions } = makeFakeAcpTransportFactory();
  const text = '@src/ と @"src/design notes.md" を見て。 @missing.ts me@src/';

  try {
    await Effect.gen(function* () {
      const server = yield* HttpServer.HttpServer;
      const base = HttpServer.formatAddress(server.address);
      const client = yield* HttpApiClient.make(Api);
      const { threadId } = yield* client.startThread({ payload: { provider: "antigravity", cwd: dir } });
      const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);
      yield* client.sendTurn({ params: { threadId }, payload: { text } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

      const prompts = recordedSessions.flatMap((session) => session.sent).filter((m) => m.method === "session/prompt");
      expect(prompts.map((m) => (m.params as { readonly prompt: unknown }).prompt)).toEqual([
        [
          { type: "text", text },
          { type: "resource_link", uri: `${pathToFileURL(join(dir, "src")).href}`, name: "src/" },
          {
            type: "resource_link",
            uri: pathToFileURL(join(dir, "src/design notes.md")).href,
            name: "src/design notes.md",
          },
        ],
      ]);
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(factory)), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([true, false])(
  "antigravity gets the files sent with a message (agent says it takes them: %p)",
  async (acceptsAttachments) => {
    const { factory, recordedSessions } = makeFakeAcpTransportFactory({ acceptsAttachments });
    await Effect.gen(function* () {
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

      const prompts = recordedSessions.flatMap((session) => session.sent).filter((m) => m.method === "session/prompt");
      const uri = ({ id, name }: typeof image) => expect.stringMatching(new RegExp(`^file:///.*/${id}/${name}$`));
      expect(prompts.map((m) => (m.params as { readonly prompt: unknown }).prompt)).toEqual([
        [
          acceptsAttachments
            ? { type: "image", mimeType: "image/png", data: "AQID", uri: uri(image) }
            : { type: "resource_link", uri: uri(image), name: "a.png", size: 3, mimeType: "image/png" },
          { type: "resource_link", uri: uri(notes), name: "notes", size: 1 },
        ],
      ]);

      const created = recordedSessions.flatMap((session) => session.sent).filter((m) => m.method === "session/new");
      expect(created.map((m) => m.params)).toEqual([
        {
          cwd: "/tmp",
          mcpServers: [],
          ...(acceptsAttachments ? { additionalDirectories: [expect.stringMatching(/\/hiramake-attachments-/)] } : {}),
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(factory)), Effect.runPromise);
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
    onPrompt: async ({ text, emitNotification, requestPermission }) => {
      permission = await requestPermission({ toolCallId: "t1", title: "rm" }, [
        { optionId: "yes", kind: "allow_once", name: "Allow" },
        { optionId: "no", kind: "reject_once", name: "Reject" },
      ]);
      for (const part of ["feat/", text]) {
        emitNotification("session/update", {
          sessionId: "acp-sess-1",
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: part } },
        });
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
  }).pipe(
    Effect.scoped,
    Effect.provide(
      AntigravityAdapter.layerWith(factory).pipe(
        Layer.provideMerge(EventStore.layer),
        Layer.provideMerge(tempAttachmentsLayer),
        Layer.provideMerge(Database.layer(":memory:")),
        Layer.provideMerge(BunServices.layer),
      ),
    ),
    Effect.runPromise,
  );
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
      if (Predicate.isObject(params)) changes.push([params.configId, params.value]);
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
  }).pipe(
    Effect.scoped,
    Effect.provide(
      AntigravityAdapter.layerWith(factory).pipe(
        Layer.provideMerge(EventStore.layer),
        Layer.provideMerge(tempAttachmentsLayer),
        Layer.provideMerge(Database.layer(":memory:")),
        Layer.provideMerge(BunServices.layer),
      ),
    ),
    Effect.runPromise,
  );
});

test("antigravity goes on in a new session that is told the conversation when its own is gone", async () => {
  const resumes: Array<number> = [];
  const { factory, recordedSessions } = makeFakeAcpTransportFactory({
    lostSessions: true,
    onSessionResume: (call) => resumes.push(call),
  });
  await Effect.gen(function* () {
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
    expect(prompt.prompt).toHaveLength(2);
    expect(prompt.prompt[0]?.text).toBe("second question");
    expect(prompt.prompt[1]?.text).toContain("User: first question");
    expect(prompt.prompt[1]?.text).not.toContain("second question");
    const ready = feed.events.filter((s) => s.event._tag === "SessionReady").at(-1)?.event;
    expect(ready).toMatchObject({ providerSessionId: "acp-sess-2" });
  }).pipe(Effect.scoped, Effect.provide(makeTestLive(factory)), Effect.runPromise);
});
