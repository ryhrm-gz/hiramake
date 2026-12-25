import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { BunHttpServer, BunServices } from "@effect/platform-bun";
import { Duration, Effect, Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { SqlClient } from "effect/sql";
import {
  Api,
  type AppEvent,
  defaultSettings,
  type EffortLevel,
  MAX_ATTACHMENT_BYTES,
  type PermissionMode,
} from "@hiramake/protocol";
import { AttachmentStore } from "../src/store/AttachmentStore";
import * as Database from "../src/store/Database";
import { EventStore } from "../src/store/EventStore";
import { Git } from "../src/git/Git";
import { GitActionService } from "../src/git/GitActionService";
import { GitService } from "../src/git/GitService";
import { PrimaryBranchSync } from "../src/git/PrimaryBranchSync";
import { EventStreams } from "../src/http/EventStreams";
import { HttpLive } from "../src/http/Http";
import { ProjectService } from "../src/projects/ProjectService";
import { ProviderService, ThreadIdleTimeout } from "../src/providers/ProviderService";
import { UsageService } from "../src/providers/UsageService";
import { AcpError } from "../src/providers/AcpClient";
import { AntigravityAdapter } from "../src/providers/AntigravityAdapter";
import { ClaudeAdapter } from "../src/providers/ClaudeAdapter";
import { type ClaudeCli, makeClaudeCli } from "../src/providers/ClaudeCli";
import { projectMarkerFile, WorktreeNameGenerator, WorktreeService } from "../src/projects/WorktreeService";
import { WorktreeSetupService } from "../src/projects/WorktreeSetupService";
import { TerminalService } from "../src/host/TerminalService";
import { tempAttachmentsLayer } from "./attachments";
import { hostLayer } from "./host";
import { openEvents } from "./events";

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
  readonly failOnTurn?: (callIndex: number, turnIndex: number) => Error | undefined;
  readonly extraMessages?: (turnIndex: number) => ReadonlyArray<unknown>;
}) => {
  let callIndex = 0;
  return (({ prompt, options }: any) => {
    const currentCall = ++callIndex;
    hooks?.onCall?.({
      cwd: options.cwd,
      model: options.model,
      ...(options.effort !== undefined ? { effort: options.effort } : {}),
      permissionMode: options.permissionMode,
      allowDangerouslySkipPermissions: options.allowDangerouslySkipPermissions,
      forwardSubagentText: options.forwardSubagentText,
      sessionId: options.sessionId,
      resume: options.resume,
      ...(hooks.onMessage !== undefined ? { additionalDirectories: options.additionalDirectories } : {}),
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
        const err = hooks?.failOnTurn?.(currentCall, turnIndex);
        if (err) throw err;
        if (hooks?.extraMessages) {
          for (const extra of hooks.extraMessages(turnIndex)) {
            yield extra;
          }
        }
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
          message: { content: [{ type: "tool_use", id: `tu-${turnIndex}`, name: "Bash", input: { command: "ls" } }] },
        };
        const decision = await options.canUseTool("Bash", { command: "ls" }, { signal: new AbortController().signal });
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

const unusedAntigravityLayer = AntigravityAdapter.layerWith(() =>
  Effect.fail(new AcpError({ message: "Antigravity transport not configured in Claude tests" })),
);

const makeTestLive = (
  queryFn: typeof query,
  dbPath = ":memory:",
  idleTimeout?: Duration.Input,
  options: {
    readonly worktreeRoot?: string;
    readonly worktreeNames?: typeof WorktreeNameGenerator.Service;
    readonly sessionExists?: (sessionId: string) => Promise<boolean>;
    readonly claudeCli?: ClaudeCli;
  } = {},
) =>
  HttpRouter.serve(HttpLive, { disableLogger: true, disableListenLog: true }).pipe(
    Layer.provide(
      Layer.mergeAll(
        ProjectService.layer,
        WorktreeService.layer({ defaultRoot: options.worktreeRoot ?? join(tmpdir(), "hiramake-test-worktrees") }),
        GitActionService.layer.pipe(Layer.provideMerge(GitService.layer)),
        PrimaryBranchSync.layer,
      ).pipe(
        Layer.provide(
          options.worktreeNames === undefined
            ? Layer.empty
            : Layer.succeed(WorktreeNameGenerator, options.worktreeNames),
        ),
        Layer.provideMerge(
          ProviderService.layer.pipe(
            Layer.provide(idleTimeout === undefined ? Layer.empty : Layer.succeed(ThreadIdleTimeout, idleTimeout)),
          ),
        ),
        Layer.provideMerge(UsageService.layer),
        Layer.provideMerge(TerminalService.layer),
        Layer.provideMerge(WorktreeSetupService.layer),
        Layer.provideMerge(ClaudeAdapter.layerWith(queryFn, options.sessionExists, options.claudeCli)),
        Layer.provideMerge(unusedAntigravityLayer),
        Layer.provideMerge(EventStore.layer),
        Layer.provideMerge(tempAttachmentsLayer),
        Layer.provideMerge(Database.layer(dbPath)),
        Layer.provideMerge(Git.layer),
        Layer.provideMerge(hostLayer),
        Layer.provideMerge(BunServices.layer),
      ),
    ),
    Layer.provide(EventStreams.layer),
    Layer.provideMerge(BunHttpServer.layerTest),
  );

test("thread round trip over HTTP and SSE", async () => {
  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    // unknown thread → typed 404 error
    const notFound = yield* Effect.flip(client.sendTurn({ params: { threadId: "nope" }, payload: { text: "hi" } }));
    expect(notFound._tag).toBe("ThreadNotFound");

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    yield* client.sendTurn({ params: { threadId }, payload: { text: "list files" } });

    // a second turn while one is running → 409
    const busy = yield* Effect.flip(client.sendTurn({ params: { threadId }, payload: { text: "again" } }));
    expect(busy._tag).toBe("TurnInProgress");

    const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
    if (approval._tag !== "ApprovalRequested") throw new Error("unreachable");
    expect(approval.toolName).toBe("Bash");
    expect(yield* client.countRunningThreads()).toEqual({ count: 1 });
    yield* client.respondToApproval({
      params: { threadId, requestId: approval.requestId },
      payload: { decision: "allow" },
    });

    const done = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
    expect(yield* client.countRunningThreads()).toEqual({ count: 0 });
    expect(done._tag === "TurnCompleted" && done.status).toBe("completed");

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
    // 1 is the folder added as a project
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

    yield* client.stopThread({ params: { threadId } });
    yield* Effect.promise(() => resumed.waitFor((e) => e._tag === "ThreadStopped"));
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(fakeQuery))));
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
    expect(refused.message).toContain("Claude Code が見つかりません");
    const { providers } = yield* client.listProviderModels();
    expect(providers.find((p) => p.provider === "claude")?.error).toContain("Claude Code が見つかりません");
    expect(paths).toEqual([]);

    // Once it is there no restart is needed, and it is the one that runs.
    writeFileSync(command, "#!/bin/sh\n", { mode: 0o755 });
    const { threadId } = yield* start;
    expect(paths).toEqual([command]);

    yield* client.stopThread({ params: { threadId } });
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
      program.pipe(
        Effect.scoped,
        Effect.provide(makeTestLive(queryFn, ":memory:", undefined, { claudeCli: makeClaudeCli(command) })),
      ),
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

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(fakeQuery))));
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
    if (approval._tag !== "ApprovalRequested") throw new Error("unreachable");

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

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(fakeQuery))));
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
    expect(interrupted._tag === "TurnCompleted" && interrupted.status).toBe("interrupted");
    expect(interruptCalls).toBe(1);

    const resolved = feed.events.find((s) => s.event._tag === "ApprovalResolved")?.event;
    expect(resolved?._tag === "ApprovalResolved" && resolved.decision).toBe("deny");

    const turn2Start = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "second turn" } });
    const approval2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested", turn2Start));
    if (approval2._tag !== "ApprovalRequested") throw new Error("unreachable");
    yield* client.respondToApproval({
      params: { threadId, requestId: approval2.requestId },
      payload: { decision: "allow" },
    });
    const completed2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turn2Start));
    expect(completed2._tag === "TurnCompleted" && completed2.status).toBe("completed");
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery))));
});

