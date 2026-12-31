import type { UUID } from "node:crypto";
import {
  type ElicitationRequest,
  type ElicitationResult,
  getSessionInfo,
  getSessionMessages,
  query as sdkQuery,
  type ModelInfo,
  type Options,
  type PermissionMode as ClaudePermissionMode,
  type PermissionResult,
  type PermissionUpdate,
  type Query,
  type SDKMessage,
  type SDKTaskNotificationMessage,
  type SDKTaskStartedMessage,
  type SDKTaskUpdatedMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import {
  Array as Arr,
  type Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  FiberMap,
  Layer,
  Queue,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { serverMessages } from "../host/ServerLanguage";
import {
  ApprovalNotFound,
  type ApprovalOption,
  ProviderSkillsFailed,
  ThreadNotFound,
  TurnInProgress,
  type AppEvent,
  ContextUsage,
  type EffortLevel,
  isEffortLevel,
  type PermissionMode,
  type ProviderModel,
  type UsageLimitHit,
  type ProviderPermissionMode,
  type ProviderSkill,
  type UnavailableMcpServer,
} from "@hiramake/protocol";
import { MCP_SERVER_NAME, ownToolCall } from "@hiramake/protocol/artifact";
import { CO_AUTHOR, HRMK_INSTRUCTIONS, OWN_TOOLS } from "../cli/agentInstructions";
import { EventStore } from "../store/EventStore";
import { type ClaudeCli, makeClaudeCli } from "./ClaudeCli";
import {
  type ApprovalResponseInput,
  type GenerateTextInput,
  type ProviderAdapter,
  type ProviderModelCatalog,
  ProviderModelsFetchError,
  settleApproval,
  type StartSessionInput,
  textForAgent,
  TextGenerationFailed,
  textGenerationTimeout,
  type TurnInput,
  messageSent,
  UsageReadFailed,
} from "./ProviderAdapter";
import { claudeContextUsage } from "./claudeContext";
import { writeClaudeShellScript } from "./claudeShell";
import { claudeUsageWindows } from "./claudeUsage";
import {
  claudeRateLimitWindow,
  looksLikeUsageLimitError,
  parseResetTimestampFromError,
  unixTimestampIso,
} from "./usageLimit";
import { toElicitation } from "./elicitation";
import { sessionHistory } from "./sessionHistory";

class ClaudeStreamError extends Schema.TaggedError<ClaudeStreamError>()("ClaudeStreamError", {
  message: Schema.String,
}) {}

/** How a request ended: by the user, or because what asked for it is over. */
interface ApprovalAnswer extends ApprovalResponseInput {
  readonly withdrawn?: true;
}

type ApprovalRequest = Omit<
  Extract<AppEvent, { readonly _tag: "ApprovalRequested" }>,
  "_tag" | "threadId" | "requestId"
>;

interface Subagent {
  /** The call it was started with, which all that it says and does is told under. */
  readonly toolUseId: string;
  /** It works on by itself, so what its call gave back only says that it was started. */
  background: boolean;
}

interface Session {
  readonly threadId: string;
  /** What the SDK takes the user's messages from. */
  readonly input: Queue.Queue<SDKUserMessage, Cause.Done>;
  readonly query: Query;
  /** Asks for the context to be read. One that waits stands for all that come before it is done. */
  readonly contextReads: Queue.Queue<void, Cause.Done>;
  /** What was read last. */
  context: ContextUsage | null;
  turnId: string | null;
  /** The messages the turn was steered with that Claude has not taken in, by their uuids. */
  readonly unread: Set<string>;
  /** By the ids that Claude Code gives them. One that is over stays, as Claude can have it go on. */
  readonly subagents: Map<string, Subagent>;
  /** How Claude's last run in the turn ended. It goes on by itself once a subagent in the background is done. */
  lastRun: { readonly error: string | undefined; readonly totalCostUsd: number } | null;
  /** It says when it is idle. An older Claude Code does not, and is taken to be after each run. */
  tellsIdle: boolean;
  /** How long Claude has worked on the turn, but for what it does now. */
  durationMs: number;
  /** What the session has cost up to the last turn, of which the SDK only tells the total. Null when not known. */
  costUsd: number | null;
  interruptRequested: boolean;
  closed: boolean;
  /** What the next message tells a new session of the conversation, when the one to resume was gone. */
  history: string | null;
  readonly approvals: Map<string, Deferred.Deferred<ApprovalAnswer>>;
  /** What the thread was told is wrong with which MCP servers (`mcpProblem`). Null until the log was asked. */
  toldMcpServers: Map<string, string> | null;
  /** Structured rate limit rejection observed during the active turn, if any. */
  rejectedRateLimit: UsageLimitHit | null;
  /** Whether an assistant message in the active turn carried `error === "rate_limit"`. */
  rateLimited: boolean;
}

/** What Claude Code tells of a subagent's start and end, and of whether it is in the background. */
type SubagentMessage = SDKTaskStartedMessage | SDKTaskUpdatedMessage | SDKTaskNotificationMessage;

/** The SDK has no list of them to ask for. The names are those of Claude Code, the descriptions those of the SDK. */
const CLAUDE_MODES: Record<ClaudePermissionMode, Omit<ProviderPermissionMode, "id">> = {
  default: { name: "Manual", description: "Standard behavior, prompts for dangerous operations" },
  acceptEdits: { name: "Accept edits", description: "Auto-accept file edit operations" },
  auto: { name: "Auto", description: "Use a model classifier to approve/deny permission prompts" },
  plan: { name: "Plan", description: "Planning mode, no actual tool execution" },
  dontAsk: { name: "Don't ask", description: "Don't prompt for permissions, deny if not pre-approved" },
  bypassPermissions: { name: "Bypass permissions", description: "Bypass all permission checks" },
};
const permissionModes: ReadonlyArray<ProviderPermissionMode> = Object.entries(CLAUDE_MODES).map(([id, mode]) => ({
  id,
  ...mode,
}));
/** Claude refuses one it does not have. */
const toClaudeMode = (mode: PermissionMode) => mode as ClaudePermissionMode;
const isSameContext = Schema.toEquivalence(Schema.NullOr(ContextUsage));

/** How long the MCP servers have to connect before those that did not are left for the next turn to tell of. */
const MCP_CONNECT_SECONDS = 30;

/** The tools that change files, which an agent that only reads does without. */
const EDIT_TOOLS = ["Edit", "Write", "MultiEdit", "NotebookEdit"];

/** What is wrong with it, by which the thread is told only once. The words of an error may differ each time. */
const mcpProblem = ({ needsSignIn }: UnavailableMcpServer): string => (needsSignIn ? "sign-in" : "failed");

const firstLine = (text: string | undefined): string | null => text?.trim().split("\n")[0]?.slice(0, 300) || null;

/** Asks the SDK for a change, and fails with the reason it gives. */
const request = (call: () => Promise<unknown>): Effect.Effect<unknown, string> =>
  Effect.tryPromise({
    try: call,
    catch: (err) => (err instanceof Error ? err.message : String(err)),
  });

/**
 * For a Claude process that is no session of the user's: their settings can hold how to sign in, but their hooks and
 * MCP servers are not for it.
 */
const signInOnly = {
  strictMcpConfig: true,
  settingSources: ["user"],
  settings: { disableAllHooks: true },
  // The SDK's default, which it warns of if it is not named.
  settingsDelivery: "argv",
} satisfies Options;

/** A Claude Code for a `queryFn` that runs none. */
const unusedCli: ClaudeCli = { find: Effect.succeed("claude"), explain: Effect.succeed };

/**
 * Wraps the Claude Agent SDK. One long-lived query() per thread, fed through
 * streaming input so follow-up turns, interrupt() and permission prompts work.
 */
export class ClaudeAdapter extends Context.Service<ClaudeAdapter, ProviderAdapter>()(
  "hiramake/server/providers/ClaudeAdapter",
) {
  /**
   * `queryFn` is swappable so tests can run without credentials, `cli` so they need no Claude Code, and
   * `sessionExists` so they need no session files. Claude Code deletes a session `cleanupPeriodDays` (30 by
   * default) after its last use. `shellScript` is the file that Claude Code runs before each command.
   */
  static readonly layerWith = (
    queryFn: typeof sdkQuery,
    sessionExists: (sessionId: string) => Promise<boolean> = () => Promise.resolve(true),
    cli: ClaudeCli = unusedCli,
    shellScript?: string,
  ) =>
    Layer.effect(
      ClaudeAdapter,
      Effect.gen(function* () {
        const store = yield* EventStore;
        const fibers = yield* FiberMap.make<string>();
        const sessions = new Map<string, Session>();
        // The SDK calls canUseTool / abort listeners from outside Effect.
        const context = yield* Effect.context<EventStore>();
        const runPromise = Effect.runPromiseWith(context);
        const runFork = Effect.runForkWith(context);

        const emit = (event: AppEvent) => Effect.asVoid(store.append(event));

        const get = (threadId: string) => {
          const s = sessions.get(threadId);
          return s ? Effect.succeed(s) : Effect.fail(new ThreadNotFound({ threadId }));
        };

        const withdraw = (s: Session, requestId: string, message: string) =>
          settleApproval(store, s, requestId, { decision: "deny", message, withdrawn: true });

        const withdrawAll = (s: Session, message: string) =>
          Effect.forEach([...s.approvals.keys()], (id) => withdraw(s, id, message), { discard: true });

        /** Shows the user a request, and waits for what they say to it or until it is of no use any more. */
        const askUser = Effect.fnUntraced(function* (s: Session, signal: AbortSignal, request: ApprovalRequest) {
          if (signal.aborted) return { decision: "deny", message: "Aborted", withdrawn: true } satisfies ApprovalAnswer;
          const requestId = crypto.randomUUID();
          const deferred = yield* Deferred.make<ApprovalAnswer>();
          s.approvals.set(requestId, deferred);
          signal.addEventListener("abort", () => runFork(withdraw(s, requestId, "Aborted")), { once: true });
          yield* emit({ _tag: "ApprovalRequested", threadId: s.threadId, requestId, ...request });
          return yield* Deferred.await(deferred);
        });

        /** Called by the SDK only when the permission flow falls through to "ask the user". */
        const requestApproval = Effect.fnUntraced(function* (
          s: Session,
          toolName: string,
          input: Record<string, unknown>,
          signal: AbortSignal,
          reason: string | undefined,
          suggestions: ReadonlyArray<PermissionUpdate> | undefined,
        ) {
          const options = buildClaudeApprovalOptions(suggestions, toolName);
          const answer = yield* askUser(s, signal, {
            toolName,
            input,
            reason,
            ...(options !== undefined ? { options } : {}),
          });
          if (answer.decision === "allow") {
            const result: PermissionResult = {
              behavior: "allow",
              ...(toolName === "AskUserQuestion" && answer.answers !== undefined
                ? { updatedInput: { ...input, answers: answer.answers } }
                : {}),
              ...(answer.optionId === "allow_always" && suggestions && suggestions.length > 0
                ? { updatedPermissions: [...suggestions] }
                : {}),
            };
            return result;
          }
          return {
            behavior: "deny",
            message: answer.message ?? "The user denied this tool call.",
          } satisfies PermissionResult;
        });

        /**
         * Called by the SDK when an MCP server asks the user something, whatever the permission mode. Without an answer to
         * it Claude Code would tell the MCP server that the user declined.
         */
        const elicit = Effect.fnUntraced(function* (
          s: Session,
          request: ElicitationRequest,
          signal: AbortSignal,
        ): Effect.fn.Return<ElicitationResult> {
          const elicitation = toElicitation(request);
          if (elicitation === null) {
            const message = serverMessages()("adapter.elicitationUnsupported", { server: request.serverName });
            yield* emit({ _tag: "ProviderError", threadId: s.threadId, message });
            return { action: "cancel" };
          }
          const {
            decision,
            content = {},
            withdrawn,
          } = yield* askUser(s, signal, {
            toolName: elicitation.server,
            input: {},
            elicitation,
          });
          // Only the user declines.
          if (decision === "deny") return { action: withdrawn === true ? "cancel" : "decline" };
          if (elicitation.url !== null) return { action: "accept" };
          const values = Object.entries(content).map(([name, value]) => [
            name,
            Arr.isArray(value) ? [...value] : value,
          ]);
          return { action: "accept", content: Object.fromEntries(values) };
        });

        const finishTurn = Effect.fnUntraced(function* (
          s: Session,
          status: "completed" | "interrupted" | "error",
          extra: { error?: string | undefined; costUsd?: number | undefined; durationMs?: number } = {},
        ) {
          if (!s.turnId) return;
          const turnId = s.turnId;
          const observed = s.rejectedRateLimit;
          const rateLimited = s.rateLimited;
          s.turnId = null;
          s.unread.clear();
          s.interruptRequested = false;
          s.rejectedRateLimit = null;
          s.rateLimited = false;
          yield* withdrawAll(s, "Turn ended");
          const now = yield* Clock.currentTimeMillis;
          const usageLimit: UsageLimitHit | undefined =
            status !== "error"
              ? undefined
              : observed !== null
                ? {
                    window: observed.window,
                    resetsAt: observed.resetsAt ?? parseResetTimestampFromError(extra.error, now),
                  }
                : rateLimited || looksLikeUsageLimitError(extra.error)
                  ? { window: null, resetsAt: parseResetTimestampFromError(extra.error, now) }
                  : undefined;
          yield* emit({
            _tag: "TurnCompleted",
            threadId: s.threadId,
            turnId,
            status,
            ...extra,
            ...(usageLimit !== undefined ? { usageLimit } : {}),
          });
        });

        /** Ends the turn if nothing is left to do in it: no run, no subagent, and no message that is unread. */
        const endTurn = Effect.fnUntraced(function* (s: Session) {
          const { lastRun } = s;
          if (s.unread.size > 0 || (lastRun === null && !s.interruptRequested)) return;
          const error = lastRun?.error;
          const status = s.interruptRequested ? "interrupted" : error === undefined ? "completed" : "error";
          const costUsd = lastRun === null ? undefined : turnCost(s, lastRun.totalCostUsd);
          yield* finishTurn(s, status, { error, costUsd, durationMs: s.durationMs });
        });

        /** What a turn has cost, from the session's new total. */
        const turnCost = (s: Session, total: number): number | undefined => {
          // An error at the start or a crash can come without one.
          if (!total) return undefined;
          const before = s.costUsd;
          s.costUsd = total;
          // A resumed session goes on from a total that nothing has told.
          if (before === null) return undefined;
          // `/clear` starts over from zero.
          return total < before ? total : total - before;
        };

        const followSubagent = Effect.fnUntraced(function* (s: Session, msg: SubagentMessage) {
          const { threadId, turnId } = s;
          const known = s.subagents.get(msg.task_id);
          switch (msg.subtype) {
            case "task_started": {
              if (msg.task_type !== "local_agent" || msg.skip_transcript === true) return;
              if (known !== undefined) {
                // Claude wrote to one that was done. Its first call is over, and that of the message is another one.
                known.background = true;
                if (turnId === null) return;
                yield* emit({ _tag: "SubagentResumed", threadId, turnId, toolUseId: known.toolUseId });
              } else if (msg.tool_use_id !== undefined) {
                s.subagents.set(msg.task_id, {
                  toolUseId: msg.tool_use_id,
                  background: msg.is_backgrounded === true,
                });
              }
              return;
            }
            case "task_updated":
              if (known !== undefined && msg.patch.is_backgrounded === true) known.background = true;
              return;
            case "task_notification": {
              if (known === undefined || !known.background) return;
              known.background = false;
              // What the user interrupts ends with the turn.
              if (turnId === null || (msg.status === "stopped" && s.interruptRequested)) return;
              yield* emit({
                _tag: "ToolCompleted",
                threadId,
                turnId,
                toolUseId: known.toolUseId,
                isError: msg.status !== "completed",
                output: msg.summary,
              });
              return;
            }
          }
        });

        /** Whether what the call gave back only says that a subagent was started. */
        const startedInBackground = (s: Session, toolUseId: string): boolean =>
          [...s.subagents.values()].some((subagent) => subagent.background && subagent.toolUseId === toolUseId);

        const interruptQuery = (s: Session) => Effect.ignore(Effect.tryPromise(() => s.query.interrupt()));

        /** Everything Claude-specific about the event shapes lives here. */
        const handle = Effect.fnUntraced(function* (s: Session, msg: SDKMessage) {
          const { threadId } = s;
          const parentToolUseId =
            "parent_tool_use_id" in msg && typeof msg.parent_tool_use_id === "string"
              ? msg.parent_tool_use_id
              : undefined;
          const parentField = parentToolUseId !== undefined ? { parentToolUseId } : {};

          switch (msg.type) {
            case "system": {
              if (
                msg.subtype === "task_started" ||
                msg.subtype === "task_updated" ||
                msg.subtype === "task_notification"
              ) {
                yield* followSubagent(s, msg);
              } else if (msg.subtype === "compact_boundary") {
                const { pre_tokens, post_tokens } = msg.compact_metadata;
                yield* emit({
                  _tag: "ContextCompacted",
                  threadId,
                  beforeTokens: pre_tokens,
                  afterTokens: post_tokens ?? null,
                });
                readContext(s);
              } else if (msg.subtype === "status") {
                if (msg.compact_result !== "failed") return;
                const reason = msg.compact_error === undefined ? "" : `: ${msg.compact_error}`;
                yield* emit({
                  _tag: "ProviderError",
                  threadId,
                  message: serverMessages()("adapter.claudeCompactFailed", { reason }),
                });
              } else if (msg.subtype === "api_retry") {
                if (msg.usage_limit !== undefined) {
                  s.rejectedRateLimit = {
                    window: claudeRateLimitWindow(msg.usage_limit.rate_limit_type),
                    resetsAt: unixTimestampIso(msg.usage_limit.resets_at),
                  };
                }
              } else if (msg.subtype === "session_state_changed") {
                s.tellsIdle = true;
                if (msg.state === "idle") yield* endTurn(s);
              } else if (msg.subtype === "init") {
                // Claude goes on, so the run that failed was not the end.
                if (s.lastRun?.error !== undefined && !s.interruptRequested) {
                  yield* emit({ _tag: "ProviderError", threadId, message: s.lastRun.error });
                }
                s.lastRun = null;
                yield* emit({
                  _tag: "SessionReady",
                  threadId,
                  model: msg.model,
                  providerSessionId: msg.session_id,
                  permissionMode: msg.permissionMode,
                });
                yield* FiberMap.run(fibers, `${threadId}:mcp`)(checkMcpServers(s));
                // An interrupt leaves what is unread, with which Claude has now gone on.
                if (s.interruptRequested && s.unread.size > 0) runFork(interruptQuery(s));
              }
              return;
            }
            case "stream_event": {
              const ev = msg.event;
              // A subagent has a context of its own.
              if (ev.type === "message_stop" && parentToolUseId === undefined) readContext(s);
              if (!s.turnId) return;
              if (ev.type === "content_block_start" && isThought(ev.content_block)) {
                // Tells that Claude thinks. What follows may be without text, with only an estimate of the tokens.
                yield* emit({ _tag: "ThinkingDelta", threadId, turnId: s.turnId, text: "", ...parentField });
              }
              if (ev.type !== "content_block_delta") return;
              if (ev.delta.type === "text_delta") {
                yield* emit({ _tag: "MessageDelta", threadId, turnId: s.turnId, text: ev.delta.text, ...parentField });
              } else if (ev.delta.type === "thinking_delta" && ev.delta.thinking !== "") {
                yield* emit({
                  _tag: "ThinkingDelta",
                  threadId,
                  turnId: s.turnId,
                  text: ev.delta.thinking,
                  ...parentField,
                });
              }
              return;
            }
            case "rate_limit_event": {
              const { status, isUsingOverage, overageInUse, overageStatus, rateLimitType, resetsAt } =
                msg.rate_limit_info;
              const continuingOnOverage =
                isUsingOverage === true || overageInUse === true || overageStatus === "allowed";
              if (status === "rejected" && !continuingOnOverage) {
                s.rejectedRateLimit = {
                  window: claudeRateLimitWindow(rateLimitType),
                  resetsAt: unixTimestampIso(resetsAt),
                };
              } else if (status === "allowed" || status === "allowed_warning" || continuingOnOverage) {
                s.rejectedRateLimit = null;
                s.rateLimited = false;
              }
              return;
            }
            case "assistant": {
              if (!s.turnId) return;
              if (parentToolUseId === undefined) {
                if (msg.error === "rate_limit") {
                  s.rateLimited = true;
                } else if (msg.error === undefined) {
                  s.rejectedRateLimit = null;
                  s.rateLimited = false;
                }
              }
              for (const block of msg.message.content) {
                if (block.type === "text") {
                  yield* emit({
                    _tag: "MessageCompleted",
                    threadId,
                    turnId: s.turnId,
                    text: block.text,
                    ...parentField,
                  });
                } else if (isThought(block)) {
                  yield* emit({
                    _tag: "ThinkingCompleted",
                    threadId,
                    turnId: s.turnId,
                    text: block.type === "thinking" ? block.thinking : "",
                    ...parentField,
                  });
                } else if (block.type === "tool_use") {
                  yield* emit({
                    _tag: "ToolStarted",
                    threadId,
                    turnId: s.turnId,
                    toolUseId: block.id,
                    name: block.name,
                    input: block.input,
                    ...parentField,
                  });
                }
              }
              return;
            }
            case "user": {
              const content = msg.message.content;
              if (!s.turnId || typeof content === "string") return;
              for (const block of content) {
                if (block.type !== "tool_result" || startedInBackground(s, block.tool_use_id)) continue;
                yield* emit({
                  _tag: "ToolCompleted",
                  threadId,
                  turnId: s.turnId,
                  toolUseId: block.tool_use_id,
                  isError: block.is_error ?? false,
                  output: toolResultText(block.content),
                  ...parentField,
                });
              }
              return;
            }
            case "result": {
              readContext(s);
              const error =
                msg.subtype !== "success"
                  ? msg.errors.join("\n") || msg.subtype
                  : msg.is_error
                    ? msg.result
                    : undefined;
              s.durationMs += msg.duration_ms;
              // An older Claude Code does not say what it has read.
              if (msg.user_message_uuids === undefined) s.unread.clear();
              else msg.user_message_uuids.forEach((uuid) => s.unread.delete(uuid));
              // Claude takes a message in between two tool calls. One that came after the last it goes on with by
              // itself, which to the user is still the turn they steered.
              if (s.unread.size > 0) {
                if (error !== undefined && !s.interruptRequested) {
                  yield* emit({ _tag: "ProviderError", threadId, message: error });
                }
                return;
              }
              s.lastRun = { error, totalCostUsd: msg.total_cost_usd };
              // Subagents in the background may still be at work, and Claude goes on once they are done.
              if (!s.tellsIdle) yield* endTurn(s);
              return;
            }
          }
        });

        const consume = (s: Session, onUnexpectedExit: () => Effect.Effect<void>) => {
          const ended = Effect.fnUntraced(function* (message: string) {
            yield* finishTurn(s, "error", { error: message });
            close(s);
            sessions.delete(s.threadId);
            yield* onUnexpectedExit();
          });
          return Stream.fromAsyncIterable(s.query, (e) => new ClaudeStreamError({ message: String(e) })).pipe(
            Stream.runForEach((msg) => handle(s, msg)),
            Effect.matchEffect({
              onSuccess: () => (s.closed ? Effect.void : ended(serverMessages()("adapter.claudeSessionEnded"))),
              onFailure: (err) =>
                s.closed
                  ? Effect.void
                  : cli.explain(err.message).pipe(
                      Effect.tap((message) => emit({ _tag: "ProviderError", threadId: s.threadId, message })),
                      Effect.flatMap(ended),
                    ),
            }),
          );
        };

        const readContext = (s: Session) => {
          Queue.offerUnsafe(s.contextReads, undefined);
        };

        /** Tells what the thread takes of the context whenever that was asked for and is not as before. */
        const followContext = (s: Session) =>
          Stream.fromQueue(s.contextReads).pipe(
            Stream.runForEach(() =>
              Effect.gen(function* () {
                // Without the details, which would each be counted by a request to the API.
                const context = yield* Effect.tryPromise(async () =>
                  claudeContextUsage(await s.query.getContextUsage({ detail: "summary" })),
                );
                if (s.closed || context.usedTokens === 0 || isSameContext(s.context, context)) return;
                s.context = context;
                yield* emit({ _tag: "ContextUpdated", threadId: s.threadId, context });
                // Nothing depends on it, and an older Claude Code can't tell.
              }).pipe(Effect.timeout("10 seconds"), Effect.ignore),
            ),
          );

        /** What the thread was told of MCP servers in earlier sessions. */
        const toldMcpServers = (threadId: string) =>
          Effect.map(
            store.threadEvents(threadId, 0),
            (events) =>
              new Map(
                events.flatMap(({ event }) =>
                  event._tag === "McpServersUnavailable"
                    ? event.servers.map((server) => [server.name, mcpProblem(server)] as const)
                    : [],
                ),
              ),
          );

        /** Tells the thread of the MCP servers that its agent has to do without, but not again of the same. */
        const checkMcpServers = (s: Session) =>
          Effect.gen(function* () {
            // Claude Code goes on while it connects to them.
            const statuses = yield* Effect.tryPromise(() => s.query.mcpServerStatus()).pipe(
              Effect.repeat({
                until: (servers) => servers.every(({ status }) => status !== "pending"),
                schedule: Schedule.spaced("1 second"),
                times: MCP_CONNECT_SECONDS,
              }),
            );
            if (s.closed) return;
            for (const { name, status } of statuses) {
              if (status === "connected") s.toldMcpServers?.delete(name);
            }
            const unavailable = statuses.flatMap(({ name, status, error }): ReadonlyArray<UnavailableMcpServer> =>
              status === "failed" || status === "needs-auth"
                ? [{ name, needsSignIn: status === "needs-auth", error: firstLine(error) }]
                : [],
            );
            if (unavailable.length === 0) return;
            const told = (s.toldMcpServers ??= yield* toldMcpServers(s.threadId));
            const servers = unavailable.filter((server) => told.get(server.name) !== mcpProblem(server));
            if (!Arr.isArrayNonEmpty(servers)) return;
            yield* emit({ _tag: "McpServersUnavailable", threadId: s.threadId, servers });
            for (const server of servers) told.set(server.name, mcpProblem(server));
            // Nothing depends on it, and an older Claude Code can't tell.
          }).pipe(Effect.ignore);

        const close = (s: Session) => {
          s.closed = true;
          Queue.endUnsafe(s.contextReads);
          Queue.endUnsafe(s.input);
          s.query.close();
        };
        // Runs before FiberMap's own finalizer (LIFO): kill the CLI processes first.
        yield* Effect.addFinalizer(() => Effect.sync(() => sessions.forEach(close)));

        const startSession = Effect.fn("ClaudeAdapter.startSession")(function* ({
          threadId,
          cwd,
          model,
          effort,
          permissionMode,
          resumeSessionId,
          rebuild = false,
          attachmentsDirectory,
          environment,
          mcp,
          project,
          onUnexpectedExit,
        }: StartSessionInput) {
          // If that can't be told, resuming it says what is wrong.
          const lost =
            rebuild ||
            (resumeSessionId !== undefined &&
              !(yield* Effect.tryPromise(() => sessionExists(resumeSessionId)).pipe(Effect.orElseSucceed(() => true))));
          const history = lost ? sessionHistory(yield* store.threadEvents(threadId, 0)) : null;
          // It was there for `checkInstalled`. If it has gone since, the SDK says that there is nothing at this path.
          const executable = yield* cli.find.pipe(Effect.orElseSucceed(() => "claude"));
          const { coAuthor } = (yield* store.workspace).settings;
          const input = yield* Queue.unbounded<SDKUserMessage, Cause.Done>();
          const query = queryFn({
            prompt: Stream.toAsyncIterable(Stream.fromQueue(input)),
            options: {
              pathToClaudeCodeExecutable: executable,
              cwd,
              additionalDirectories: [attachmentsDirectory, ...(project?.directories ?? [])],
              // Newer models get no tools to keep a plan with, unless asked for; the page shows what they put in it.
              // The session's state tells when a turn is over, which its result does not with subagents in the background.
              // A reply comes in pieces of a few characters, each an event to store, to send and to draw. Claude Code
              // holds them for up to 100 ms and joins them, which the page lets come in just as evenly.
              env: {
                CLAUDE_CODE_ENABLE_TODO_TOOLS: "1",
                CLAUDE_CODE_STREAM_EVENT_HOLD_MS: "100",
                ...process.env,
                CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1",
                ...(shellScript === undefined ? {} : { CLAUDE_ENV_FILE: shellScript }),
                ...environment,
              },
              // A plain string would take the place of all that Claude Code tells its agent.
              systemPrompt: {
                type: "preset",
                preset: "claude_code",
                append: [HRMK_INSTRUCTIONS, ...(project === undefined ? [] : [project.instructions])].join("\n\n"),
              },
              // Claude Code would name Claude by itself.
              settings: { attribution: { commit: coAuthor ? CO_AUTHOR : "" } },
              // Over stdin it would take a newer Claude Code than the user may have.
              settingsDelivery: "argv",
              mcpServers: {
                [MCP_SERVER_NAME]: {
                  type: "http",
                  url: mcp.url,
                  headers: { Authorization: mcp.authorization },
                  // There are only a few tools, which Claude would seldom look for.
                  alwaysLoad: true,
                },
              },
              allowedTools: OWN_TOOLS.map(ownToolCall),
              ...(project?.readOnly === true ? { disallowedTools: EDIT_TOOLS } : {}),
              ...(model ? { model } : {}),
              ...(effort ? { effort } : {}),
              ...(permissionMode ? { permissionMode: toClaudeMode(permissionMode) } : {}),
              allowDangerouslySkipPermissions: true,
              // Claude rejects setting both `resume` and `sessionId` (without `forkSession`).
              ...(lost
                ? { sessionId: crypto.randomUUID() }
                : resumeSessionId
                  ? { resume: resumeSessionId }
                  : { sessionId: threadId }),
              includePartialMessages: true,
              forwardSubagentText: true,
              canUseTool: (toolName, toolInput, { signal, decisionReason, suggestions }) =>
                runPromise(requestApproval(s, toolName, toolInput, signal, decisionReason, suggestions)),
              onElicitation: (request, { signal }) => runPromise(elicit(s, request, signal)),
            },
          });
          const s: Session = {
            threadId,
            input,
            query,
            contextReads: yield* Queue.sliding<void, Cause.Done>(1),
            context: null,
            turnId: null,
            unread: new Set(),
            subagents: new Map(),
            lastRun: null,
            tellsIdle: false,
            durationMs: 0,
            costUsd: resumeSessionId === undefined || lost ? 0 : null,
            interruptRequested: false,
            closed: false,
            history,
            approvals: new Map(),
            toldMcpServers: null,
            rejectedRateLimit: null,
            rateLimited: false,
          };
          sessions.set(threadId, s);
          yield* FiberMap.run(fibers, threadId)(consume(s, onUnexpectedExit));
          yield* FiberMap.run(fibers, `${threadId}:context`)(followContext(s));
        });

        const push = (s: Session, input: TurnInput, uuid: UUID, history: string | null) =>
          Queue.offerUnsafe(s.input, {
            type: "user",
            message: { role: "user", content: messageContent(input, history) },
            parent_tool_use_id: null,
            uuid,
          });

        const sendTurn = Effect.fn("ClaudeAdapter.sendTurn")(function* (threadId: string, input: TurnInput) {
          const s = yield* get(threadId);
          if (s.turnId) return yield* new TurnInProgress({ threadId });
          const turnId = crypto.randomUUID();
          s.turnId = turnId;
          s.lastRun = null;
          s.durationMs = 0;
          s.interruptRequested = false;
          s.rejectedRateLimit = null;
          s.rateLimited = false;
          yield* emit(messageSent("TurnStarted", threadId, turnId, input));
          const { history } = s;
          s.history = null;
          if (history !== null) yield* emit({ _tag: "SessionRebuilt", threadId });
          push(s, input, crypto.randomUUID(), history);
          return { turnId };
        });

        const steer = Effect.fn("ClaudeAdapter.steer")(function* (threadId: string, input: TurnInput) {
          const s = yield* get(threadId);
          if (!s.turnId) return false;
          const uuid = crypto.randomUUID();
          // From here on the turn waits for it.
          s.unread.add(uuid);
          yield* emit(messageSent("TurnSteered", threadId, s.turnId, input));
          if (!s.closed) push(s, input, uuid, null);
          return true;
        });

        const interrupt = Effect.fn("ClaudeAdapter.interrupt")(function* (threadId: string) {
          const s = yield* get(threadId);
          if (!s.turnId) return;
          s.interruptRequested = true;
          yield* withdrawAll(s, "Interrupted by user");
          yield* interruptQuery(s);
        });

        const respondToApproval = Effect.fn("ClaudeAdapter.respondToApproval")(function* (
          threadId: string,
          requestId: string,
          response: ApprovalResponseInput,
        ) {
          const s = yield* get(threadId);
          const found = yield* settleApproval(store, s, requestId, response);
          if (!found) return yield* new ApprovalNotFound({ requestId });
        });

        const stopSession = Effect.fn("ClaudeAdapter.stopSession")(function* (threadId: string) {
          const s = yield* get(threadId);
          yield* withdrawAll(s, "Session stopped");
          yield* finishTurn(s, "interrupted");
          close(s);
          yield* FiberMap.remove(fibers, threadId);
          sessions.delete(threadId);
        });

        const setPermissionMode = Effect.fn("ClaudeAdapter.setPermissionMode")(function* (
          threadId: string,
          permissionMode: PermissionMode,
        ) {
          const s = yield* get(threadId);
          yield* request(() => s.query.setPermissionMode(toClaudeMode(permissionMode))).pipe(
            Effect.matchEffect({
              onSuccess: () => emit({ _tag: "PermissionModeChanged", threadId, permissionMode }),
              onFailure: (reason) =>
                emit({
                  _tag: "ProviderError",
                  threadId,
                  message: serverMessages()("adapter.claudePermissionFailed", { reason }),
                }),
            }),
          );
        });

        const setModel = Effect.fn("ClaudeAdapter.setModel")(function* (threadId: string, model: string) {
          const s = yield* get(threadId);
          if (s.turnId !== null) return yield* new TurnInProgress({ threadId });
          yield* request(() => s.query.setModel(model)).pipe(
            Effect.matchEffect({
              // Another model may take more, or less.
              onSuccess: () =>
                emit({ _tag: "ModelChanged", threadId, model }).pipe(
                  Effect.tap(() => Effect.sync(() => readContext(s))),
                ),
              onFailure: (reason) =>
                emit({
                  _tag: "ProviderError",
                  threadId,
                  message: serverMessages()("adapter.claudeModelFailed", { reason }),
                }),
            }),
          );
        });

        const setEffort = Effect.fn("ClaudeAdapter.setEffort")(function* (threadId: string, effort: EffortLevel) {
          const s = yield* get(threadId);
          if (s.turnId !== null) return yield* new TurnInProgress({ threadId });
          yield* request(() => s.query.applyFlagSettings({ effortLevel: effort })).pipe(
            Effect.matchEffect({
              onSuccess: () => emit({ _tag: "EffortChanged", threadId, effort }),
              onFailure: (reason) =>
                emit({
                  _tag: "ProviderError",
                  threadId,
                  message: serverMessages()("adapter.claudeEffortFailed", { reason }),
                }),
            }),
          );
        });

        /** Has a failure also say so if it may be for an old Claude Code. */
        const explained =
          <Failed>(failed: (message: string) => Failed) =>
          <A, E extends { readonly message: string }, R>(self: Effect.Effect<A, E, R>) =>
            Effect.catch(self, ({ message }) => Effect.flatMap(cli.explain(message), (m) => Effect.fail(failed(m))));

        const generateText = Effect.fn("ClaudeAdapter.generateText")(
          function* ({ cwd, model, effort, prompt }: GenerateTextInput) {
            const executable = yield* cli.find;
            return yield* Effect.acquireUseRelease(
              Effect.sync(() =>
                queryFn({
                  prompt,
                  options: {
                    pathToClaudeCodeExecutable: executable,
                    cwd,
                    ...(model ? { model } : {}),
                    ...(effort ? { effort } : {}),
                    maxTurns: 1,
                    persistSession: false,
                    // Nobody sees it, but a session without one has the model make one up, in a request of its own.
                    title: "hiramake",
                    tools: [],
                    ...signInOnly,
                  },
                }),
              ),
              (query) =>
                Effect.tryPromise({
                  try: async () => {
                    for await (const msg of query) {
                      if (msg.type !== "result") continue;
                      if (msg.subtype === "success" && !msg.is_error) return msg.result;
                      throw new Error(msg.subtype === "success" ? msg.result : msg.errors.join("\n") || msg.subtype);
                    }
                    throw new Error(serverMessages()("adapter.claudeNoResponse"));
                  },
                  catch: (err) => new TextGenerationFailed({ message: String(err) }),
                }),
              (query) => Effect.sync(() => query.close()),
            );
          },
          explained((message) => new TextGenerationFailed({ message })),
          Effect.timeoutOrElse({
            duration: textGenerationTimeout,
            orElse: () => Effect.fail(new TextGenerationFailed({ message: serverMessages()("adapter.claudeTimeout") })),
          }),
        );

        /** Asks a Claude process that gets no prompt, so it saves no session and costs nothing. */
        const withProbe = <A, E extends { readonly message: string }>(
          cwd: string,
          what: () => string,
          failed: (message: string) => E,
          ask: (query: Query) => Promise<A>,
          options: Options = {},
        ) =>
          Effect.flatMap(cli.find, (executable) =>
            Effect.acquireUseRelease(
              Effect.gen(function* () {
                const input = yield* Queue.unbounded<SDKUserMessage, Cause.Done>();
                const query = queryFn({
                  prompt: Stream.toAsyncIterable(Stream.fromQueue(input)),
                  options: { ...options, pathToClaudeCodeExecutable: executable, cwd, persistSession: false },
                });
                return { input, query };
              }),
              ({ query }) =>
                Effect.tryPromise({
                  try: () => ask(query),
                  catch: (err) =>
                    failed(serverMessages()("adapter.claudeFetchFailed", { what: what(), error: String(err) })),
                }),
              ({ input, query }) =>
                Effect.sync(() => {
                  Queue.endUnsafe(input);
                  query.close();
                }),
            ),
          ).pipe(
            explained(failed),
            Effect.timeoutOrElse({
              duration: "15 seconds",
              orElse: () => Effect.fail(failed(serverMessages()("adapter.claudeFetchTimeout", { what: what() }))),
            }),
          );

        const listModels = Effect.fn("ClaudeAdapter.listModels")(function* () {
          for (const s of sessions.values()) {
            if (s.closed) continue;
            const existing = yield* Effect.tryPromise({
              try: () => s.query.supportedModels(),
              catch: (err) => new ProviderModelsFetchError({ message: String(err) }),
              // It waits for the session to have started. One that hangs must not keep the others from being asked.
            }).pipe(Effect.timeout("5 seconds"), Effect.option);
            if (existing._tag === "Some") {
              return mapClaudeModels(existing.value);
            }
          }

          const raw = yield* withProbe(
            process.cwd(),
            () => serverMessages()("adapter.whatModels"),
            (message) => new ProviderModelsFetchError({ message }),
            (query) => query.supportedModels(),
            signInOnly,
          );
          return mapClaudeModels(raw);
        });

        const listSkills = Effect.fn("ClaudeAdapter.listSkills")(function* (cwd: string) {
          // `reloadSkills` tells skills from commands such as /clear but includes those only Claude
          // may run, which `supportedCommands` leaves out.
          const { commands, skills } = yield* withProbe(
            cwd,
            () => serverMessages()("adapter.whatSkills"),
            (message) => new ProviderSkillsFailed({ provider: "claude", message }),
            async (query) => ({
              commands: await query.supportedCommands(),
              skills: (await query.reloadSkills()).skills,
            }),
          );
          const runnable = new Set(commands.map((c) => c.name));
          // `delete` also drops a later skill with the same name, which `/name` would not run.
          return skills
            .filter((s) => runnable.delete(s.name))
            .map((s): ProviderSkill => ({
              name: s.name,
              description: s.description,
              builtin: s.builtin === true,
            }));
        });

        const usageFailed = (message: string) => new UsageReadFailed({ message });
        const askUsage = (query: Query) =>
          query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
        const probeUsage = withProbe(
          process.cwd(),
          () => serverMessages()("adapter.whatUsage"),
          usageFailed,
          askUsage,
          signInOnly,
        );
        const readUsage = Effect.gen(function* () {
          // Reuse a running Claude process when one is open rather than spawning another.
          const open = [...sessions.values()].filter((s) => !s.closed);
          const existing = open.find((s) => s.turnId === null) ?? open[0];
          const raw =
            existing !== undefined
              ? yield* Effect.tryPromise({
                  try: () => askUsage(existing.query),
                  catch: (err) => usageFailed(serverMessages()("adapter.claudeUsageFailed", { error: String(err) })),
                }).pipe(
                  explained(usageFailed),
                  Effect.timeoutOrElse({
                    duration: "15 seconds",
                    orElse: () => Effect.fail(usageFailed(serverMessages()("adapter.claudeUsageTimeout"))),
                  }),
                  Effect.catchIf(
                    () => existing.closed,
                    () => probeUsage,
                  ),
                )
              : yield* probeUsage;
          return yield* claudeUsageWindows(raw).pipe(explained(usageFailed));
        }).pipe(Effect.withSpan("ClaudeAdapter.readUsage"));

        return ClaudeAdapter.of({
          kind: "claude",
          checkInstalled: Effect.asVoid(cli.find),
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

  /**
   * `command` is the user's Claude Code: `claude` on the PATH unless it is given. `stateDir` is where hiramake has its
   * data, and has to exist.
   */
  static readonly layer = (options: { readonly command?: string; readonly stateDir: string }) =>
    Layer.unwrap(
      writeClaudeShellScript(options.stateDir).pipe(
        Effect.orDie,
        Effect.map((shellScript) =>
          ClaudeAdapter.layerWith(sdkQuery, claudeSessionExists, makeClaudeCli(options.command), shellScript),
        ),
      ),
    );
}

/** `getSessionInfo` also has nothing to say about a session it finds no summary in. */
async function claudeSessionExists(sessionId: string): Promise<boolean> {
  return (
    (await getSessionInfo(sessionId)) !== undefined || (await getSessionMessages(sessionId, { limit: 1 })).length > 0
  );
}

function mapClaudeModels(raw: ReadonlyArray<ModelInfo>): ProviderModelCatalog {
  const models: Array<ProviderModel> = raw.map((m) => {
    const supportedEfforts =
      m.supportsEffort === true && Array.isArray(m.supportedEffortLevels)
        ? m.supportedEffortLevels.filter(isEffortLevel)
        : undefined;
    return {
      id: m.value,
      // "Default (recommended)" there.
      name: m.value === "default" ? "CLI default" : m.displayName,
      ...(m.description ? { description: m.description } : {}),
      ...(m.resolvedModel ? { resolvedModel: m.resolvedModel } : {}),
      ...(supportedEfforts && supportedEfforts.length > 0 ? { supportedEfforts } : {}),
    };
  });
  const defaultModelId = models.find((m) => m.id === "default")?.id ?? models[0]?.id ?? null;
  return { permissionModes, models, defaultModelId, defaultEffort: null };
}

/**
 * A message with files. Claude Code attaches what `@"path"` names, except images too large to send; an
 * image block it scales down. Its path goes along, so Claude can also copy the file or work on it.
 * The text comes last: Claude Code looks for a skill at the start of the last block.
 */
function messageContent(input: TurnInput, history: string | null): SDKUserMessage["message"]["content"] {
  const { files } = input;
  const text = textForAgent(input);
  const earlier = history === null ? [] : [{ type: "text" as const, text: history }];
  if (files.length === 0) return history === null ? text : [...earlier, { type: "text", text }];
  const images = files.flatMap(({ attachment, imageData }) =>
    imageData === null
      ? []
      : [
          {
            type: "image" as const,
            source: {
              type: "base64" as const,
              media_type: attachment.mimeType as "image/png" | "image/jpeg" | "image/gif" | "image/webp",
              data: imageData,
            },
          },
        ],
  );
  const paths = files.map(({ path, imageData }) => (imageData === null ? `@"${path}"` : `[Attached image: ${path}]`));
  return [...earlier, ...images, { type: "text", text: [...(text === "" ? [] : [text, ""]), ...paths].join("\n") }];
}

/** A thought. One that was withheld for safety is of a type of its own, and has nothing to read. */
const isThought = <Block extends { readonly type: string }>(
  block: Block,
): block is Extract<Block, { readonly type: "thinking" | "redacted_thinking" }> =>
  block.type === "thinking" || block.type === "redacted_thinking";

type ToolResult = Extract<
  Exclude<SDKUserMessage["message"]["content"], string>[number],
  { readonly type: "tool_result" }
>;

const toolResultText = (content: ToolResult["content"]): string =>
  Array.isArray(content)
    ? content.map((part) => (part.type === "text" ? part.text : `[${part.type}]`)).join("\n")
    : (content ?? "");

function buildClaudeApprovalOptions(
  suggestions: ReadonlyArray<PermissionUpdate> | undefined,
  toolName: string,
): ReadonlyArray<ApprovalOption> | undefined {
  if (toolName === "AskUserQuestion" || !suggestions || suggestions.length === 0) {
    return undefined;
  }

  const t = serverMessages();
  let allowAlwaysLabel = t("approval.allowAlways");
  if (suggestions.every((u) => u.destination === "session")) {
    allowAlwaysLabel = t("approval.allowSession");
  } else if (suggestions.length === 1 && suggestions[0]?.type === "setMode") {
    allowAlwaysLabel = t("approval.allowMode", { mode: suggestions[0].mode });
  }

  const parts: Array<string> = [];
  for (const u of suggestions) {
    if (u.type === "addRules" || u.type === "replaceRules") {
      const rules = u.rules
        .map((r) =>
          r.ruleContent !== undefined && r.ruleContent !== "" ? `${r.toolName}(${r.ruleContent})` : r.toolName,
        )
        .join(", ");
      if (rules !== "") parts.push(rules);
    } else if (u.type === "setMode") {
      parts.push(t("approval.switchMode", { mode: u.mode }));
    } else if (u.type === "addDirectories" && u.directories.length > 0) {
      parts.push(t("approval.addDirectories", { directories: u.directories.join(", ") }));
    }
  }
  const description = parts.length > 0 ? parts.join("; ") : undefined;

  return [
    { id: "allow_once", label: t("approval.allowOnce"), kind: "allow_once" },
    {
      id: "allow_always",
      label: allowAlwaysLabel,
      kind: "allow_always",
      ...(description !== undefined ? { description } : {}),
    },
    { id: "deny", label: t("approval.rejectOnce"), kind: "reject_once" },
  ];
}
