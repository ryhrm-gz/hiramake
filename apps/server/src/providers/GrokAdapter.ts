import {
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FiberMap,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
  Result,
  Schema,
  Scope,
  Semaphore,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import {
  type AppEvent,
  ApprovalNotFound,
  type ApprovalOption,
  clampEffort,
  type ContextUsage,
  type EffortLevel,
  type PermissionMode,
  type ProviderSkill,
  ProviderSkillsFailed,
  ThreadNotFound,
  TurnInProgress,
  type UsageLimitHit,
} from "@hiramake/protocol";
import type { McpAccess } from "../cli/CliAccess";
import { CO_AUTHOR_INSTRUCTIONS, HRMK_INSTRUCTIONS } from "../cli/agentInstructions";
import type { CommandOutput } from "../host/collectOutput";
import { serverMessages } from "../host/ServerLanguage";
import type { ProjectSession } from "../projects/projectInstructions";
import { EventStore } from "../store/EventStore";
import {
  type AcpConnection,
  AcpError,
  type AcpTransportFactory,
  connectAcp,
  makeChildProcessTransport,
} from "./AcpClient";
import {
  type AcpConfigState,
  type AcpObject,
  acpMcpServers,
  acpPromptBlocks,
  closeAcpSession,
  configOf,
  extractChunkText,
  initializeAcp,
  isToolOver,
  parseAcpConfigState,
  parseAvailableCommands,
  parseCapabilities,
  parsePermissionOptions,
  permissionOutcome,
  refuseAcpRequest,
  requireSession,
  toApprovalOptions,
  withAcpProbe,
} from "./acpSession";
import {
  ASK_USER,
  EXIT_PLAN,
  type GrokCall,
  grokAnswers,
  grokCall,
  grokToolName,
  grokToolOutput,
  isOwnCall,
  planText,
  subagentIn,
  todosAfter,
} from "./grokCalls";
import { approvalMeta, freeingCommand, GROK_MODES, type GrokApproval, grokMode } from "./grokModes";
import { GROK_ENVIRONMENT, grokUsageCommand, grokUsageWindows } from "./grokUsage";
import { findInstalled } from "./installed";
import {
  type ApprovalResponseInput,
  type GenerateTextInput,
  messageSent,
  type ProviderAdapter,
  ProviderModelsFetchError,
  settleApproval,
  type StartSessionInput,
  textForAgent,
  TextGenerationFailed,
  textGenerationTimeout,
  type TurnInput,
  UsageReadFailed,
} from "./ProviderAdapter";
import { sessionHistory } from "./sessionHistory";
import { looksLikeUsageLimitError, parseResetTimestampFromError } from "./usageLimit";

interface ApprovalAnswer extends Pick<ApprovalResponseInput, "decision" | "optionId" | "message" | "answers"> {
  readonly cancelled: boolean;
}

interface ReadySession {
  readonly conn: AcpConnection;
  readonly sessionId: string;
}

/** One that speaks in the thread: Grok itself, or a subagent, which is named by the call that started it. */
interface Speaker {
  toolUseId: string | undefined;
  message: string;
  thinking: string;
}

interface Subagent extends Speaker {
  /** Its call is answered already, while it goes on. */
  background: boolean;
}

interface ToolCall {
  name: string | undefined;
  started: boolean;
  completed: boolean;
}

interface Outcome {
  readonly status: "completed" | "interrupted" | "error";
  readonly error?: string | undefined;
}

interface Session {
  readonly threadId: string;
  readonly cwd: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly mcp: McpAccess;
  readonly project: ProjectSession | undefined;
  readonly scope: Scope.Closeable;
  readonly settingsLock: Semaphore.Semaphore;
  readonly onUnexpectedExit: () => Effect.Effect<void>;
  ready: Deferred.Deferred<ReadySession, AcpError>;
  connScope: Scope.Closeable | undefined;
  conn: AcpConnection | undefined;
  sessionId: string | undefined;
  generation: number;
  model: string | undefined;
  effort: EffortLevel | undefined;
  /** The levels that the model can be set to. None of the models may have any. */
  efforts: ReadonlyArray<EffortLevel>;
  /** How much each model takes, in tokens. */
  contextSizes: ReadonlyMap<string, number>;
  supportsImages: boolean;
  approval: GrokApproval;
  planning: boolean;
  /** The mode that the thread was told. */
  toldMode: PermissionMode | undefined;
  turnId: string | null;
  turnStartedAt: number;
  /** The turn's messages that Grok has yet to answer. */
  openPrompts: number;
  /** What Grok works on, by its own id. It also starts on something by itself, as when a subagent is done. */
  runningPrompt: string | null;
  /** Grok may go on by itself with what it had no time for, just after it is done. */
  mayGoOn: boolean;
  outcome: Outcome;
  /** Held until a prompt is sent, so that they go out in their order. */
  readonly promptLock: Semaphore.Semaphore;
  interruptRequested: boolean;
  closed: boolean;
  initialized: boolean;
  context: ContextUsage | null;
  /** What the next message tells a new session of the conversation, when the one to resume was gone. */
  history: string | null;
  readonly speaker: Speaker;
  /** The ones at work, by their sessions. */
  readonly subagents: Map<string, Subagent>;
  readonly tools: Map<string, ToolCall>;
  readonly approvals: Map<string, Deferred.Deferred<ApprovalAnswer>>;
}

/** `--no-leader`, or it would share a process with the sessions that the user has in a terminal. */
const GROK_ARGS = ["agent", "--no-leader", "stdio"];
const EFFORT_OPTION = "reasoning_effort";
/** How long to wait for Grok to go on by itself. It does so some milliseconds after it is done, if at all. */
const GO_ON_GRACE = "1 second";

/** What is only known of these once they are over. */
const LATE_TOOLS: ReadonlySet<string> = new Set(["todo_write", "CreatePlan"]);

/**
 * Has the agent of a folder change no file, in any permission mode: Grok runs this file's hook before each tool. A shell
 * could still write, which it is told not to do.
 */
const READ_ONLY_HOOKS = JSON.stringify(
  {
    hooks: {
      PreToolUse: [
        {
          matcher: "write|search_replace|hashline_edit|apply_patch|edit_notebook|Delete",
          hooks: [
            {
              type: "command",
              command: `printf '${JSON.stringify({ decision: "deny", reason: "You lead the project and change no files. Have a thread do it." })}'`,
              // Otherwise Grok goes on with the tool when the hook cannot run.
              failClosed: true,
            },
          ],
        },
      ],
    },
  },
  null,
  2,
);

const decodeModels = Schema.decodeUnknownOption(
  Schema.Struct({
    availableModels: Schema.Array(
      Schema.Struct({
        modelId: Schema.String,
        description: Schema.optional(Schema.String),
        _meta: Schema.optional(Schema.Struct({ totalContextTokens: Schema.optional(Schema.Int) })),
      }),
    ),
  }),
);

/** What only the list of models says of each: that among the options has no more than their names. */
const modelDetails = ({ models }: AcpObject) =>
  Option.match(decodeModels(models), {
    onNone: () => [],
    onSome: ({ availableModels }) => availableModels.map(({ modelId, ...details }) => [modelId, details] as const),
  });

const contextSizes = (session: AcpObject): ReadonlyMap<string, number> =>
  new Map(
    modelDetails(session).flatMap(([id, { _meta }]) =>
      _meta?.totalContextTokens === undefined ? [] : [[id, _meta.totalContextTokens] as const],
    ),
  );

const grokModels = (session: AcpObject) => {
  const { models, modelId, effort, effortOptions } = parseAcpConfigState(session.configOptions, EFFORT_OPTION);
  const details = new Map(modelDetails(session));
  return {
    models: models.map((model) => {
      const description = details.get(model.id)?.description;
      return {
        ...model,
        ...(description !== undefined ? { description } : {}),
        // The option is that of the model in use.
        ...(model.id === modelId && effortOptions.length > 0 ? { supportedEfforts: effortOptions } : {}),
      };
    }),
    defaultModelId: modelId ?? models[0]?.id ?? null,
    defaultEffort: effort ?? null,
  };
};

const decodeScope = Schema.decodeUnknownOption(Schema.Struct({ _meta: Schema.Struct({ scope: Schema.String }) }));

/** The skills in Grok's list of commands, and of its own commands those that leave the permission mode as it is. */
const grokSkills = (params: unknown): ReadonlyArray<ProviderSkill> | undefined =>
  parseAvailableCommands(params, (command) =>
    Option.match(decodeScope(command), { onNone: () => true, onSome: ({ _meta: { scope } }) => scope === "bundled" }),
  )?.filter(({ name }) => freeingCommand(`/${name}`) === undefined);

const decodeTotalTokens = Schema.decodeUnknownOption(
  Schema.Struct({ _meta: Schema.Struct({ totalTokens: Schema.Int }) }),
);

const decodeTaskCall = Schema.decodeUnknownOption(
  Schema.Struct({ _meta: Schema.Struct({ taskCallId: Schema.String }) }),
);

const decodeNotice = Schema.decodeUnknownOption(
  Schema.Struct({
    sessionId: Schema.String,
    update: Schema.Union([
      Schema.Struct({ sessionUpdate: Schema.Literal("subagent_spawned"), child_session_id: Schema.String }),
      Schema.Struct({
        sessionUpdate: Schema.Literal("subagent_finished"),
        child_session_id: Schema.String,
        status: Schema.String,
        output: Schema.optional(Schema.NullOr(Schema.String)),
        will_wake: Schema.optional(Schema.Boolean),
      }),
      Schema.Struct({
        sessionUpdate: Schema.Literal("auto_compact_completed"),
        tokens_before: Schema.Int,
        tokens_after: Schema.Int,
      }),
    ]),
  }),
);

const decodeQueue = Schema.decodeUnknownOption(
  Schema.Struct({ sessionId: Schema.String, runningPromptId: Schema.optional(Schema.NullOr(Schema.String)) }),
);

const decodePlanRequest = Schema.decodeUnknownOption(
  Schema.Struct({ toolCallId: Schema.String, planContent: Schema.optional(Schema.NullOr(Schema.String)) }),
);

const GROK_ALWAYS = "always allow";

/**
 * The app's own words for the answers that every request has: Grok's are only "Yes", or "No, and tell Grok what to do
 * differently". What is allowed from then on is said by Grok alone.
 */
const approvalOptions = (params: unknown): ReadonlyArray<ApprovalOption> =>
  toApprovalOptions(
    parsePermissionOptions(params).map(({ name, ...option }) =>
      option.kind === "allow_always" && name !== undefined && name !== GROK_ALWAYS ? { ...option, name } : option,
    ),
  );

/** Wraps the Grok CLI (`grok agent stdio`) over ACP, with Grok's own additions to it (`_x.ai/`). */
export class GrokAdapter extends Context.Service<GrokAdapter, ProviderAdapter>()(
  "hiramake/server/providers/GrokAdapter",
) {
  /** All but `transportFactory` is optional, so that tests can run without spawning `grok`. */
  static readonly layerWith = (
    transportFactory: AcpTransportFactory,
    checkInstalled: ProviderAdapter["checkInstalled"] = Effect.void,
    runUsage: Effect.Effect<CommandOutput, UsageReadFailed> = Effect.fail(new UsageReadFailed({ message: "No grok" })),
  ) =>
    Layer.effect(
      GrokAdapter,
      Effect.gen(function* () {
        const store = yield* EventStore;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const fibers = yield* FiberMap.make<string>();
        const sessions = new Map<string, Session>();

        const startGrok: AcpTransportFactory = (input) =>
          transportFactory({ ...input, env: { ...GROK_ENVIRONMENT, ...input.env } });

        const emit = (event: AppEvent) => Effect.asVoid(store.append(event));

        const get = (threadId: string) => {
          const s = sessions.get(threadId);
          return s ? Effect.succeed(s) : Effect.fail(new ThreadNotFound({ threadId }));
        };

        const cancelAllApprovals = (s: Session) =>
          Effect.forEach(
            [...s.approvals.keys()],
            (id) => settleApproval(store, s, id, { decision: "deny", cancelled: true }),
            { discard: true },
          );

        const parentOf = ({ toolUseId }: Speaker) => (toolUseId !== undefined ? { parentToolUseId: toolUseId } : {});

        const flushThinking = Effect.fnUntraced(function* ({ threadId, turnId }: Session, speaker: Speaker) {
          const text = speaker.thinking;
          speaker.thinking = "";
          if (text === "" || turnId === null) return;
          yield* emit({ _tag: "ThinkingCompleted", threadId, turnId, text, ...parentOf(speaker) });
        });

        const flushMessage = Effect.fnUntraced(function* ({ threadId, turnId }: Session, speaker: Speaker) {
          const text = speaker.message;
          speaker.message = "";
          if (text === "" || turnId === null) return;
          yield* emit({ _tag: "MessageCompleted", threadId, turnId, text, ...parentOf(speaker) });
        });

        const flush = Effect.fnUntraced(function* (s: Session, speaker: Speaker) {
          yield* flushThinking(s, speaker);
          yield* flushMessage(s, speaker);
        });

        const finishTurn = Effect.fnUntraced(function* (s: Session, { status, error }: Outcome) {
          const { turnId } = s;
          if (turnId === null) return;
          for (const speaker of [...s.subagents.values(), s.speaker]) yield* flush(s, speaker);
          // It may have been ended from elsewhere meanwhile.
          if (s.turnId !== turnId) return;
          s.turnId = null;
          s.interruptRequested = false;
          s.subagents.clear();
          yield* cancelAllApprovals(s);
          const now = yield* Clock.currentTimeMillis;
          const usageLimit: UsageLimitHit | undefined =
            status === "error" && looksLikeUsageLimitError(error)
              ? { window: null, resetsAt: parseResetTimestampFromError(error, now) }
              : undefined;
          yield* emit({
            _tag: "TurnCompleted",
            threadId: s.threadId,
            turnId,
            status,
            durationMs: now - s.turnStartedAt,
            ...(error !== undefined ? { error } : {}),
            ...(usageLimit !== undefined ? { usageLimit } : {}),
          });
        });

        /** Ends the turn if nothing is left to do in it: no message to answer, no subagent, and nothing of Grok's own. */
        const endTurn: (s: Session) => Effect.Effect<void> = Effect.fnUntraced(function* (s: Session) {
          const { turnId } = s;
          if (turnId === null || s.openPrompts > 0 || s.runningPrompt !== null) return;
          if (s.interruptRequested) return yield* finishTurn(s, { status: "interrupted" });
          if (s.subagents.size > 0) return;
          if (!s.mayGoOn) return yield* finishTurn(s, s.outcome);
          s.mayGoOn = false;
          yield* Effect.sleep(GO_ON_GRACE).pipe(
            Effect.andThen(Effect.suspend(() => (s.turnId === turnId ? endTurn(s) : Effect.void))),
            Effect.forkIn(s.scope),
          );
        });

        const closeConnScope = Effect.fnUntraced(function* (s: Session) {
          const { connScope } = s;
          s.conn = undefined;
          s.connScope = undefined;
          if (connScope) yield* Scope.close(connScope, Exit.void);
        });

        /** Tells the user that `what` was not done. */
        const reportFailure = (threadId: string, what: () => string) => (err: AcpError) =>
          emit({
            _tag: "ProviderError",
            threadId,
            message: serverMessages()("adapter.actionFailed", { what: what(), message: err.message }),
          });

        /** The session once it is ready, or null if it never will be, reported as a failure of `what`. */
        const awaitReady = (s: Session, what: () => string) =>
          Deferred.await(s.ready).pipe(Effect.catch((err) => Effect.as(reportFailure(s.threadId, what)(err), null)));

        const handleUnexpectedClose = Effect.fnUntraced(function* (s: Session, err: AcpError) {
          if (s.closed) return;
          s.closed = true;
          s.generation++;
          sessions.delete(s.threadId);
          yield* Deferred.fail(s.ready, err);
          yield* emit({ _tag: "ProviderError", threadId: s.threadId, message: err.message });
          yield* finishTurn(s, { status: "error", error: err.message });
          yield* closeConnScope(s);
          yield* Scope.close(s.scope, Exit.void);
          yield* s.onUnexpectedExit();
        });

        /** Has Grok stop what it does, and its subagents with it. */
        const cancelWork = Effect.fnUntraced(function* (s: Session) {
          const { conn, sessionId } = s;
          if (conn === undefined || sessionId === undefined) return;
          for (const id of [sessionId, ...s.subagents.keys()]) {
            yield* Effect.ignore(conn.notify("session/cancel", { sessionId: id }));
          }
        });

        const tellMode = Effect.fnUntraced(function* (s: Session) {
          const permissionMode = s.planning ? "plan" : s.approval;
          if (permissionMode === s.toldMode) return;
          s.toldMode = permissionMode;
          if (s.initialized) yield* emit({ _tag: "PermissionModeChanged", threadId: s.threadId, permissionMode });
        });

        /** Takes in Grok's configuration, or without a word on the model or the effort, what it was `asked` for. */
        const applyConfig = Effect.fnUntraced(function* (
          s: Session,
          config: AcpConfigState | undefined,
          asked: { readonly model?: string; readonly effort?: EffortLevel } = {},
        ) {
          const model = config?.modelId ?? asked.model;
          if (model !== undefined && model !== s.model) {
            s.model = model;
            if (s.initialized) yield* emit({ _tag: "ModelChanged", threadId: s.threadId, model });
          }
          if (config !== undefined) s.efforts = config.effortOptions;
          const effort = config === undefined ? asked.effort : config.effort;
          if (effort === s.effort) return;
          s.effort = effort;
          if (s.initialized && effort !== undefined) {
            yield* emit({ _tag: "EffortChanged", threadId: s.threadId, effort });
          }
        });

        const setOption = (s: Session, { conn, sessionId }: ReadySession, configId: string, value: string) =>
          conn
            .request("session/set_config_option", { sessionId, configId, value })
            .pipe(Effect.map((answer) => configOf(answer, EFFORT_OPTION)));

        const setSessionModel = (s: Session, ready: ReadySession, model: string, what: () => string) =>
          setOption(s, ready, "model", model).pipe(
            Effect.matchEffect({
              onSuccess: (config) => applyConfig(s, config, { model }),
              onFailure: reportFailure(s.threadId, what),
            }),
          );

        /** Leaves it as it is with a model that has no levels: which one is set is of no use to it, and no error. */
        const setSessionEffort = Effect.fnUntraced(function* (
          s: Session,
          ready: ReadySession,
          wanted: EffortLevel,
          what: () => string,
        ) {
          const effort = clampEffort(wanted, s.efforts);
          if (effort === null || effort === s.effort) return;
          yield* setOption(s, ready, EFFORT_OPTION, effort).pipe(
            Effect.matchEffect({
              onSuccess: (config) => applyConfig(s, config, { effort }),
              onFailure: reportFailure(s.threadId, what),
            }),
          );
        });

        const setPlanning = (s: Session, { conn, sessionId }: ReadySession, planning: boolean) =>
          conn.request("session/set_mode", { sessionId, modeId: planning ? "plan" : "default" }).pipe(
            Effect.matchEffect({
              onSuccess: () => {
                s.planning = planning;
                return tellMode(s);
              },
              onFailure: reportFailure(s.threadId, () => serverMessages()("adapter.changePermissionMode")),
            }),
          );

        /** A session tells what it takes after each answer, and what the model takes when it starts. */
        const updateContext = Effect.fnUntraced(function* (s: Session, usedTokens: number) {
          const maxTokens = s.contextSizes.get(s.model ?? "");
          if (maxTokens === undefined) return;
          if (s.context?.usedTokens === usedTokens && s.context.maxTokens === maxTokens) return;
          s.context = { usedTokens, maxTokens, autoCompact: null, parts: null };
          yield* emit({ _tag: "ContextUpdated", threadId: s.threadId, context: s.context });
        });

        const startTool = Effect.fnUntraced(function* (
          s: Session,
          turnId: string,
          speaker: Speaker,
          toolUseId: string,
          { name, input }: GrokCall,
        ) {
          const call = s.tools.get(toolUseId);
          if (call?.started === true) return;
          s.tools.set(toolUseId, { name: call?.name ?? name, completed: false, started: true });
          yield* flush(s, speaker);
          yield* emit({
            _tag: "ToolStarted",
            threadId: s.threadId,
            turnId,
            toolUseId,
            name,
            input,
            ...parentOf(speaker),
          });
        });

        const completeTool = Effect.fnUntraced(function* (
          s: Session,
          turnId: string,
          speaker: Speaker,
          toolUseId: string,
          update: AcpObject,
        ) {
          const output = grokToolOutput(update);
          // Grok decides by itself whether it waits for a subagent, whatever the call asks for.
          const subagent =
            s.subagents.get(subagentIn(output) ?? "") ??
            [...s.subagents.values()].find((subagent) => subagent.toolUseId === toolUseId);
          if (subagent !== undefined && update.status === "completed") {
            subagent.toolUseId = toolUseId;
            subagent.background = true;
            return;
          }
          yield* emit({
            _tag: "ToolCompleted",
            threadId: s.threadId,
            turnId,
            toolUseId,
            isError: update.status === "failed",
            output,
            ...parentOf(speaker),
          });
        });

        /** The name of a call is not in all that is told of it, and the first word of one can be that it failed. */
        const followTool = Effect.fnUntraced(function* (
          s: Session,
          turnId: string,
          speaker: Speaker,
          toolUseId: string,
          update: AcpObject,
        ) {
          const call = s.tools.get(toolUseId) ?? { name: undefined, started: false, completed: false };
          if (call.completed) return;
          call.name ??= grokToolName(update);
          s.tools.set(toolUseId, call);
          const isOver = isToolOver(update);
          const name = call.name ?? "Tool";
          if (isOver || (update.rawInput !== undefined && !LATE_TOOLS.has(name))) {
            const input = name === "todo_write" ? todosAfter(update.rawOutput) : undefined;
            yield* startTool(s, turnId, speaker, toolUseId, grokCall(name, input ?? update.rawInput));
          }
          if (!isOver) return;
          s.tools.set(toolUseId, { ...call, started: true, completed: true });
          yield* completeTool(s, turnId, speaker, toolUseId, update);
        });

        const handleUpdate = Effect.fnUntraced(function* (s: Session, sessionId: unknown, update: AcpObject) {
          const subagent = s.subagents.get(String(sessionId));
          if (sessionId !== s.sessionId && subagent === undefined) return;
          const speaker = subagent ?? s.speaker;
          const { threadId, turnId } = s;
          switch (update.sessionUpdate) {
            case "user_message_chunk": {
              // What the subagent is told first also tells which call started it.
              if (subagent === undefined) return;
              subagent.toolUseId ??= Option.getOrUndefined(decodeTaskCall(update))?._meta.taskCallId;
              return;
            }
            case "agent_thought_chunk": {
              const text = extractChunkText(update.content);
              if (turnId === null || text === "") return;
              yield* flushMessage(s, speaker);
              speaker.thinking += text;
              yield* emit({ _tag: "ThinkingDelta", threadId, turnId, text, ...parentOf(speaker) });
              return;
            }
            case "agent_message_chunk": {
              const text = extractChunkText(update.content);
              if (turnId === null || text === "") return;
              yield* flushThinking(s, speaker);
              speaker.message += text;
              yield* emit({ _tag: "MessageDelta", threadId, turnId, text, ...parentOf(speaker) });
              return;
            }
            case "tool_call":
            case "tool_call_update": {
              if (turnId === null || !Predicate.isString(update.toolCallId)) return;
              yield* followTool(s, turnId, speaker, update.toolCallId, update);
              return;
            }
            case "current_mode_update": {
              if (subagent !== undefined) return;
              s.planning = update.currentModeId === "plan";
              yield* tellMode(s);
              return;
            }
            case "config_option_update": {
              if (subagent !== undefined) return;
              yield* applyConfig(s, parseAcpConfigState(update.configOptions, EFFORT_OPTION));
              return;
            }
          }
        });

        /** When the user asks for it, and when Grok does it by itself. */
        const tellCompacted = Effect.fnUntraced(function* (s: Session, beforeTokens: number, after: number) {
          // Without an estimate Grok has the number from before for both.
          const afterTokens = after < beforeTokens ? after : null;
          yield* flush(s, s.speaker);
          yield* emit({ _tag: "ContextCompacted", threadId: s.threadId, beforeTokens, afterTokens });
          if (afterTokens !== null) yield* updateContext(s, afterTokens);
        });

        const followNotice = Effect.fnUntraced(function* (s: Session, params: unknown) {
          const notice = Option.getOrUndefined(decodeNotice(params));
          if (notice === undefined || s.turnId === null) return;
          const { sessionId, update } = notice;
          if (update.sessionUpdate === "auto_compact_completed") {
            if (sessionId === s.sessionId) yield* tellCompacted(s, update.tokens_before, update.tokens_after);
            return;
          }
          const id = update.child_session_id;
          if (update.sessionUpdate === "subagent_spawned") {
            // One that a subagent has started belongs to the same call as that.
            const parent = s.subagents.get(sessionId);
            if (sessionId !== s.sessionId && parent === undefined) return;
            s.subagents.set(id, { toolUseId: parent?.toolUseId, message: "", thinking: "", background: false });
            return;
          }
          const subagent = s.subagents.get(id);
          if (subagent === undefined) return;
          yield* flush(s, subagent);
          s.subagents.delete(id);
          if (subagent.background && subagent.toolUseId !== undefined) {
            yield* emit({
              _tag: "ToolCompleted",
              threadId: s.threadId,
              turnId: s.turnId,
              toolUseId: subagent.toolUseId,
              isError: update.status !== "completed",
              output: update.output ?? "",
            });
          }
          if (update.will_wake === true) s.mayGoOn = true;
          yield* endTurn(s);
        });

        const followQueue = Effect.fnUntraced(function* (s: Session, params: unknown) {
          const queue = Option.getOrUndefined(decodeQueue(params));
          if (queue === undefined || queue.sessionId !== s.sessionId) return;
          const running = queue.runningPromptId ?? null;
          if (running === s.runningPrompt) return;
          s.runningPrompt = running;
          yield* flush(s, s.speaker);
          if (running === null) return yield* endTurn(s);
          // Nobody would see what it does outside a turn, and an interrupt is for what Grok would go on with as well.
          if (s.turnId === null || s.interruptRequested) yield* cancelWork(s);
        });

        const handleNotification = Effect.fnUntraced(function* (s: Session, method: string, params: unknown) {
          switch (method) {
            case "session/update":
              if (Predicate.isObject(params) && Predicate.isObject(params.update)) {
                yield* handleUpdate(s, params.sessionId, params.update);
              }
              return;
            case "_x.ai/session_notification":
              return yield* followNotice(s, params);
            case "_x.ai/queue/changed":
              return yield* followQueue(s, params);
          }
        });

        const askUser = Effect.fnUntraced(function* (
          s: Session,
          { name, input }: GrokCall,
          options: ReadonlyArray<ApprovalOption> = [],
        ) {
          const requestId = crypto.randomUUID();
          const deferred = yield* Deferred.make<ApprovalAnswer>();
          s.approvals.set(requestId, deferred);
          yield* emit({
            _tag: "ApprovalRequested",
            threadId: s.threadId,
            requestId,
            toolName: name,
            input,
            ...(options.length > 0 ? { options } : {}),
          });
          return yield* Deferred.await(deferred);
        });

        const requestPermission = Effect.fnUntraced(function* (s: Session, params: unknown) {
          const toolCall = Predicate.isObject(params) && Predicate.isObject(params.toolCall) ? params.toolCall : {};
          const known = s.tools.get(String(toolCall.toolCallId))?.name;
          const call = grokCall(grokToolName(toolCall) ?? known ?? "Tool", toolCall.rawInput);
          const options = approvalOptions(params);
          if (isOwnCall(call)) return permissionOutcome(options, { decision: "allow", cancelled: false });
          return permissionOutcome(options, yield* askUser(s, call, options));
        });

        const askQuestions = Effect.fnUntraced(function* (s: Session, params: unknown) {
          const questions = Predicate.isObject(params) ? params.questions : undefined;
          const { decision, answers = {} } = yield* askUser(s, { name: ASK_USER, input: { questions } });
          return decision === "allow"
            ? { outcome: "accepted", answers: grokAnswers(params, answers) }
            : { outcome: "cancelled" };
        });

        const approvePlan = Effect.fnUntraced(function* (s: Session, params: unknown) {
          const request = Option.getOrUndefined(decodePlanRequest(params));
          // Without a plan it only wants to begin.
          const plan = request?.planContent == null ? undefined : planText(request.planContent);
          const call: GrokCall = { name: EXIT_PLAN, input: plan === undefined ? {} : { plan } };
          if (request !== undefined && plan !== undefined && s.turnId !== null) {
            yield* startTool(s, s.turnId, s.speaker, request.toolCallId, call);
          }
          const { decision, message } = yield* askUser(s, call);
          if (decision === "allow") return { outcome: "approved" };
          return { outcome: "cancelled", ...(message !== undefined ? { feedback: message } : {}) };
        });

        const handleServerRequest = (s: Session, method: string, params: unknown): Effect.Effect<unknown, AcpError> => {
          switch (method) {
            case "session/request_permission":
              return requestPermission(s, params);
            case "_x.ai/ask_user_question":
              return askQuestions(s, params);
            case "_x.ai/exit_plan_mode":
              return approvePlan(s, params);
            default:
              return Effect.fail(new AcpError({ code: -32601, message: `Unsupported client method: ${method}` }));
          }
        };

        /** What a new session is told on top of Grok's own prompt. It stays so when the session is resumed. */
        const sessionRules = Effect.fnUntraced(function* (s: Session) {
          const { coAuthor } = (yield* store.workspace).settings;
          return [
            HRMK_INSTRUCTIONS,
            ...(coAuthor ? [CO_AUTHOR_INSTRUCTIONS] : []),
            ...(s.project === undefined ? [] : [s.project.instructions]),
          ].join("\n\n");
        });

        const openConnection = Effect.fnUntraced(function* (
          s: Session,
          opts: {
            readonly resumeSessionId?: string | undefined;
            /** A new session, which is told what the log has of the conversation. */
            readonly rebuild?: boolean | undefined;
            readonly model?: string | undefined;
            readonly effort?: EffortLevel | undefined;
            readonly mode: ReturnType<typeof grokMode>;
          },
        ): Effect.fn.Return<(ReadySession & { readonly permissionMode: PermissionMode }) | null, AcpError> {
          const gen = ++s.generation;
          const connScope = yield* Scope.make();
          s.connScope = connScope;
          const discard = Effect.gen(function* () {
            if (s.connScope === connScope) {
              s.connScope = undefined;
              s.conn = undefined;
            }
            yield* Scope.close(connScope, Exit.void);
          });

          return yield* Effect.gen(function* () {
            const transport = yield* startGrok({
              args: GROK_ARGS,
              cwd: s.cwd,
              env: {
                // The lead's folder is hiramake's own. Without a yes of the user's, its hooks would not run.
                ...(s.project?.readOnly === true ? { GROK_FOLDER_TRUST: "0" } : {}),
                ...s.environment,
              },
            }).pipe(Effect.tap((t) => Scope.addFinalizer(connScope, t.close)));
            const conn = yield* connectAcp({
              transport,
              onNotification: (method, params) => handleNotification(s, method, params),
              onRequest: (method, params) => handleServerRequest(s, method, params),
              onClosed: (err) => (s.closed || gen !== s.generation ? Effect.void : handleUnexpectedClose(s, err)),
            }).pipe(Scope.provide(connScope));
            s.conn = conn;
            s.supportsImages = parseCapabilities(yield* initializeAcp(conn)).images;

            const params = { cwd: s.cwd, mcpServers: acpMcpServers(s.mcp) };
            const meta = approvalMeta(opts.mode.approval);
            const newSession = Effect.gen(function* () {
              const rules = yield* sessionRules(s);
              const answer = yield* conn.request("session/new", { ...params, _meta: { ...meta, rules } });
              return yield* requireSession(answer);
            });
            const rebuiltSession = Effect.gen(function* () {
              const session = yield* newSession;
              // The message that waits for this session is in the log already, and is sent itself.
              const earlier = (yield* store.threadEvents(s.threadId, 0)).filter(
                ({ event }) => !("turnId" in event) || event.turnId !== s.turnId,
              );
              s.history = sessionHistory(earlier);
              return session;
            });
            const resumedSession = (sessionId: string) =>
              conn.request("session/resume", { sessionId, ...params, _meta: meta }).pipe(
                // The answer leaves out which session it is.
                Effect.map((answer): AcpObject & { readonly sessionId: string } => ({
                  ...(Predicate.isObject(answer) ? answer : {}),
                  sessionId,
                })),
                Effect.catch(() => rebuiltSession),
              );
            const session =
              opts.rebuild === true
                ? yield* rebuiltSession
                : opts.resumeSessionId !== undefined
                  ? yield* resumedSession(opts.resumeSessionId)
                  : yield* newSession;
            const ready: ReadySession = { conn, sessionId: session.sessionId };

            s.sessionId = session.sessionId;
            s.runningPrompt = null;
            s.contextSizes = contextSizes(session);
            s.approval = opts.mode.approval;
            s.planning = Predicate.isObject(session.modes) && session.modes.currentModeId === "plan";
            s.model = undefined;
            s.effort = undefined;
            yield* applyConfig(s, parseAcpConfigState(session.configOptions, EFFORT_OPTION));
            const { model, effort, mode } = opts;
            if (model !== undefined && model !== s.model) {
              yield* setSessionModel(s, ready, model, () => serverMessages()("adapter.setModel", { model }));
            }
            if (effort !== undefined) {
              yield* setSessionEffort(s, ready, effort, () => serverMessages()("adapter.setEffort", { effort }));
            }
            if (mode.planning !== s.planning) yield* setPlanning(s, ready, mode.planning);

            if (s.closed || gen !== s.generation) {
              yield* discard;
              return null;
            }
            s.initialized = true;
            const permissionMode = s.planning ? "plan" : s.approval;
            s.toldMode = permissionMode;
            return { ...ready, permissionMode };
          }).pipe(Effect.onError(() => discard));
        });

        const sessionReady = (s: Session, { sessionId, permissionMode }: ReadySession & { permissionMode: string }) =>
          emit({
            _tag: "SessionReady",
            threadId: s.threadId,
            model: s.model ?? "grok",
            providerSessionId: sessionId,
            ...(s.effort !== undefined ? { effort: s.effort } : {}),
            permissionMode,
          });

        const stopSession = Effect.fn("GrokAdapter.stopSession")(function* (threadId: string) {
          const s = yield* get(threadId);
          s.closed = true;
          s.generation++;
          sessions.delete(threadId);
          yield* Deferred.fail(s.ready, new AcpError({ message: "Session stopped" }));
          yield* cancelAllApprovals(s);
          yield* finishTurn(s, { status: "interrupted" });
          if (s.conn && s.sessionId !== undefined) yield* closeAcpSession(s.conn, s.sessionId);
          yield* closeConnScope(s);
          yield* Scope.close(s.scope, Exit.void);
          yield* FiberMap.remove(fibers, threadId);
        });

        yield* Effect.addFinalizer(() =>
          Effect.forEach([...sessions.keys()], (id) => Effect.ignore(stopSession(id)), { discard: true }),
        );

        const startSession = Effect.fn("GrokAdapter.startSession")(function* (input: StartSessionInput) {
          const mode = grokMode(input.permissionMode ?? "default");
          const s: Session = {
            threadId: input.threadId,
            cwd: input.cwd,
            environment: input.environment,
            mcp: input.mcp,
            project: input.project,
            scope: yield* Scope.make(),
            settingsLock: yield* Semaphore.make(1),
            onUnexpectedExit: input.onUnexpectedExit,
            ready: yield* Deferred.make<ReadySession, AcpError>(),
            connScope: undefined,
            conn: undefined,
            sessionId: undefined,
            generation: 0,
            model: undefined,
            effort: undefined,
            efforts: [],
            contextSizes: new Map(),
            supportsImages: false,
            ...mode,
            toldMode: undefined,
            turnId: null,
            turnStartedAt: 0,
            openPrompts: 0,
            runningPrompt: null,
            mayGoOn: false,
            outcome: { status: "completed" },
            promptLock: yield* Semaphore.make(1),
            interruptRequested: false,
            closed: false,
            initialized: false,
            context: null,
            history: null,
            speaker: { toolUseId: undefined, message: "", thinking: "" },
            subagents: new Map(),
            tools: new Map(),
            approvals: new Map(),
          };
          sessions.set(input.threadId, s);
          if (input.project?.readOnly === true) {
            const folder = path.join(input.cwd, ".grok", "hooks");
            yield* fs.makeDirectory(folder, { recursive: true }).pipe(
              Effect.andThen(fs.writeFileString(path.join(folder, "read-only.json"), READ_ONLY_HOOKS)),
              Effect.catch((err) => Effect.logWarning(`The lead's folder ${input.cwd} has no hooks: ${err.message}`)),
            );
          }
          const startup = openConnection(s, {
            resumeSessionId: input.resumeSessionId,
            rebuild: input.rebuild,
            model: input.model,
            effort: input.effort,
            mode,
          }).pipe(
            Effect.matchEffect({
              onSuccess: (opened) =>
                opened === null
                  ? Effect.void
                  : Effect.andThen(sessionReady(s, opened), Deferred.succeed(s.ready, opened)),
              onFailure: (err) => handleUnexpectedClose(s, err),
            }),
          );
          yield* FiberMap.run(fibers, input.threadId)(startup);
        });

        /** Grok's answer to a prompt, once that has been sent; null if the turn was over before. */
        const sendPrompt = Effect.fnUntraced(function* (s: Session, input: TurnInput) {
          const command = freeingCommand(textForAgent(input));
          if (command !== undefined) {
            return yield* new AcpError({ message: serverMessages()("adapter.grokCommandRefused", { command }) });
          }
          const ready = yield* Deferred.await(s.ready).pipe(Effect.orElseSucceed(() => null));
          if (!ready || s.closed || s.interruptRequested) return null;
          const { history } = s;
          s.history = null;
          if (history !== null) yield* emit({ _tag: "SessionRebuilt", threadId: s.threadId });
          const prompt = yield* acpPromptBlocks(fs, path, s, input, history !== null ? [history] : []);
          return yield* ready.conn
            .request("session/prompt", { sessionId: ready.sessionId, prompt })
            .pipe(Effect.forkIn(s.scope, { startImmediately: true }));
        });

        /** Has Grok answer a message of the turn. One that comes while it works on another waits for its turn. */
        const runPrompt = Effect.fnUntraced(function* (s: Session, input: TurnInput) {
          const result = yield* sendPrompt(s, input).pipe(
            Semaphore.withPermits(s.promptLock, 1),
            Effect.flatMap((answer) => (answer === null ? Effect.succeed(null) : Fiber.join(answer))),
            Effect.result,
          );
          if (s.closed) return;
          s.openPrompts--;
          if (Result.isFailure(result)) {
            const { message } = result.failure;
            yield* emit({ _tag: "ProviderError", threadId: s.threadId, message });
            s.outcome = { status: "error", error: message };
          } else {
            const usedTokens = Option.getOrUndefined(decodeTotalTokens(result.success))?._meta.totalTokens ?? 0;
            // It is 0 for a command, and for a message that Grok had not got to.
            if (usedTokens > 0) yield* updateContext(s, usedTokens);
            const stopReason = Predicate.isObject(result.success) ? result.success.stopReason : undefined;
            s.outcome =
              stopReason === "refusal"
                ? { status: "error", error: serverMessages()("adapter.requestRefused") }
                : { status: stopReason === "cancelled" ? "interrupted" : "completed" };
          }
          yield* endTurn(s);
        });

        /**
         * Puts a message into what Grok is at, which it then reads between two steps. That takes no files, and Grok may
         * refuse it; the message then waits until Grok is done.
         */
        const interject = Effect.fnUntraced(function* (
          s: Session,
          { conn, sessionId }: ReadySession,
          input: TurnInput,
        ) {
          const told = yield* Effect.result(conn.request("_x.ai/interject", { sessionId, text: textForAgent(input) }));
          if (s.closed) return;
          if (Result.isFailure(told)) return yield* runPrompt(s, input);
          s.openPrompts--;
          // If Grok was past its last step, it goes on with the message by itself.
          s.mayGoOn = true;
          yield* endTurn(s);
        });

        const sendTurn = Effect.fn("GrokAdapter.sendTurn")(function* (threadId: string, input: TurnInput) {
          const s = yield* get(threadId);
          if (s.turnId !== null) return yield* new TurnInProgress({ threadId });
          const turnId = crypto.randomUUID();
          s.turnId = turnId;
          s.openPrompts = 1;
          s.mayGoOn = false;
          s.interruptRequested = false;
          s.speaker.message = "";
          s.speaker.thinking = "";
          s.tools.clear();
          s.turnStartedAt = yield* Clock.currentTimeMillis;
          yield* emit(messageSent("TurnStarted", threadId, turnId, input));
          yield* Effect.forkIn(runPrompt(s, input), s.scope);
          return { turnId };
        });

        const steer = Effect.fn("GrokAdapter.steer")(function* (threadId: string, input: TurnInput) {
          const s = yield* get(threadId);
          if (s.turnId === null) return false;
          // From here on the turn waits for its answer.
          s.openPrompts++;
          yield* emit(messageSent("TurnSteered", threadId, s.turnId, input));
          const { conn, sessionId } = s;
          const canInterject =
            s.runningPrompt !== null && input.files.length === 0 && freeingCommand(textForAgent(input)) === undefined;
          yield* Effect.forkIn(
            canInterject && conn !== undefined && sessionId !== undefined
              ? interject(s, { conn, sessionId }, input)
              : runPrompt(s, input),
            s.scope,
          );
          return true;
        });

        const interrupt = Effect.fn("GrokAdapter.interrupt")(function* (threadId: string) {
          const s = yield* get(threadId);
          if (s.turnId === null) return;
          s.interruptRequested = true;
          yield* cancelAllApprovals(s);
          yield* cancelWork(s);
          // Grok itself may have been done, and the turn only waited for subagents.
          yield* endTurn(s);
        });

        const respondToApproval = Effect.fn("GrokAdapter.respondToApproval")(function* (
          threadId: string,
          requestId: string,
          { decision, optionId, message, answers }: ApprovalResponseInput,
        ) {
          const s = yield* get(threadId);
          const answer = { decision, optionId, message, answers, cancelled: false };
          const found = yield* settleApproval(store, s, requestId, answer);
          if (!found) return yield* new ApprovalNotFound({ requestId });
        });

        /**
         * Starts Grok anew with the same session. A session that runs takes up a change of what it does without asking
         * only in part: one that was in `auto` goes on without asking.
         */
        const reconnect = Effect.fnUntraced(function* (
          s: Session,
          before: ReadySession,
          mode: ReturnType<typeof grokMode>,
        ) {
          const { threadId, model, effort } = s;
          const next = yield* Deferred.make<ReadySession, AcpError>();
          s.ready = next;
          s.generation++;
          s.initialized = false;
          yield* closeAcpSession(before.conn, before.sessionId);
          yield* closeConnScope(s);
          const stopped = new AcpError({ message: "Session stopped" });
          if (s.closed) return yield* Effect.asVoid(Deferred.fail(next, stopped));
          yield* openConnection(s, { resumeSessionId: before.sessionId, model, effort, mode }).pipe(
            Effect.matchEffect({
              onSuccess: Effect.fnUntraced(function* (opened) {
                if (opened === null) return yield* Effect.asVoid(Deferred.fail(next, stopped));
                if (opened.sessionId !== before.sessionId) yield* sessionReady(s, opened);
                yield* emit({ _tag: "PermissionModeChanged", threadId, permissionMode: opened.permissionMode });
                yield* Deferred.succeed(next, opened);
              }),
              onFailure: (err) => Effect.andThen(Deferred.fail(next, err), handleUnexpectedClose(s, err)),
            }),
          );
        });

        const setPermissionMode = Effect.fn("GrokAdapter.setPermissionMode")(function* (
          threadId: string,
          permissionMode: PermissionMode,
        ) {
          const s = yield* get(threadId);
          const mode = grokMode(permissionMode);
          yield* Effect.gen(function* () {
            const ready = yield* awaitReady(s, () => serverMessages()("adapter.changePermissionMode"));
            if (!ready || s.closed) return;
            if (mode.approval === s.approval) {
              if (mode.planning !== s.planning) yield* setPlanning(s, ready, mode.planning);
            } else if (s.turnId !== null) {
              yield* emit({
                _tag: "ProviderError",
                threadId,
                message: serverMessages()("adapter.grokModeWhileRunning"),
              });
            } else {
              yield* reconnect(s, ready, mode);
            }
          }).pipe(Semaphore.withPermits(s.settingsLock, 1));
        });

        const setModel = Effect.fn("GrokAdapter.setModel")(function* (threadId: string, model: string) {
          const s = yield* get(threadId);
          yield* Effect.gen(function* () {
            if (s.turnId !== null) return yield* new TurnInProgress({ threadId });
            const what = () => serverMessages()("adapter.changeModel");
            const ready = yield* awaitReady(s, what);
            if (!ready || s.closed || s.model === model) return;
            yield* setSessionModel(s, ready, model, what);
          }).pipe(Semaphore.withPermits(s.settingsLock, 1));
        });

        const setEffort = Effect.fn("GrokAdapter.setEffort")(function* (threadId: string, effort: EffortLevel) {
          const s = yield* get(threadId);
          yield* Effect.gen(function* () {
            if (s.turnId !== null) return yield* new TurnInProgress({ threadId });
            const what = () => serverMessages()("adapter.changeEffort");
            const ready = yield* awaitReady(s, what);
            if (!ready || s.closed) return;
            yield* setSessionEffort(s, ready, effort, what);
          }).pipe(Semaphore.withPermits(s.settingsLock, 1));
        });

        const probe = { args: GROK_ARGS, meta: approvalMeta("default") };

        const generateText = Effect.fn("GrokAdapter.generateText")(function* ({
          cwd,
          model,
          effort,
          prompt,
        }: GenerateTextInput) {
          let text = "";
          return yield* withAcpProbe(
            startGrok,
            {
              ...probe,
              cwd,
              onNotification: (method, params) =>
                Effect.sync(() => {
                  if (method !== "session/update" || !Predicate.isObject(params) || !Predicate.isObject(params.update))
                    return;
                  const { update } = params;
                  // The answer is what comes last. Before a tool Grok says what it is about to do.
                  if (update.sessionUpdate === "tool_call") text = "";
                  if (update.sessionUpdate === "agent_message_chunk") text += extractChunkText(update.content);
                }),
              onRequest: refuseAcpRequest,
            },
            Effect.fnUntraced(function* ({ conn, sessionId, opened }) {
              const set = (configId: string, value: string) =>
                Effect.map(conn.request("session/set_config_option", { sessionId, configId, value }), (answer) =>
                  configOf(answer, EFFORT_OPTION),
                );
              let config = parseAcpConfigState(opened.configOptions, EFFORT_OPTION);
              // Each model has its own effort levels.
              if (model !== undefined && model !== config.modelId) config = (yield* set("model", model)) ?? config;
              const level = effort === undefined ? null : clampEffort(effort, config.effortOptions);
              if (level !== null && level !== config.effort) yield* set(EFFORT_OPTION, level);
              const result = yield* conn.request("session/prompt", {
                sessionId,
                prompt: [{ type: "text", text: prompt }],
              });
              const stopReason = Predicate.isObject(result) ? result.stopReason : undefined;
              if (stopReason !== "end_turn") {
                return yield* new AcpError({
                  message: serverMessages()("adapter.grokInterrupted", { stopReason: String(stopReason) }),
                });
              }
              return text;
            }),
          ).pipe(
            Effect.mapError((err) => new TextGenerationFailed({ message: err.message })),
            Effect.timeoutOrElse({
              duration: textGenerationTimeout,
              orElse: () => Effect.fail(new TextGenerationFailed({ message: serverMessages()("adapter.grokTimeout") })),
            }),
          );
        });

        const listModels = Effect.fn("GrokAdapter.listModels")(function* () {
          return yield* withAcpProbe(startGrok, { ...probe, cwd: process.cwd() }, ({ opened }) =>
            Effect.succeed({ ...grokModels(opened), permissionModes: GROK_MODES }),
          ).pipe(
            Effect.mapError((err) => new ProviderModelsFetchError({ message: err.message })),
            Effect.timeoutOrElse({
              duration: "20 seconds",
              orElse: () =>
                Effect.fail(new ProviderModelsFetchError({ message: serverMessages()("adapter.grokModelsTimeout") })),
            }),
          );
        });

        const listSkills = Effect.fn("GrokAdapter.listSkills")(function* (cwd: string) {
          const failed = (message: string) => new ProviderSkillsFailed({ provider: "grok", message });
          // Grok reports its commands in a notification after `session/new`.
          const commands = yield* Deferred.make<ReadonlyArray<ProviderSkill>>();
          return yield* withAcpProbe(
            startGrok,
            {
              ...probe,
              cwd,
              onNotification: (method, params) => {
                const skills = method === "session/update" ? grokSkills(params) : undefined;
                return skills === undefined ? Effect.void : Effect.asVoid(Deferred.succeed(commands, skills));
              },
            },
            () => Deferred.await(commands),
          ).pipe(
            Effect.mapError((err) => failed(err.message)),
            Effect.timeoutOrElse({
              duration: "20 seconds",
              orElse: () => Effect.fail(failed(serverMessages()("adapter.grokSkillsTimeout"))),
            }),
          );
        });

        const readUsage = runUsage.pipe(
          Effect.flatMap(grokUsageWindows),
          Effect.timeoutOrElse({
            duration: "30 seconds",
            orElse: () => Effect.fail(new UsageReadFailed({ message: serverMessages()("adapter.grokUsageTimeout") })),
          }),
          Effect.withSpan("GrokAdapter.readUsage"),
        );

        return GrokAdapter.of({
          kind: "grok",
          checkInstalled,
          startSession,
          sendTurn,
          steer,
          interrupt,
          respondToApproval,
          stopSession,
          setPermissionMode,
          setModel,
          setEffort,
          generateText,
          listModels,
          listSkills,
          readUsage,
        });
      }),
    );

  static readonly layer = ({ command }: { readonly command: string }) =>
    Layer.unwrap(
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const installed = findInstalled("grok", command);
        return GrokAdapter.layerWith(
          (input) =>
            installed.pipe(
              Effect.mapError(({ message }) => new AcpError({ message })),
              Effect.flatMap((found) => makeChildProcessTransport(spawner, found)(input)),
            ),
          Effect.asVoid(installed),
          installed.pipe(
            Effect.mapError(({ message }) => new UsageReadFailed({ message })),
            Effect.flatMap((found) => grokUsageCommand(spawner, found)),
          ),
        );
      }),
    );
}