test("resumeThread validates errors, starts fresh if uninitialized, and resumes existing session", async () => {
  const calls: Array<QuerySpyCall> = [];
  const spyQuery = makeFakeQuery({ onCall: (call) => calls.push(call) });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const notFound = yield* Effect.flip(client.resumeThread({ params: { threadId: "missing" } }));
    expect(notFound._tag).toBe("ThreadNotFound");

    const { threadId } = yield* client.startThread({
      payload: { provider: "claude", cwd: "/tmp/proj", model: "claude-sonnet-4-5" },
    });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    const active = yield* Effect.flip(client.resumeThread({ params: { threadId } }));
    expect(active._tag).toBe("ThreadAlreadyActive");

    // Stopped before any turn (no SessionReady yet) -> resume starts with sessionId, not resume
    yield* client.stopThread({ params: { threadId } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped"));

    const afterUninitStop = feed.events.length;
    yield* client.resumeThread({ params: { threadId } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", afterUninitStop));
    expect(calls[1]).toEqual({
      cwd: "/tmp/proj",
      model: "claude-sonnet-4-5",
      permissionMode: undefined,
      allowDangerouslySkipPermissions: true,
      forwardSubagentText: true,
      sessionId: threadId,
      resume: undefined,
    });

    // Run turn 1 so SessionReady stores providerSessionId, then stop and resume
    const turn1Start = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 1" } });
    const approval1 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested", turn1Start));
    if (approval1._tag !== "ApprovalRequested") throw new Error("unreachable");
    yield* client.respondToApproval({
      params: { threadId, requestId: approval1.requestId },
      payload: { decision: "allow" },
    });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turn1Start));

    const stop2Start = feed.events.length;
    yield* client.stopThread({ params: { threadId } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped", stop2Start));

    const resume2Start = feed.events.length;
    yield* client.resumeThread({ params: { threadId } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", resume2Start));
    expect(calls[2]).toEqual({
      cwd: "/tmp/proj",
      model: "claude-sonnet-4-5",
      permissionMode: "default",
      allowDangerouslySkipPermissions: true,
      forwardSubagentText: true,
      sessionId: undefined,
      resume: threadId,
    });

    const turn2Start = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 2" } });
    const approval2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested", turn2Start));
    if (approval2._tag !== "ApprovalRequested") throw new Error("unreachable");
    yield* client.respondToApproval({
      params: { threadId, requestId: approval2.requestId },
      payload: { decision: "allow" },
    });
    const completed2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turn2Start));
    expect(completed2._tag === "TurnCompleted" && completed2.status).toBe("completed");
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery))));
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
      const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested", from));
      if (approval._tag !== "ApprovalRequested") throw new Error("unreachable");
      yield* client.respondToApproval({
        params: { threadId, requestId: approval.requestId },
        payload: { decision: "allow" },
      });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", from));
      return feed.events.slice(from).map((s) => s.event);
    });

    yield* runTurn("first question");
    yield* client.stopThread({ params: { threadId } });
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

    const [history, text] = messages[1] as ReadonlyArray<{ readonly text: string }>;
    expect(history?.text).toContain(
      'User: first question\n\nAssistant: Let me check.\n\n(used Bash: {"command":"ls"})',
    );
    expect(history?.text).not.toContain("second question");
    expect(text).toEqual({ type: "text", text: "second question" } as never);

    // The new session is the one resumed from then on, and needs no telling
    existing.add(newSessionId!);
    yield* client.stopThread({ params: { threadId } });
    const resumed = yield* runTurn("third question");
    expect(calls[2]?.resume).toBe(newSessionId);
    expect(messages[2]).toBe("third question");
    expect(resumed.some((e) => e._tag === "SessionRebuilt")).toBe(false);
  });

  await Effect.runPromise(
    program.pipe(
      Effect.scoped,
      Effect.provide(makeTestLive(queryFn, ":memory:", undefined, { sessionExists: async (id) => existing.has(id) })),
    ),
  );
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
      yield* store.append({ _tag: "ProjectAdded", projectId: "p1", cwd: "/tmp/recover" });
      yield* store.append({
        _tag: "ThreadStarted",
        threadId: crashedThreadId,
        projectId: "p1",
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

      const stopped = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped"));
      expect(stopped._tag).toBe("ThreadStopped");

      const recoveredTurn = feed.events.find((s) => s.event._tag === "TurnCompleted")?.event;
      expect(recoveredTurn).toEqual({
        _tag: "TurnCompleted",
        threadId: crashedThreadId,
        turnId: "turn-crash",
        status: "interrupted",
        error: "サーバーが再起動されました",
      });

      const resumeStart = feed.events.length;
      yield* client.resumeThread({ params: { threadId: crashedThreadId } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", resumeStart));
      expect(calls[0]).toEqual({
        cwd: "/tmp/recover",
        model: "claude-opus-4-5",
        permissionMode: undefined,
        allowDangerouslySkipPermissions: true,
        forwardSubagentText: true,
        sessionId: undefined,
        resume: "ps-crash",
      });

      const turnStart = feed.events.length;
      yield* client.sendTurn({ params: { threadId: crashedThreadId }, payload: { text: "after restart" } });
      const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested", turnStart));
      if (approval._tag !== "ApprovalRequested") throw new Error("unreachable");
      yield* client.respondToApproval({
        params: { threadId: crashedThreadId, requestId: approval.requestId },
        payload: { decision: "allow" },
      });
      const done = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", turnStart));
      expect(done._tag === "TurnCompleted" && done.status).toBe("completed");
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery, dbPath)), Effect.runPromise);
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

    const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested", resumeStart));
    if (approval._tag !== "ApprovalRequested") throw new Error("unreachable");
    yield* client.respondToApproval({
      params: { threadId, requestId: approval.requestId },
      payload: { decision: "allow" },
    });
    const completed = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", resumeStart));
    expect(completed._tag === "TurnCompleted" && completed.status).toBe("completed");
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery))));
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
    if (approval1._tag !== "ApprovalRequested") throw new Error("unreachable");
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

    // A stopped thread still takes a permission mode (applied on resume) and ignores interrupts.
    yield* client.setPermissionMode({ params: { threadId }, payload: { permissionMode: "acceptEdits" } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "PermissionModeChanged", stopped));
    yield* client.interrupt({ params: { threadId } });
    expect(calls).toHaveLength(1);

    const resumeStart = feed.events.length;
    yield* client.sendTurn({ params: { threadId }, payload: { text: "turn 2" } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnStarted", resumeStart));
    expect(feed.events.slice(resumeStart, resumeStart + 2).map((s) => s.event._tag)).toEqual([
      "ThreadResumed",
      "TurnStarted",
    ]);
    expect(calls[1]).toMatchObject({ cwd: "/tmp/idle", permissionMode: "acceptEdits", resume: threadId });

    const approval2 = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested", resumeStart));
    if (approval2._tag !== "ApprovalRequested") throw new Error("unreachable");
    yield* client.respondToApproval({
      params: { threadId, requestId: approval2.requestId },
      payload: { decision: "allow" },
    });
    const completed = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted", resumeStart));
    expect(completed._tag === "TurnCompleted" && completed.status).toBe("completed");

    const missing = yield* Effect.flip(client.sendTurn({ params: { threadId: "missing" }, payload: { text: "hi" } }));
    expect(missing._tag).toBe("ThreadNotFound");
  });

  await Effect.runPromise(
    program.pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery, ":memory:", "300 millis"))),
  );
});

test("permissionMode can be set at start, updated mid-session, and preserved across resume", async () => {
  const calls: Array<QuerySpyCall> = [];
  const modeUpdates: Array<PermissionMode> = [];
  const spyQuery = makeFakeQuery({
    onCall: (call) => calls.push(call),
    onSetPermissionMode: (mode) => modeUpdates.push(mode),
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({
      payload: { provider: "claude", cwd: "/tmp/perm", permissionMode: "auto" },
    });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    expect(calls[0]?.permissionMode).toBe("auto");
    expect(calls[0]?.allowDangerouslySkipPermissions).toBe(true);

    yield* client.setPermissionMode({
      params: { threadId },
      payload: { permissionMode: "bypassPermissions" },
    });
    const changed = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "PermissionModeChanged"));
    expect(changed).toEqual({
      _tag: "PermissionModeChanged",
      threadId,
      permissionMode: "bypassPermissions",
    });
    expect(modeUpdates).toEqual(["bypassPermissions"]);

    const stopStart = feed.events.length;
    yield* client.stopThread({ params: { threadId } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped", stopStart));

    const resumeStart = feed.events.length;
    yield* client.resumeThread({ params: { threadId } });
    yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", resumeStart));
    expect(calls[1]?.permissionMode).toBe("bypassPermissions");
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery))));
});

test("forwards thinking deltas/blocks and subagent messages with parentToolUseId", async () => {
  const spyQuery = makeFakeQuery({
    extraMessages: () => [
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
    const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
    if (approval._tag !== "ApprovalRequested") throw new Error("unreachable");
    yield* client.respondToApproval({
      params: { threadId, requestId: approval.requestId },
      payload: { decision: "allow" },
    });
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

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery))));
});

test("a long tool output reaches clients as a preview, and whole when asked for", async () => {
  const output = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join("\n");
  const queryFn = makeFakeQuery({
    extraMessages: () => [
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
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(queryFn))));
});

const git = (cwd: string, ...args: ReadonlyArray<string>) => {
  const result = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
  return result.stdout.toString().trim();
};

/** A git repository with one commit on `main`, so worktrees can branch from it. */
const makeRepo = (path: string) => {
  mkdirSync(path, { recursive: true });
  git(path, "init", "-q", "-b", "main");
  git(path, "config", "user.email", "test@example.com");
  git(path, "config", "user.name", "test");
  git(path, "config", "commit.gpgsign", "false");
  git(path, "commit", "-q", "--allow-empty", "-m", "init");
  return path;
};

test("a folder whose name ends in a space or a backslash can be a project", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-names-test-"));
  try {
    const cwds = ["repo ", "repo\\"].map((name) => makeRepo(join(dir, name)));
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      for (const cwd of cwds) expect((yield* client.addProject({ payload: { cwd } })).cwd).toBe(cwd);
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(fakeQuery)), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("projects endpoints manage normalized folders, the events of them, none for a thread, and SQLite persistence", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-project-test-"));
  const dbPath = join(dir, "state.sqlite");
  const projA = makeRepo(join(dir, "proj-a"));
  const projB = join(dir, "proj-b");
  const projC = makeRepo(join(dir, "proj-c"));
  const plain = join(dir, "plain");
  mkdirSync(plain);

  try {
    // Phase 1: add, idempotently re-add, validate errors, filter events, and remove
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
      const globalFeed = yield* openEvents(`${base}/events`);

      const invalidAdd = yield* Effect.flip(client.addProject({ payload: { cwd: "   " } }));
      expect(invalidAdd._tag).toBe("InvalidProjectPath");

      // A folder without .git can't be a project
      const notGit = yield* Effect.flip(client.addProject({ payload: { cwd: plain } }));
      expect(notGit._tag).toBe("NotAGitRepository");
      const missing = yield* Effect.flip(client.addProject({ payload: { cwd: join(dir, "missing") } }));
      expect(missing._tag).toBe("NotAGitRepository");

      const added1 = yield* client.addProject({ payload: { cwd: `${projA}/` } });
      expect(added1).toEqual({ cwd: projA, seq: 1 });
      const addedEv = yield* Effect.promise(() => globalFeed.waitFor((e) => e._tag === "ProjectAdded"));
      // The checked-out branch travels with the event
      expect(addedEv).toEqual({ _tag: "ProjectAdded", projectId: expect.any(String), cwd: projA, branch: "main" });

      // Idempotent add returns existing seq and does not append a duplicate event
      const addedDup = yield* client.addProject({ payload: { cwd: projA } });
      expect(addedDup).toEqual({ cwd: projA, seq: 1 });

      // A thread's events excludes ProjectAdded/ProjectRemoved
      const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: `${projB}/` } });
      const threadFeed = yield* openEvents(`${base}/events?threadId=${threadId}`);
      yield* Effect.promise(() => threadFeed.waitFor((e) => e._tag === "ThreadStarted"));

      const addedC = yield* client.addProject({ payload: { cwd: projC } });
      expect(addedC.cwd).toBe(projC);
      yield* Effect.promise(() => globalFeed.waitFor((e) => e._tag === "ProjectAdded" && e.cwd === projC));

      // The folder a thread was started in (proj-b) was added as a project too, and can be removed
      const isProjB = (e: AppEvent) => e._tag === "ProjectAdded" && e.cwd === projB;
      const addedB = yield* Effect.promise(() => globalFeed.waitFor(isProjB));
      if (addedB._tag !== "ProjectAdded") throw new Error("unreachable");
      const { projectId } = addedB;
      const isRemoved = (e: AppEvent) => e._tag === "ProjectRemoved" && e.projectId === projectId;
      yield* client.removeProject({ query: { cwd: projB } });
      yield* Effect.promise(() => globalFeed.waitFor(isRemoved));

      // Missing / invalid remove errors
      const missingRemove = yield* Effect.flip(client.removeProject({ query: { cwd: projB } }));
      expect(missingRemove._tag).toBe("ProjectNotFound");
      const invalidRemove = yield* Effect.flip(client.removeProject({ query: { cwd: "  " } }));
      expect(invalidRemove._tag).toBe("InvalidProjectPath");

      // A thread's events saw only ThreadStarted, never ProjectAdded/ProjectRemoved
      expect(threadFeed.events.map((s) => s.event._tag)).toEqual(["ThreadStarted"]);
      expect(globalFeed.events.filter((s) => s.event._tag === "ProjectAdded")).toHaveLength(3);

      // It is the same project when a thread is started there again
      const since = globalFeed.events.length;
      yield* client.startThread({ payload: { provider: "claude", cwd: projB } });
      expect(yield* Effect.promise(() => globalFeed.waitFor(isProjB, since))).toMatchObject({ projectId });
      expect(yield* Effect.promise(() => globalFeed.waitFor((e) => e._tag === "ThreadStarted", since))).toMatchObject({
        projectId,
      });
      yield* client.removeProject({ query: { cwd: projB } });
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(fakeQuery, dbPath)), Effect.runPromise);

    // Phase 2: restart against same SQLite file and verify persisted projects
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);

      // proj-a survived restart with its original seq=1
      const persisted = yield* client.addProject({ payload: { cwd: projA } });
      expect(persisted).toEqual({ cwd: projA, seq: 1 });

      // proj-b was removed before restart so removing it again fails with 404
      const removedBeforeRestart = yield* Effect.flip(client.removeProject({ query: { cwd: projB } }));
      expect(removedBeforeRestart._tag).toBe("ProjectNotFound");

      // proj-c survived restart and can now be removed
      yield* client.removeProject({ query: { cwd: projC } });
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(fakeQuery, dbPath)), Effect.runPromise);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("createWorktree lays out <root>/<project>/<worktree>, separates same-named projects, and follows the worktree root setting", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-worktree-test-"));
  const root = join(dir, "worktrees");
  const repoA = makeRepo(join(dir, "work", "app"));
  const repoB = makeRepo(join(dir, "personal", "app"));
  // "taken" already exists as a branch in repoA, so the generator's first name is skipped
  git(repoA, "branch", "taken");
  const names = ["taken", "wt-1", "wt-2", "wt-3", "wt-4"];
  const worktreeNames = { generate: Effect.sync(() => names.shift() ?? "exhausted") };

  try {
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
      const feed = yield* openEvents(`${base}/events`);

      const notAdded = yield* Effect.flip(client.createWorktree({ payload: { projectCwd: repoA } }));
      expect(notAdded._tag).toBe("ProjectNotFound");

      yield* client.addProject({ payload: { cwd: repoA } });
      yield* client.addProject({ payload: { cwd: repoB } });

      const wt1 = yield* client.createWorktree({ payload: { projectCwd: repoA } });
      expect(wt1.branch).toBe("wt-1");
      expect(wt1.path).toBe(join(root, "app", "wt-1"));
      expect(existsSync(join(wt1.path, ".git"))).toBe(true);
      expect(git(wt1.path, "symbolic-ref", "--short", "HEAD")).toBe("wt-1");
      expect(readFileSync(join(root, "app", projectMarkerFile), "utf8").trim()).toBe(repoA);

      // A second project with the same folder name gets its own folder
      const wt2 = yield* client.createWorktree({ payload: { projectCwd: repoB } });
      expect(wt2.path).toBe(join(root, "app-2", "wt-2"));
      expect(readFileSync(join(root, "app-2", projectMarkerFile), "utf8").trim()).toBe(repoB);

      // The first project keeps using its folder
      const wt3 = yield* client.createWorktree({ payload: { projectCwd: repoA } });
      expect(wt3.path).toBe(join(root, "app", "wt-3"));

      const created = yield* Effect.promise(() =>
        feed.waitFor((e) => e._tag === "WorktreeCreated" && e.branch === "wt-3"),
      );
      expect(created).toEqual({
        _tag: "WorktreeCreated",
        worktreeId: expect.any(String),
        projectId: expect.any(String),
        path: wt3.path,
        branch: "wt-3",
      });

      // A thread in a worktree belongs to the worktree's project, not to a project of its own
      yield* client.startThread({ payload: { provider: "claude", cwd: wt1.path } });
      const notProject = yield* Effect.flip(client.removeProject({ query: { cwd: wt1.path } }));
      expect(notProject._tag).toBe("ProjectNotFound");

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
      const settingsEv = yield* Effect.promise(() =>
        feed.waitFor((e) => e._tag === "SettingsUpdated" && e.worktreeRoot === otherRoot),
      );
      expect(settingsEv._tag).toBe("SettingsUpdated");

      const wt4 = yield* client.createWorktree({ payload: { projectCwd: repoA } });
      expect(wt4).toMatchObject({ branch: "wt-4", path: join(otherRoot, "app", "wt-4") });

      expect(yield* client.getSettings()).toEqual({ settings: updated.settings });
      const { projects } = yield* client.listProjects();
      expect(projects.map(({ cwd }) => cwd)).toEqual([repoA, repoB]);

      // An empty value goes back to the default root
      const reset = yield* client.updateSettings({ payload: { worktreeRoot: "  " } });
      expect(reset.settings.worktreeRoot).toBeNull();

      const worktreeList = git(repoA, "worktree", "list", "--porcelain");
      expect(worktreeList).toContain(wt1.path);
      expect(worktreeList).toContain(wt4.path);
    }).pipe(
      Effect.scoped,
      Effect.provide(makeTestLive(fakeQuery, ":memory:", undefined, { worktreeRoot: root, worktreeNames })),
      Effect.runPromise,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("removeWorktree deletes its threads and branch by default, keeps them when the settings are off, and tolerates a folder removed by hand", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-worktree-remove-test-"));
  const root = join(dir, "worktrees");
  const repo = makeRepo(join(dir, "app"));
  const names = ["wt-a", "wt-b", "wt-c"];
  const worktreeNames = { generate: Effect.sync(() => names.shift() ?? "exhausted") };

  try {
    await Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
      const feed = yield* openEvents(`${base}/events`);

      yield* client.addProject({ payload: { cwd: repo } });
      const wtA = yield* client.createWorktree({ payload: { projectCwd: repo } });
      const wtB = yield* client.createWorktree({ payload: { projectCwd: repo } });
      const wtC = yield* client.createWorktree({ payload: { projectCwd: repo } });

      // A running session in wt-a, uncommitted work in it, and a thread in the project folder
      const { threadId: threadA } = yield* client.startThread({ payload: { provider: "claude", cwd: wtA.path } });
      const { threadId: threadRoot } = yield* client.startThread({ payload: { provider: "claude", cwd: repo } });
      writeFileSync(join(wtA.path, "dirty.txt"), "uncommitted");

      // The project folder itself is not a removable worktree
      const rootRemove = yield* Effect.flip(client.removeWorktree({ query: { path: repo } }));
      expect(rootRemove._tag).toBe("WorktreeNotFound");

      // A commit only on wt-a: the branch is force-deleted anyway
      git(wtA.path, "commit", "-q", "--allow-empty", "-m", "wip");
      const removedA = yield* client.removeWorktree({ query: { path: `${wtA.path}/` } });
      expect(removedA).toEqual({ deletedThreadIds: [threadA], branchDeleted: true, seq: expect.any(Number) });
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
        deleteThreadsWithWorktree: false,
        deleteBranchWithWorktree: false,
      });
      const { threadId: threadB } = yield* client.startThread({ payload: { provider: "claude", cwd: wtB.path } });
      const removedB = yield* client.removeWorktree({ query: { path: wtB.path } });
      expect(removedB).toEqual({ deletedThreadIds: [], branchDeleted: false, seq: expect.any(Number) });
      expect(existsSync(wtB.path)).toBe(false);
      expect(git(repo, "branch", "--list", "wt-b")).toContain("wt-b");
      const archived = yield* Effect.flip(client.sendTurn({ params: { threadId: threadB }, payload: { text: "hi" } }));
      expect(archived._tag).toBe("ThreadArchived");
      const archivedResume = yield* Effect.flip(client.resumeThread({ params: { threadId: threadB } }));
      expect(archivedResume._tag).toBe("ThreadArchived");

      // A folder deleted outside the app is still removed cleanly. Its branch, now checked out
      // in the project folder, can't be deleted: that is reported, and the worktree is gone anyway.
      yield* client.updateSettings({ payload: { deleteBranchWithWorktree: true } });
      rmSync(wtC.path, { recursive: true, force: true });
      git(repo, "worktree", "prune");
      git(repo, "switch", "-q", "wt-c");
      const removedC = yield* client.removeWorktree({ query: { path: wtC.path } });
      expect(removedC.branchDeleted).toBe(false);
      expect(removedC.branchError).toContain("wt-c");
      expect(git(repo, "worktree", "list", "--porcelain")).not.toContain(wtC.path);
      git(repo, "switch", "-q", "main");

      // Threads elsewhere are untouched
      yield* client.sendTurn({ params: { threadId: threadRoot }, payload: { text: "still here" } });
    }).pipe(
      Effect.scoped,
      Effect.provide(makeTestLive(fakeQuery, ":memory:", undefined, { worktreeRoot: root, worktreeNames })),
      Effect.runPromise,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("startThread with initialMessage atomically emits ThreadStarted + TurnStarted and runs the first turn", async () => {
  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({
      payload: {
        provider: "claude",
        cwd: "/tmp/init-msg/",
        initialMessage: { text: "hello first turn" },
      },
    });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
    if (approval._tag !== "ApprovalRequested") throw new Error("unreachable");
    yield* client.respondToApproval({
      params: { threadId, requestId: approval.requestId },
      payload: { decision: "allow" },
    });

    const done = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));
    expect(done._tag === "TurnCompleted" && done.status).toBe("completed");

    const started = feed.events.find((s) => s.event._tag === "ThreadStarted")?.event;
    expect(started).toEqual({
      _tag: "ThreadStarted",
      threadId,
      projectId: expect.any(String),
      provider: "claude",
      cwd: "/tmp/init-msg",
    });
    const turnStarted = feed.events.find((s) => s.event._tag === "TurnStarted")?.event;
    expect(turnStarted).toMatchObject({
      _tag: "TurnStarted",
      threadId,
      text: "hello first turn",
    });
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(fakeQuery))));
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

  const queryWithSuggestions = (({ prompt, options }: any) => {
    const gen = (async function* () {
      let first = true;
      for await (const _msg of prompt as AsyncIterable<SDKUserMessage>) {
        if (first) {
          first = false;
          yield {
            type: "system",
            subtype: "init",
            model: "fake-model",
            permissionMode: "default",
            session_id: options.sessionId,
          };
        }
        yield {
          type: "assistant",
          parent_tool_use_id: null,
          message: { content: [{ type: "tool_use", id: "tu-git", name: "Bash", input: { command: "git status" } }] },
        };
        const decision = await options.canUseTool(
          "Bash",
          { command: "git status" },
          { signal: new AbortController().signal, suggestions },
        );
        permissionResults.push(decision);
        yield {
          type: "user",
          parent_tool_use_id: null,
          message: {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: "tu-git", content: "clean", is_error: false }],
          },
        };
        yield { type: "result", subtype: "success", is_error: false, total_cost_usd: 0.005, duration_ms: 100 };
      }
    })();
    return Object.assign(gen, {
      interrupt: async () => {},
      setPermissionMode: async () => {},
      close: () => void gen.return(undefined),
    });
  }) as unknown as typeof query;

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    yield* client.sendTurn({ params: { threadId }, payload: { text: "check git" } });
    const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
    if (approval._tag !== "ApprovalRequested") throw new Error("unreachable");
    expect(approval.options).toEqual([
      { id: "allow_once", label: "今回のみ許可", kind: "allow_once" },
      {
        id: "allow_always",
        label: "このセッションで許可",
        kind: "allow_always",
        description: "Bash(git:*)",
      },
      { id: "deny", label: "拒否", kind: "reject_once" },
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

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(queryWithSuggestions))));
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

  const queryWithQuestion = (({ prompt, options }: any) => {
    const gen = (async function* () {
      let first = true;
      for await (const _msg of prompt as AsyncIterable<SDKUserMessage>) {
        if (first) {
          first = false;
          yield {
            type: "system",
            subtype: "init",
            model: "fake-model",
            permissionMode: "default",
            session_id: options.sessionId,
          };
        }
        yield {
          type: "assistant",
          parent_tool_use_id: null,
          message: { content: [{ type: "tool_use", id: "tu-q", name: "AskUserQuestion", input: questionInput }] },
        };
        const decision = await options.canUseTool("AskUserQuestion", questionInput, {
          signal: new AbortController().signal,
        });
        permissionResults.push(decision);
        yield {
          type: "user",
          parent_tool_use_id: null,
          message: {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: "tu-q", content: "Answered", is_error: false }],
          },
        };
        yield { type: "result", subtype: "success", is_error: false, total_cost_usd: 0.005, duration_ms: 100 };
      }
    })();
    return Object.assign(gen, {
      interrupt: async () => {},
      setPermissionMode: async () => {},
      close: () => void gen.return(undefined),
    });
  }) as unknown as typeof query;

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    const { threadId } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp" } });
    const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

    yield* client.sendTurn({ params: { threadId }, payload: { text: "ask me" } });
    const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
    if (approval._tag !== "ApprovalRequested") throw new Error("unreachable");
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

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(queryWithQuestion))));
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
  }).pipe(Effect.scoped, Effect.provide(makeTestLive(queryFn)), Effect.runPromise);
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
    expect(claude1).toEqual({
      provider: "claude",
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
    expect(agy1?.error).toContain("Antigravity transport not configured");

    // Cached Claude result is reused; failed Antigravity retries.
    const second = yield* client.listProviderModels({});
    expect(fetchCount).toBe(1);
    expect(second.providers.find((p) => p.provider === "claude")?.models[0]?.description).toBe("Fetch #1");

    // Explicit refresh re-fetches Claude too.
    const refreshed = yield* client.refreshProviderModels({});
    expect(fetchCount).toBe(2);
    expect(refreshed.providers.find((p) => p.provider === "claude")?.models[0]?.description).toBe("Fetch #2");
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery))));
});

test("setModel updates active thread, rejects running turn and archived thread, and persists across stopped resume", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-model-test-"));
  const root = join(dir, "worktrees");
  const repo = makeRepo(join(dir, "app"));
  const worktreeNames = { generate: Effect.succeed("wt-model") };
  const calls: Array<QuerySpyCall> = [];
  const modelCalls: Array<string | undefined> = [];
  const spyQuery = makeFakeQuery({
    onCall: (call) => calls.push(call),
    onSetModel: (model) => modelCalls.push(model),
  });

  try {
    const program = Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

      const missing = yield* Effect.flip(
        client.setModel({ params: { threadId: "missing" }, payload: { model: "sonnet" } }),
      );
      expect(missing._tag).toBe("ThreadNotFound");

      const { threadId } = yield* client.startThread({
        payload: { provider: "claude", cwd: repo, model: "opus" },
      });
      const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

      yield* client.setModel({ params: { threadId }, payload: { model: "sonnet" } });
      const changed = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ModelChanged"));
      expect(changed).toEqual({ _tag: "ModelChanged", threadId, model: "sonnet" });
      expect(modelCalls).toEqual(["sonnet"]);

      // Mid-turn setModel fails with TurnInProgress
      yield* client.sendTurn({ params: { threadId }, payload: { text: "running turn" } });
      const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
      if (approval._tag !== "ApprovalRequested") throw new Error("unreachable");
      const busy = yield* Effect.flip(client.setModel({ params: { threadId }, payload: { model: "haiku" } }));
      expect(busy._tag).toBe("TurnInProgress");
      yield* client.respondToApproval({
        params: { threadId, requestId: approval.requestId },
        payload: { decision: "allow" },
      });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

      // Stopped thread records ModelChanged and resumes with it
      const stopIdx = feed.events.length;
      yield* client.stopThread({ params: { threadId } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped", stopIdx));

      yield* client.setModel({ params: { threadId }, payload: { model: "haiku" } });
      const stoppedChanged = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ModelChanged", stopIdx));
      expect(stoppedChanged).toEqual({ _tag: "ModelChanged", threadId, model: "haiku" });

      const resumeIdx = feed.events.length;
      yield* client.resumeThread({ params: { threadId } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", resumeIdx));
      expect(calls[1]?.model).toBe("haiku");

      // Archived thread rejects setModel
      yield* client.addProject({ payload: { cwd: repo } });
      const wt = yield* client.createWorktree({ payload: { projectCwd: repo } });
      yield* client.updateSettings({ payload: { deleteThreadsWithWorktree: false } });
      const { threadId: wtThread } = yield* client.startThread({ payload: { provider: "claude", cwd: wt.path } });
      yield* client.removeWorktree({ query: { path: wt.path } });
      const archived = yield* Effect.flip(
        client.setModel({ params: { threadId: wtThread }, payload: { model: "sonnet" } }),
      );
      expect(archived._tag).toBe("ThreadArchived");
    });

    await Effect.runPromise(
      program.pipe(
        Effect.scoped,
        Effect.provide(makeTestLive(spyQuery, ":memory:", undefined, { worktreeRoot: root, worktreeNames })),
      ),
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
    yield* client.setPermissionMode({ params, payload: { permissionMode: "plan" } });
    yield* client.setModel({ params, payload: { model: "sonnet" } });
    yield* client.setEffort({ params, payload: { effort: "high" } });

    const { events } = yield* client.getThreadEvents({ params, query: { after: 0 } });
    expect(events.map(({ event }) => event).filter((event) => event._tag !== "ThreadStarted")).toEqual([
      { _tag: "ProviderError", threadId, message: "権限モードの変更に失敗しました: mode not allowed" },
      { _tag: "ProviderError", threadId, message: "Model の変更に失敗しました: no such model" },
      { _tag: "ProviderError", threadId, message: "Effort の変更に失敗しました: no such effort" },
    ]);
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(refusingQuery))));
});

test("per-agent settings validate modes, trim visibleModels, apply to new/active/stopped threads, and respect newer thread overrides", async () => {
  const calls: Array<QuerySpyCall> = [];
  const modeUpdates: Array<PermissionMode> = [];
  const spyQuery = makeFakeQuery({
    onCall: (call) => calls.push(call),
    onSetPermissionMode: (mode) => modeUpdates.push(mode),
  });

  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

    // Antigravity does not support dontAsk
    const invalid = yield* Effect.flip(
      client.updateSettings({
        payload: { agents: { antigravity: { permissionMode: "dontAsk" } } },
      }),
    );
    expect(invalid._tag).toBe("InvalidSettings");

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

    // New thread without explicit permissionMode inherits agent setting
    const { threadId: t1 } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp/a" } });
    const { threadId: t2 } = yield* client.startThread({ payload: { provider: "claude", cwd: "/tmp/b" } });
    expect(calls[0]?.permissionMode).toBe("acceptEdits");
    expect(calls[1]?.permissionMode).toBe("acceptEdits");

    const feed1 = yield* openEvents(`${base}/events?threadId=${t1}`);
    const feed2 = yield* openEvents(`${base}/events?threadId=${t2}`);

    // Stop t2 before updating agent settings; keep t1 active
    yield* client.stopThread({ params: { threadId: t2 } });
    yield* Effect.promise(() => feed2.waitFor((e) => e._tag === "ThreadStopped"));

    // Explicit per-thread mode on t2 before the next settings update
    yield* client.setPermissionMode({ params: { threadId: t2 }, payload: { permissionMode: "plan" } });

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
    yield* client.resumeThread({ params: { threadId: t2 } });
    yield* Effect.promise(() => feed2.waitFor((e) => e._tag === "ThreadResumed", resumeIdx2));
    expect(calls[2]?.permissionMode).toBe("auto");

    // Newer per-thread override on t2 is preserved across resume when no newer agent setting happened
    yield* client.setPermissionMode({ params: { threadId: t2 }, payload: { permissionMode: "dontAsk" } });
    const stopIdx2 = feed2.events.length;
    yield* client.stopThread({ params: { threadId: t2 } });
    yield* Effect.promise(() => feed2.waitFor((e) => e._tag === "ThreadStopped", stopIdx2));
    const resumeIdx2b = feed2.events.length;
    yield* client.resumeThread({ params: { threadId: t2 } });
    yield* Effect.promise(() => feed2.waitFor((e) => e._tag === "ThreadResumed", resumeIdx2b));
    expect(calls[3]?.permissionMode).toBe("dontAsk");
  });

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery))));
});

test("setEffort updates active thread, rejects running turn and archived thread, and persists across stopped resume", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiramake-effort-test-"));
  const root = join(dir, "worktrees");
  const repo = makeRepo(join(dir, "app"));
  const worktreeNames = { generate: Effect.succeed("wt-effort") };
  const calls: Array<QuerySpyCall> = [];
  const flagUpdates: Array<Record<string, unknown>> = [];
  const spyQuery = makeFakeQuery({
    onCall: (call) => calls.push(call),
    onApplyFlagSettings: (settings) => flagUpdates.push(settings),
  });

  try {
    const program = Effect.gen(function* () {
      const client = yield* HttpApiClient.make(Api);
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);

      const missing = yield* Effect.flip(
        client.setEffort({ params: { threadId: "missing" }, payload: { effort: "high" } }),
      );
      expect(missing._tag).toBe("ThreadNotFound");

      const { threadId } = yield* client.startThread({
        payload: { provider: "claude", cwd: repo, model: "opus", effort: "medium" },
      });
      expect(calls[0]?.effort).toBe("medium");
      const feed = yield* openEvents(`${base}/events?threadId=${threadId}`);

      yield* client.setEffort({ params: { threadId }, payload: { effort: "xhigh" } });
      const changed = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "EffortChanged"));
      expect(changed).toEqual({ _tag: "EffortChanged", threadId, effort: "xhigh" });
      expect(flagUpdates).toEqual([{ effortLevel: "xhigh" }]);

      // Mid-turn setEffort fails with TurnInProgress
      yield* client.sendTurn({ params: { threadId }, payload: { text: "running turn" } });
      const approval = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ApprovalRequested"));
      if (approval._tag !== "ApprovalRequested") throw new Error("unreachable");
      const busy = yield* Effect.flip(client.setEffort({ params: { threadId }, payload: { effort: "low" } }));
      expect(busy._tag).toBe("TurnInProgress");
      yield* client.respondToApproval({
        params: { threadId, requestId: approval.requestId },
        payload: { decision: "allow" },
      });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "TurnCompleted"));

      // Stopped thread records EffortChanged and resumes with it
      const stopIdx = feed.events.length;
      yield* client.stopThread({ params: { threadId } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadStopped", stopIdx));

      yield* client.setEffort({ params: { threadId }, payload: { effort: "max" } });
      const stoppedChanged = yield* Effect.promise(() => feed.waitFor((e) => e._tag === "EffortChanged", stopIdx));
      expect(stoppedChanged).toEqual({ _tag: "EffortChanged", threadId, effort: "max" });

      const resumeIdx = feed.events.length;
      yield* client.resumeThread({ params: { threadId } });
      yield* Effect.promise(() => feed.waitFor((e) => e._tag === "ThreadResumed", resumeIdx));
      expect(calls[1]?.effort).toBe("max");

      // Archived thread rejects setEffort
      yield* client.addProject({ payload: { cwd: repo } });
      const wt = yield* client.createWorktree({ payload: { projectCwd: repo } });
      yield* client.updateSettings({ payload: { deleteThreadsWithWorktree: false } });
      const { threadId: wtThread } = yield* client.startThread({ payload: { provider: "claude", cwd: wt.path } });
      yield* client.removeWorktree({ query: { path: wt.path } });
      const archived = yield* Effect.flip(
        client.setEffort({ params: { threadId: wtThread }, payload: { effort: "low" } }),
      );
      expect(archived._tag).toBe("ThreadArchived");
    });

    await Effect.runPromise(
      program.pipe(
        Effect.scoped,
        Effect.provide(makeTestLive(spyQuery, ":memory:", undefined, { worktreeRoot: root, worktreeNames })),
      ),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
      permissionMode: "default",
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

  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery))));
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
        { name: "deploy", description: "Ship it (project)" },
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
      { name: "deploy", description: "Ship it (project)", builtin: false },
      { name: "review", description: "Review the diff", builtin: true },
    ]);
    expect(calls).toEqual(["/tmp/repo"]);
    expect(closed).toBe(1);
  }).pipe(Effect.scoped, Effect.provide(makeTestLive(spyQuery)), Effect.runPromise);
});

test("listProviderSkills reports why the agent could not be asked", async () => {
  await Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    for (const provider of ["claude", "antigravity"] as const) {
      const error = yield* Effect.flip(client.listProviderSkills({ params: { provider }, query: { cwd: "/tmp" } }));
      expect(error).toMatchObject({ _tag: "ProviderSkillsFailed", provider });
    }
  }).pipe(Effect.scoped, Effect.provide(makeTestLive(fakeQuery)), Effect.runPromise);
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
    }).pipe(Effect.scoped, Effect.provide(makeTestLive(queryFn)), Effect.runPromise);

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
    // Nothing but an image is served as what its uploader called it.
    const servedPage = yield* Effect.promise(() => fetch(`${base}/attachments/${page.id}`));
    expect(servedPage.headers.get("content-type")).toBe("application/octet-stream");
    for (const id of ["nope", "..%2Fstate", crypto.randomUUID()]) {
      const missing = yield* Effect.promise(() => fetch(`${base}/attachments/${id}`));
      expect(missing.status).toBe(404);
    }

    yield* client.addProject({ payload: { cwd: repo } });
    const { path: cwd } = yield* client.createWorktree({ payload: { projectCwd: repo } });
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

    yield* client.removeWorktree({ query: { path: cwd } });
    expect(existsSync(pagePath)).toBe(false);
    const gone = yield* Effect.promise(() => fetch(`${base}/attachments/${image.id}`));
    expect(gone.status).toBe(404);
  });

  try {
    await program.pipe(
      Effect.scoped,
      Effect.provide(makeTestLive(query, ":memory:", undefined, { worktreeRoot: join(dir, "worktrees") })),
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
      { _tag: "ProjectAdded", cwd: "/tmp" },
      { _tag: "ThreadStarted", threadId },
    ]);
  }).pipe(Effect.scoped, Effect.provide(makeTestLive(fakeQuery)), Effect.runPromise);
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
      yield* events.append({ _tag: "ProjectAdded", projectId: "p1", cwd: "/tmp" });
      yield* events.append({ _tag: "ThreadStarted", threadId: "t1", projectId: "p1", provider: "claude", cwd: "/tmp" });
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
const makeManualQuery = () => {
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
      close: () => {},
    });
  }) as unknown as typeof query;
  const init = () => say({ type: "system", subtype: "init", model: "fake", permissionMode: "default", session_id: "s" });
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
  return { queryFn, received, init, result, interrupts: () => interrupts };
};

/** Waits for what `until` looks at to become true. */
const eventually = (until: () => boolean) =>
  Effect.gen(function* () {
    while (!until()) yield* Effect.sleep("5 millis");
  }).pipe(Effect.timeout("3 seconds"), Effect.orDie);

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
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(claude.queryFn))));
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
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(claude.queryFn))));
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
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(claude.queryFn))));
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
    const last = feed.events.map(({ event }) => event).filter((e) => e._tag === "TurnStarted" || e._tag === "TurnSteered");
    expect(last.slice(-2).map((e) => e._tag)).toEqual(["TurnStarted", "TurnSteered"]);

    const gone = yield* Effect.flip(
      client.sendQueuedMessage({ params: { ...params, messageId: two! } }),
    );
    expect(gone._tag).toBe("QueuedMessageNotFound");
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(claude.queryFn))));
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
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(makeTestLive(claude.queryFn))));
});
