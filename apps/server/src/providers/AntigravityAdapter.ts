import { pathToFileURL } from "node:url";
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
import { serverMessages } from "../host/ServerLanguage";
import {
  ApprovalNotFound,
  type ApprovalOption,
  type ApprovalOptionKind,
  clampEffort,
  type EffortLevel,
  EffortLevels,
  isEffortLevel,
  parseFileMentions,
  ProviderSkillsFailed,
  SKIP_PERMISSIONS,
  ThreadNotFound,
  TurnInProgress,
  type AppEvent,
  type ContextUsage,
  type Decision,
  type PermissionMode,
  type ProviderModel,
  type ProviderSkill,
  type UsageLimitHit,
} from "@hiramake/protocol";
import { MCP_SERVER_NAME, ownToolCall } from "@hiramake/protocol/artifact";
import type { McpAccess } from "../cli/CliAccess";
import { CO_AUTHOR_INSTRUCTIONS, HRMK_INSTRUCTIONS, OWN_TOOLS } from "../cli/agentInstructions";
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
  type ApprovalResponseInput,
  type GenerateTextInput,
  type ProviderAdapter,
  type ProviderModelCatalog,
  ProviderModelsFetchError,
  settleApproval,
  textForAgent,
  type StartSessionInput,
  TextGenerationFailed,
  textGenerationTimeout,
  type TurnInput,
  messageSent,
  UsageReadFailed,
} from "./ProviderAdapter";
import type { CommandOutput } from "../host/collectOutput";
import { currentAcpMode, parseAcpModes } from "./antigravityModes";
import {
  type AntigravitySubagents,
  antigravityConversations,
  INVOKE_SUBAGENT,
  makeAntigravitySubagents,
} from "./antigravitySubagents";
import { antigravityUsageWindows, usageCommand } from "./antigravityUsage";
import { looksLikeUsageLimitError, parseResetTimestampFromError } from "./usageLimit";
import { findInstalled } from "./installed";
import { sessionHistory } from "./sessionHistory";

interface ApprovalAnswer {
  readonly decision: Decision;
  readonly optionId?: string | undefined;
  readonly cancelled: boolean;
}

interface ReadySession {
  readonly conn: AcpConnection;
  readonly sessionId: string;
}

interface Session {
  readonly threadId: string;
  readonly cwd: string;
  readonly attachmentsDirectory: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly mcp: McpAccess;
  readonly project: ProjectSession | undefined;
  readonly scope: Scope.Closeable;
  readonly modeLock: Semaphore.Semaphore;
  readonly onUnexpectedExit: () => Effect.Effect<void>;
  ready: Deferred.Deferred<ReadySession, AcpError>;
  connScope: Scope.Closeable | undefined;
  conn: AcpConnection | undefined;
  acpSessionId: string | undefined;
  generation: number;
  activeModel: string | undefined;
  activeEffort: EffortLevel | undefined;
  supportsConfigOptions: boolean;
  /** The agent takes images in a prompt, rather than only links to them. */
  supportsImages: boolean;
  skipsPermissions: boolean;
  turnId: string | null;
  turnStartedAt: number;
  /** The turn's prompts that the agent has yet to answer. */
  openPrompts: number;
  /** Held until a prompt is sent, so that they go out in their order. */
  readonly promptLock: Semaphore.Semaphore;
  interruptRequested: boolean;
  closed: boolean;
  initialized: boolean;
  currentPermissionMode: PermissionMode | undefined;
  /** What the agent told last of the context. */
  context: ContextUsage | null;
  /** What the next message tells a new session of the conversation, when the one to resume was gone. */
  history: string | null;
  /** The next message is the first of its session, and tells it of `hrmk`: ACP has no system prompt. */
  isNew: boolean;
  pendingMessage: string;
  pendingThinking: string;
  readonly startedTools: Set<string>;
  readonly completedTools: Set<string>;
  readonly subagents: AntigravitySubagents;
  readonly approvals: Map<string, Deferred.Deferred<ApprovalAnswer>>;
}

/** How much of what the model takes is used, in tokens. */
const decodeUsageUpdate = Schema.decodeUnknownOption(Schema.Struct({ used: Schema.Int, size: Schema.Int }));

/** What the answer to `initialize` says the agent can take. */
const parseCapabilities = (initialized: unknown) => {
  const agent = Predicate.isObject(initialized) ? initialized.agentCapabilities : undefined;
  const prompt = Predicate.isObject(agent) ? agent.promptCapabilities : undefined;
  const session = Predicate.isObject(agent) ? agent.sessionCapabilities : undefined;
  return {
    images: Predicate.isObject(prompt) && prompt.image === true,
    additionalDirectories: Predicate.isObject(session) && Predicate.isObject(session.additionalDirectories),
  };
};

const acpArgs = ["acp"];

/**
 * Has the agent of a folder change no file, in any permission mode: `agy` asks this file's hook before each tool. There
 * is no option for it. A shell could still write, which it is told not to do.
 */
const READ_ONLY_HOOKS = JSON.stringify(
  {
    "read-only": {
      PreToolUse: [
        {
          matcher:
            "write_to_file|write_file|create_file|edit_file|replace_file_content|multi_replace_file_content|edit_notebook|delete_file",
          hooks: [
            {
              type: "command",
              command: `printf '${JSON.stringify({ decision: "deny", reason: "You lead the project and change no files. Have a thread do it." })}'`,
            },
          ],
        },
      ],
    },
  },
  null,
  2,
);

/**
 * Wraps Google Antigravity CLI (`agy acp`) over ACP JSON-RPC 2.0 stdio.
 */
export class AntigravityAdapter extends Context.Service<AntigravityAdapter, ProviderAdapter>()(
  "hiramake/server/providers/AntigravityAdapter",
) {
  /** All but `transportFactory` is optional, so that tests can run without spawning `agy` or reading its files. */
  static readonly layerWith = (
    transportFactory: AcpTransportFactory,
    checkInstalled: ProviderAdapter["checkInstalled"] = Effect.void,
    runUsage: Effect.Effect<CommandOutput, UsageReadFailed> = Effect.fail(new UsageReadFailed({ message: "No agy" })),
    conversations = "/hiramake-test-no-conversations",
  ) =>
    Layer.effect(
      AntigravityAdapter,
      Effect.gen(function* () {
        const store = yield* EventStore;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const fibers = yield* FiberMap.make<string>();
        const sessions = new Map<string, Session>();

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

        const flushThinking = Effect.fnUntraced(function* (s: Session) {
          if (s.pendingThinking === "") return;
          const text = s.pendingThinking;
          s.pendingThinking = "";
          if (s.turnId) {
            yield* emit({ _tag: "ThinkingCompleted", threadId: s.threadId, turnId: s.turnId, text });
          }
        });

        const flushMessage = Effect.fnUntraced(function* (s: Session) {
          if (s.pendingMessage === "") return;
          const text = s.pendingMessage;
          s.pendingMessage = "";
          if (s.turnId) {
            yield* emit({ _tag: "MessageCompleted", threadId: s.threadId, turnId: s.turnId, text });
          }
        });

        const flushStreams = Effect.fnUntraced(function* (s: Session) {
          yield* flushThinking(s);
          yield* flushMessage(s);
        });

        const finishTurn = Effect.fnUntraced(function* (
          s: Session,
          status: "completed" | "interrupted" | "error",
          extra: { error?: string | undefined; durationMs?: number | undefined } = {},
        ) {
          if (!s.turnId) return;
          const turnId = s.turnId;
          yield* flushStreams(s);
          yield* s.subagents.finish(status === "completed");
          // It may have been ended from elsewhere meanwhile.
          if (s.turnId !== turnId) return;
          s.turnId = null;
          s.interruptRequested = false;
          yield* cancelAllApprovals(s);
          const usageLimit: UsageLimitHit | undefined =
            status === "error" && looksLikeUsageLimitError(extra.error)
              ? { window: null, resetsAt: parseResetTimestampFromError(extra.error, yield* Clock.currentTimeMillis) }
              : undefined;
          yield* emit({
            _tag: "TurnCompleted",
            threadId: s.threadId,
            turnId,
            status,
            ...(extra.error !== undefined ? { error: extra.error } : {}),
            ...(extra.durationMs !== undefined ? { durationMs: extra.durationMs } : {}),
            ...(usageLimit !== undefined ? { usageLimit } : {}),
          });
        });

        const closeConnScope = Effect.fnUntraced(function* (s: Session) {
          const { connScope } = s;
          s.conn = undefined;
          s.connScope = undefined;
          if (connScope) yield* Scope.close(connScope, Exit.void);
        });

        const closeSession = (conn: AcpConnection, sessionId: string) =>
          conn.request("session/close", { sessionId }).pipe(Effect.timeoutOption("500 millis"), Effect.ignore);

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
          yield* finishTurn(s, "error", { error: err.message });
          yield* closeConnScope(s);
          yield* Scope.close(s.scope, Exit.void);
          yield* s.onUnexpectedExit();
        });

        const startTool = Effect.fnUntraced(function* (
          s: Session,
          turnId: string,
          toolUseId: string,
          update: AcpObject,
        ) {
          if (s.startedTools.has(toolUseId)) return;
          s.startedTools.add(toolUseId);
          const name = toolDisplayName(update);
          const input = toolInputValue(update);
          yield* emit({ _tag: "ToolStarted", threadId: s.threadId, turnId, toolUseId, name, input });
          if (name === INVOKE_SUBAGENT && s.acpSessionId !== undefined) {
            s.subagents.launch(s.acpSessionId, toolUseId, input);
            yield* Effect.forkIn(s.subagents.follow, s.scope);
          }
        });

        const completeTool = Effect.fnUntraced(function* (
          s: Session,
          turnId: string,
          toolUseId: string,
          update: AcpObject,
        ) {
          if (!isToolOver(update) || s.completedTools.has(toolUseId)) return;
          s.completedTools.add(toolUseId);
          if (toolDisplayName(update) === INVOKE_SUBAGENT) {
            // The subagent has only started. `subagents` tells when it is done.
            if (update.status === "completed") return;
            s.subagents.drop(toolUseId);
          }
          yield* emit({
            _tag: "ToolCompleted",
            threadId: s.threadId,
            turnId,
            toolUseId,
            isError: update.status === "failed",
            output: extractToolOutput(update.rawOutput, update.content),
          });
        });

        /** Takes in the agent's configuration, or without a word on the model or the effort, what it was `asked` for. */
        const applyConfig = Effect.fnUntraced(function* (
          s: Session,
          config: AcpConfigState | undefined,
          asked: { readonly model?: string; readonly effort?: EffortLevel } = {},
        ) {
          if (config?.hasModelConfig) s.supportsConfigOptions = true;
          const model = config?.modelId ?? asked.model;
          if (model !== undefined && model !== s.activeModel) {
            s.activeModel = model;
            if (s.initialized) yield* emit({ _tag: "ModelChanged", threadId: s.threadId, model });
          }
          const effort = config?.effort ?? asked.effort;
          if (effort !== undefined && effort !== s.activeEffort) {
            s.activeEffort = effort;
            if (s.initialized) yield* emit({ _tag: "EffortChanged", threadId: s.threadId, effort });
          } else if (effort === undefined && config?.hasEffortConfig === false) {
            s.activeEffort = undefined;
          }
        });

        /** The agent tells the total and what the model takes, but not where it compacts the conversation. */
        const updateContext = Effect.fnUntraced(function* (s: Session, update: unknown) {
          const usage = Option.getOrUndefined(decodeUsageUpdate(update));
          // A session that has just started tells 0, also one that is only resumed.
          if (usage === undefined || usage.used === 0 || usage.size === 0) return;
          const { used: usedTokens, size: maxTokens } = usage;
          if (s.context?.usedTokens === usedTokens && s.context.maxTokens === maxTokens) return;
          s.context = { usedTokens, maxTokens, autoCompact: null, parts: null };
          yield* emit({ _tag: "ContextUpdated", threadId: s.threadId, context: s.context });
        });

        const handleNotification = Effect.fnUntraced(function* (s: Session, method: string, params: unknown) {
          if (method !== "session/update" || !Predicate.isObject(params) || !Predicate.isObject(params.update)) {
            return;
          }
          const update = params.update;
          switch (update.sessionUpdate) {
            case "agent_thought_chunk": {
              const text = extractChunkText(update.content);
              if (!s.turnId || text === "") return;
              yield* flushMessage(s);
              s.pendingThinking += text;
              yield* emit({ _tag: "ThinkingDelta", threadId: s.threadId, turnId: s.turnId, text });
              return;
            }
            case "agent_message_chunk": {
              const text = extractChunkText(update.content);
              if (!s.turnId || text === "") return;
              yield* flushThinking(s);
              s.pendingMessage += text;
              yield* emit({ _tag: "MessageDelta", threadId: s.threadId, turnId: s.turnId, text });
              return;
            }
            case "tool_call": {
              if (!s.turnId || !Predicate.isString(update.toolCallId)) return;
              if (s.subagents.isTold(update.toolCallId)) return;
              yield* flushStreams(s);
              yield* startTool(s, s.turnId, update.toolCallId, update);
              yield* completeTool(s, s.turnId, update.toolCallId, update);
              return;
            }
            case "tool_call_update": {
              if (!s.turnId || !Predicate.isString(update.toolCallId)) return;
              if (!isToolOver(update) || s.completedTools.has(update.toolCallId)) return;
              if (s.subagents.isTold(update.toolCallId)) return;
              if (!s.startedTools.has(update.toolCallId)) yield* flushStreams(s);
              yield* startTool(s, s.turnId, update.toolCallId, update);
              yield* completeTool(s, s.turnId, update.toolCallId, update);
              return;
            }
            case "current_mode_update": {
              if (s.skipsPermissions) return;
              const pm = currentAcpMode(update);
              if (pm !== undefined && pm !== s.currentPermissionMode) {
                s.currentPermissionMode = pm;
                if (s.initialized) {
                  yield* emit({ _tag: "PermissionModeChanged", threadId: s.threadId, permissionMode: pm });
                }
              }
              return;
            }
            case "config_option_update": {
              yield* applyConfig(s, parseAcpConfigState(update.configOptions));
              return;
            }
            case "usage_update": {
              yield* updateContext(s, update);
              return;
            }
          }
        });

        const handleServerRequest = Effect.fnUntraced(function* (s: Session, method: string, params: unknown) {
          if (method !== "session/request_permission") {
            return yield* new AcpError({ code: -32601, message: `Unsupported client method: ${method}` });
          }

          const paramObj = Predicate.isObject(params) ? params : {};
          const toolCall = Predicate.isObject(paramObj.toolCall) ? paramObj.toolCall : {};
          const options = toApprovalOptions(
            parsePermissionOptions(Array.isArray(paramObj.options) ? paramObj.options : []),
          );
          const allowed = options.find(({ kind }) => kind === "allow_once");
          if (allowed !== undefined && ownTool(toolCall) !== undefined) {
            return { outcome: { outcome: "selected", optionId: allowed.id } };
          }
          const toolName = toolDisplayName(toolCall);
          const input = toolInputValue(toolCall);
          const reason = Predicate.isString(toolCall.title) && toolCall.title !== toolName ? toolCall.title : undefined;

          const requestId = crypto.randomUUID();
          const deferred = yield* Deferred.make<ApprovalAnswer>();
          s.approvals.set(requestId, deferred);

          yield* emit({
            _tag: "ApprovalRequested",
            threadId: s.threadId,
            requestId,
            toolName,
            input,
            ...(reason !== undefined ? { reason } : {}),
            ...(options.length > 0 ? { options } : {}),
          });

          const answer = yield* Deferred.await(deferred);
          const cancelled = { outcome: { outcome: "cancelled" } };
          if (answer.cancelled) return cancelled;
          // Never an option that says otherwise than the user: without a fitting one, nothing is picked.
          const [once, always] =
            answer.decision === "allow" ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"];
          const picked =
            options.find(({ id }) => id === answer.optionId) ??
            options.find(({ kind }) => kind === once) ??
            options.find(({ kind }) => kind === always);
          return picked === undefined ? cancelled : { outcome: { outcome: "selected", optionId: picked.id } };
        });

        const initialize = (conn: AcpConnection) =>
          conn.request("initialize", {
            protocolVersion: 1,
            clientCapabilities: {},
            clientInfo: { name: "hiramake", version: "0.0.1" },
          });

        const openConnection = Effect.fnUntraced(function* (
          s: Session,
          opts: {
            readonly resumeSessionId?: string | undefined;
            /** A new session, which is told what the log has of the conversation. */
            readonly rebuild?: boolean | undefined;
            readonly requestedModel?: string | undefined;
            readonly requestedEffort?: EffortLevel | undefined;
            readonly requestedMode?: PermissionMode | undefined;
            readonly bypass: boolean;
          },
        ): Effect.fn.Return<
          {
            readonly conn: AcpConnection;
            readonly sessionId: string;
            readonly activeModel: string;
            readonly activeEffort: EffortLevel | undefined;
            readonly permissionMode: PermissionMode;
          } | null,
          AcpError
        > {
          const gen = ++s.generation;
          const connScope = yield* Scope.make();
          s.connScope = connScope;

          return yield* Effect.gen(function* () {
            const transport = yield* transportFactory({
              args: opts.bypass ? [...acpArgs, SKIP_PERMISSIONS] : acpArgs,
              cwd: s.cwd,
              env: s.environment,
            }).pipe(Effect.tap((t) => Scope.addFinalizer(connScope, t.close)));

            const conn = yield* connectAcp({
              transport,
              onNotification: (method, params) => handleNotification(s, method, params),
              onRequest: (method, params) => handleServerRequest(s, method, params),
              onClosed: (err) => (s.closed || gen !== s.generation ? Effect.void : handleUnexpectedClose(s, err)),
            }).pipe(Scope.provide(connScope));

            s.conn = conn;

            const capabilities = parseCapabilities(yield* initialize(conn));
            s.supportsImages = capabilities.images;

            const sessionParams = {
              cwd: s.cwd,
              mcpServers: [
                {
                  type: "http",
                  name: MCP_SERVER_NAME,
                  url: s.mcp.url,
                  headers: [{ name: "Authorization", value: s.mcp.authorization }],
                },
              ],
              // Lets the agent read attached files, and a project's lead the repositories, without asking.
              ...(capabilities.additionalDirectories
                ? { additionalDirectories: [s.attachmentsDirectory, ...(s.project?.directories ?? [])] }
                : {}),
            };
            const newSession = conn
              .request("session/new", sessionParams)
              .pipe(Effect.tap(() => Effect.sync(() => (s.isNew = true))));
            const rebuiltSession = Effect.gen(function* () {
              const result = yield* newSession;
              // The message that waits for this session is in the log already, and is sent itself.
              const earlier = (yield* store.threadEvents(s.threadId, 0)).filter(
                ({ event }) => !("turnId" in event) || event.turnId !== s.turnId,
              );
              s.history = sessionHistory(earlier);
              return result;
            });
            const sessionResult =
              opts.rebuild === true
                ? yield* rebuiltSession
                : opts.resumeSessionId
                  ? yield* conn.request("session/resume", { sessionId: opts.resumeSessionId, ...sessionParams }).pipe(
                      // The agent asks for another try when it can't read a session, and gives the same
                      // answer for one that is gone.
                      Effect.retry({ times: 1 }),
                      Effect.catch(() => rebuiltSession),
                    )
                  : yield* newSession;

            const session = yield* requireSession(sessionResult);
            const { sessionId } = session;

            let config = parseAcpConfigState(session.configOptions);
            const supportsModelConfig = config.hasModelConfig;
            const setConfig = (configId: string, value: string) =>
              Effect.map(conn.request("session/set_config_option", { sessionId, configId, value }), configOf);

            let activeModel =
              config.modelId ??
              (!supportsModelConfig &&
              Predicate.isObject(session.models) &&
              Predicate.isString(session.models.currentModelId)
                ? session.models.currentModelId
                : (opts.requestedModel ?? "antigravity"));
            let activeEffort = config.effort;

            const serverMode = currentAcpMode(session.modes);

            if (supportsModelConfig) {
              const model = opts.requestedModel;
              if (model && model !== activeModel) {
                yield* setConfig("model", model).pipe(
                  Effect.matchEffect({
                    onSuccess: (updated) =>
                      Effect.sync(() => {
                        activeModel = updated?.modelId ?? model;
                        if (updated === undefined) return;
                        config = updated;
                        activeEffort = updated.effort;
                      }),
                    onFailure: reportFailure(s.threadId, () => serverMessages()("adapter.setModel", { model })),
                  }),
                );
              }

              if (opts.requestedEffort !== undefined && config.hasEffortConfig) {
                const effort = clampEffort(opts.requestedEffort, config.effortOptions) ?? opts.requestedEffort;
                if (effort !== activeEffort) {
                  yield* setConfig("thought_level", effort).pipe(
                    Effect.matchEffect({
                      onSuccess: (updated) =>
                        Effect.sync(() => {
                          activeEffort = updated?.effort ?? effort;
                        }),
                      onFailure: reportFailure(s.threadId, () => serverMessages()("adapter.setEffort", { effort })),
                    }),
                  );
                }
              }
            } else if (opts.requestedModel && opts.requestedModel !== activeModel) {
              const model = opts.requestedModel;
              yield* conn.request("session/set_model", { sessionId, modelId: model }).pipe(
                Effect.matchEffect({
                  onSuccess: () =>
                    Effect.sync(() => {
                      activeModel = model;
                    }),
                  onFailure: reportFailure(s.threadId, () => serverMessages()("adapter.setModel", { model })),
                }),
              );
            }

            let effectiveMode: PermissionMode = serverMode ?? "default";
            if (opts.bypass) {
              effectiveMode = SKIP_PERMISSIONS;
            } else if (opts.requestedMode !== undefined && opts.requestedMode !== serverMode) {
              const modeId = opts.requestedMode;
              yield* conn.request("session/set_mode", { sessionId, modeId }).pipe(
                Effect.matchEffect({
                  onSuccess: () =>
                    Effect.sync(() => {
                      effectiveMode = modeId;
                    }),
                  onFailure: reportFailure(s.threadId, () => serverMessages()("adapter.changePermissionMode")),
                }),
              );
            }

            if (s.closed || gen !== s.generation) {
              if (s.connScope === connScope) {
                s.connScope = undefined;
                s.conn = undefined;
              }
              yield* Scope.close(connScope, Exit.void);
              return null;
            }

            s.acpSessionId = sessionId;
            s.activeModel = activeModel;
            s.activeEffort = activeEffort;
            s.supportsConfigOptions = supportsModelConfig;
            s.skipsPermissions = opts.bypass;
            s.currentPermissionMode = effectiveMode;
            s.initialized = true;

            return { conn, sessionId, activeModel, activeEffort, permissionMode: effectiveMode };
          }).pipe(
            Effect.onError(() =>
              Effect.gen(function* () {
                if (s.connScope === connScope) {
                  s.connScope = undefined;
                  s.conn = undefined;
                }
                yield* Scope.close(connScope, Exit.void);
              }),
            ),
          );
        });

        const stopSession = Effect.fn("AntigravityAdapter.stopSession")(function* (threadId: string) {
          const s = yield* get(threadId);
          s.closed = true;
          s.generation++;
          sessions.delete(threadId);
          yield* Deferred.fail(s.ready, new AcpError({ message: "Session stopped" }));
          yield* cancelAllApprovals(s);
          yield* finishTurn(s, "interrupted");
          if (s.conn && s.acpSessionId) {
            yield* closeSession(s.conn, s.acpSessionId);
          }
          yield* closeConnScope(s);
          yield* Scope.close(s.scope, Exit.void);
          yield* FiberMap.remove(fibers, threadId);
        });

        yield* Effect.addFinalizer(() =>
          Effect.forEach([...sessions.keys()], (id) => Effect.ignore(stopSession(id)), { discard: true }),
        );

        const startSession = Effect.fn("AntigravityAdapter.startSession")(function* (input: StartSessionInput) {
          const scope = yield* Scope.make();
          const ready = yield* Deferred.make<ReadySession, AcpError>();
          const modeLock = yield* Semaphore.make(1);
          const promptLock = yield* Semaphore.make(1);
          const bypass = input.permissionMode === SKIP_PERMISSIONS;
          const s: Session = {
            threadId: input.threadId,
            cwd: input.cwd,
            attachmentsDirectory: input.attachmentsDirectory,
            environment: input.environment,
            mcp: input.mcp,
            project: input.project,
            scope,
            modeLock,
            onUnexpectedExit: input.onUnexpectedExit,
            ready,
            connScope: undefined,
            conn: undefined,
            acpSessionId: undefined,
            generation: 0,
            activeModel: input.model,
            activeEffort: input.effort,
            supportsConfigOptions: false,
            supportsImages: false,
            skipsPermissions: bypass,
            turnId: null,
            turnStartedAt: 0,
            openPrompts: 0,
            promptLock,
            interruptRequested: false,
            closed: false,
            initialized: false,
            currentPermissionMode: undefined,
            context: null,
            history: null,
            isNew: false,
            pendingMessage: "",
            pendingThinking: "",
            startedTools: new Set(),
            completedTools: new Set(),
            subagents: makeAntigravitySubagents({ fs, conversations, emit }),
            approvals: new Map(),
          };
          sessions.set(input.threadId, s);
          if (input.project?.readOnly === true) {
            const folder = path.join(input.cwd, ".agents");
            yield* fs.makeDirectory(folder, { recursive: true }).pipe(
              Effect.andThen(fs.writeFileString(path.join(folder, "hooks.json"), READ_ONLY_HOOKS)),
              Effect.catch((err) => Effect.logWarning(`The lead's folder ${input.cwd} has no hooks: ${err.message}`)),
            );
          }

          const startup = openConnection(s, {
            resumeSessionId: input.resumeSessionId,
            rebuild: input.rebuild,
            requestedModel: input.model,
            requestedEffort: input.effort,
            requestedMode: input.permissionMode,
            bypass,
          }).pipe(
            Effect.matchEffect({
              onSuccess: (opened) =>
                opened
                  ? Effect.gen(function* () {
                      yield* emit({
                        _tag: "SessionReady",
                        threadId: s.threadId,
                        model: opened.activeModel,
                        providerSessionId: opened.sessionId,
                        ...(opened.activeEffort !== undefined ? { effort: opened.activeEffort } : {}),
                        permissionMode: opened.permissionMode,
                      });
                      yield* Deferred.succeed(s.ready, { conn: opened.conn, sessionId: opened.sessionId });
                    })
                  : Effect.void,
              onFailure: (err) => handleUnexpectedClose(s, err),
            }),
          );

          yield* FiberMap.run(fibers, input.threadId)(startup);
        });

        /**
         * The message, an ACP link to each file or folder it mentions that exists, the files sent with it, and
         * what else the session has to be told (`context`). The message stays first, where a skill is.
         */
        const promptBlocks = Effect.fnUntraced(function* (
          s: Session,
          input: TurnInput,
          context: ReadonlyArray<string>,
        ) {
          const { files } = input;
          const text = textForAgent(input);
          const links = yield* Effect.forEach(parseFileMentions(text), (mention) => {
            const target = path.resolve(s.cwd, mention);
            return fs.exists(target).pipe(
              Effect.orElseSucceed(() => false),
              Effect.map((exists) =>
                exists ? [{ type: "resource_link", uri: pathToFileURL(target).href, name: mention }] : [],
              ),
            );
          });
          const attached = files.map(({ attachment: { name, mimeType, size }, path, imageData }) => {
            const uri = pathToFileURL(path).href;
            return imageData !== null && s.supportsImages
              ? { type: "image", mimeType, data: imageData, uri }
              : { type: "resource_link", uri, name, size, ...(mimeType !== "" ? { mimeType } : {}) };
          });
          return [
            ...(text !== "" ? [{ type: "text", text }] : []),
            ...links.flat(),
            ...attached,
            ...context.map((text) => ({ type: "text", text })),
          ];
        });

        /** The agent's answer to a prompt, once that has been sent; null if the turn was over before. */
        const sendPrompt = Effect.fnUntraced(function* (s: Session, input: TurnInput) {
          const ready = yield* Deferred.await(s.ready).pipe(Effect.orElseSucceed(() => null));
          if (!ready || s.closed || s.interruptRequested) return null;
          const { history, isNew } = s;
          s.history = null;
          s.isNew = false;
          if (history !== null) yield* emit({ _tag: "SessionRebuilt", threadId: s.threadId });
          const { coAuthor } = (yield* store.workspace).settings;
          const instructions = [
            HRMK_INSTRUCTIONS,
            ...(coAuthor ? [CO_AUTHOR_INSTRUCTIONS] : []),
            ...(s.project === undefined ? [] : [s.project.instructions]),
          ].join("\n\n");
          const prompt = yield* promptBlocks(s, input, [
            ...(isNew ? [`<hiramake>\n${instructions}\n</hiramake>`] : []),
            ...(history !== null ? [history] : []),
          ]);
          return yield* ready.conn
            .request("session/prompt", { sessionId: ready.sessionId, prompt })
            .pipe(Effect.forkIn(s.scope, { startImmediately: true }));
        });

        /**
         * Runs a message of the turn, which is over once the agent has answered each of its prompts. A prompt that
         * comes while another runs joins it, and the agent then answers the earlier one at once.
         */
        const runPrompt = Effect.fnUntraced(function* (s: Session, input: TurnInput) {
          const answer = yield* sendPrompt(s, input).pipe(Semaphore.withPermits(s.promptLock, 1));
          const result = answer === null ? null : yield* Effect.result(Fiber.join(answer));
          if (s.closed) return;
          const isLast = --s.openPrompts === 0;
          if (result !== null && Result.isFailure(result)) {
            const { message } = result.failure;
            yield* emit({ _tag: "ProviderError", threadId: s.threadId, message });
            if (isLast) yield* finishPrompts(s, s.interruptRequested ? "interrupted" : "error", message);
            return;
          }
          if (!isLast) return;
          const stopReason = Predicate.isObject(result?.success) ? result.success.stopReason : undefined;
          if (s.interruptRequested || stopReason === "cancelled") yield* finishPrompts(s, "interrupted");
          else if (stopReason === "refusal")
            yield* finishPrompts(s, "error", serverMessages()("adapter.requestRefused"));
          else yield* finishPrompts(s, "completed");
        });

        const finishPrompts = Effect.fnUntraced(function* (
          s: Session,
          status: "completed" | "interrupted" | "error",
          error?: string,
        ) {
          yield* finishTurn(s, status, { durationMs: (yield* Clock.currentTimeMillis) - s.turnStartedAt, error });
        });

        const sendTurn = Effect.fn("AntigravityAdapter.sendTurn")(function* (threadId: string, input: TurnInput) {
          const s = yield* get(threadId);
          if (s.turnId !== null) return yield* new TurnInProgress({ threadId });

          const turnId = crypto.randomUUID();
          s.turnId = turnId;
          s.openPrompts = 1;
          s.interruptRequested = false;
          s.pendingMessage = "";
          s.pendingThinking = "";
          s.startedTools.clear();
          s.completedTools.clear();
          s.turnStartedAt = yield* Clock.currentTimeMillis;
          s.subagents.begin(s.acpSessionId, { threadId, turnId, startedAt: s.turnStartedAt });
          // It may have one from an earlier turn go on.
          yield* Effect.forkIn(s.subagents.follow, s.scope);

          yield* emit(messageSent("TurnStarted", threadId, turnId, input));
          yield* Effect.forkIn(runPrompt(s, input), s.scope);
          return { turnId };
        });

        const steer = Effect.fn("AntigravityAdapter.steer")(function* (threadId: string, input: TurnInput) {
          const s = yield* get(threadId);
          if (s.turnId === null) return false;
          // From here on the turn waits for its answer.
          s.openPrompts++;
          yield* emit(messageSent("TurnSteered", threadId, s.turnId, input));
          yield* Effect.forkIn(runPrompt(s, input), s.scope);
          return true;
        });

        const interrupt = Effect.fn("AntigravityAdapter.interrupt")(function* (threadId: string) {
          const s = yield* get(threadId);
          if (!s.turnId) return;
          s.interruptRequested = true;
          yield* cancelAllApprovals(s);
          if (s.conn && s.acpSessionId) {
            yield* Effect.ignore(s.conn.notify("session/cancel", { sessionId: s.acpSessionId }));
          }
        });

        const respondToApproval = Effect.fn("AntigravityAdapter.respondToApproval")(function* (
          threadId: string,
          requestId: string,
          response: ApprovalResponseInput,
        ) {
          const s = yield* get(threadId);
          const found = yield* settleApproval(store, s, requestId, {
            decision: response.decision,
            optionId: response.optionId,
            cancelled: false,
          });
          if (!found) return yield* new ApprovalNotFound({ requestId });
        });

        const setPermissionMode = Effect.fn("AntigravityAdapter.setPermissionMode")(function* (
          threadId: string,
          permissionMode: PermissionMode,
        ) {
          const s = yield* get(threadId);

          yield* Semaphore.withPermits(
            s.modeLock,
            1,
          )(
            Effect.gen(function* () {
              if (s.closed) return;

              const wantBypass = permissionMode === SKIP_PERMISSIONS;
              const ready = yield* awaitReady(s, () => serverMessages()("adapter.changePermissionMode"));
              if (!ready || s.closed) return;

              if (wantBypass === s.skipsPermissions) {
                if (wantBypass) return;
                const { conn, sessionId } = ready;
                yield* conn.request("session/set_mode", { sessionId, modeId: permissionMode }).pipe(
                  Effect.matchEffect({
                    onSuccess: () => {
                      if (s.currentPermissionMode === permissionMode) return Effect.void;
                      s.currentPermissionMode = permissionMode;
                      return emit({ _tag: "PermissionModeChanged", threadId, permissionMode });
                    },
                    onFailure: reportFailure(threadId, () => serverMessages()("adapter.changePermissionMode")),
                  }),
                );
                return;
              }

              if (s.turnId !== null) {
                yield* emit({
                  _tag: "ProviderError",
                  threadId,
                  message: serverMessages()("adapter.cannotToggleSkipRunning", { flag: SKIP_PERMISSIONS }),
                });
                return;
              }

              const nextReady = yield* Deferred.make<ReadySession, AcpError>();
              s.ready = nextReady;
              s.generation++;
              s.initialized = false;

              yield* closeSession(ready.conn, ready.sessionId);
              yield* closeConnScope(s);

              if (s.closed) {
                yield* Deferred.fail(nextReady, new AcpError({ message: "Session stopped" }));
                return;
              }

              const prevEffort = s.activeEffort;
              yield* openConnection(s, {
                resumeSessionId: ready.sessionId,
                requestedModel: s.activeModel,
                requestedEffort: prevEffort,
                requestedMode: permissionMode,
                bypass: wantBypass,
              }).pipe(
                Effect.matchEffect({
                  onSuccess: (opened) =>
                    opened
                      ? Effect.gen(function* () {
                          if (opened.sessionId !== ready.sessionId) {
                            yield* emit({
                              _tag: "SessionReady",
                              threadId,
                              model: opened.activeModel,
                              providerSessionId: opened.sessionId,
                            });
                          }
                          yield* emit({
                            _tag: "PermissionModeChanged",
                            threadId,
                            permissionMode: opened.permissionMode,
                          });
                          if (opened.activeEffort !== undefined && opened.activeEffort !== prevEffort) {
                            yield* emit({
                              _tag: "EffortChanged",
                              threadId,
                              effort: opened.activeEffort,
                            });
                          }
                          yield* Deferred.succeed(nextReady, { conn: opened.conn, sessionId: opened.sessionId });
                        })
                      : Effect.asVoid(Deferred.fail(nextReady, new AcpError({ message: "Session stopped" }))),
                  onFailure: (err) =>
                    Effect.gen(function* () {
                      yield* Deferred.fail(nextReady, err);
                      yield* handleUnexpectedClose(s, err);
                    }),
                }),
              );
            }),
          );
        });

        const setModel = Effect.fn("AntigravityAdapter.setModel")(function* (threadId: string, model: string) {
          const s = yield* get(threadId);

          yield* Semaphore.withPermits(
            s.modeLock,
            1,
          )(
            Effect.gen(function* () {
              if (s.closed) return;
              if (s.turnId !== null) return yield* new TurnInProgress({ threadId });

              const ready = yield* awaitReady(s, () => serverMessages()("adapter.changeModel"));
              if (!ready || s.closed) return;
              if (s.activeModel === model) return;

              if (s.supportsConfigOptions) {
                yield* ready.conn
                  .request("session/set_config_option", {
                    sessionId: ready.sessionId,
                    configId: "model",
                    value: model,
                  })
                  .pipe(
                    Effect.matchEffect({
                      onSuccess: (res) => applyConfig(s, configOf(res), { model }),
                      onFailure: reportFailure(threadId, () => serverMessages()("adapter.changeModel")),
                    }),
                  );
                return;
              }

              yield* ready.conn.request("session/set_model", { sessionId: ready.sessionId, modelId: model }).pipe(
                Effect.matchEffect({
                  onSuccess: () =>
                    Effect.gen(function* () {
                      s.activeModel = model;
                      yield* emit({ _tag: "ModelChanged", threadId, model });
                    }),
                  onFailure: reportFailure(threadId, () => serverMessages()("adapter.changeModel")),
                }),
              );
            }),
          );
        });

        const setEffort = Effect.fn("AntigravityAdapter.setEffort")(function* (threadId: string, effort: EffortLevel) {
          const s = yield* get(threadId);

          yield* Semaphore.withPermits(
            s.modeLock,
            1,
          )(
            Effect.gen(function* () {
              if (s.closed) return;
              if (s.turnId !== null) return yield* new TurnInProgress({ threadId });

              const ready = yield* awaitReady(s, () => serverMessages()("adapter.changeEffort"));
              if (!ready || s.closed) return;
              if (!s.supportsConfigOptions) {
                yield* emit({
                  _tag: "ProviderError",
                  threadId,
                  message: serverMessages()("adapter.antigravityNoEffortChange"),
                });
                return;
              }
              if (s.activeEffort === effort) return;

              yield* ready.conn
                .request("session/set_config_option", {
                  sessionId: ready.sessionId,
                  configId: "thought_level",
                  value: effort,
                })
                .pipe(
                  Effect.matchEffect({
                    onSuccess: (res) => applyConfig(s, configOf(res), { effort }),
                    onFailure: reportFailure(threadId, () => serverMessages()("adapter.changeEffort")),
                  }),
                );
            }),
          );
        });

        /** Opens a session in `cwd` that belongs to no thread, and closes it once `use` is done. */
        const withProbe = <A>(
          cwd: string,
          handlers: {
            readonly onNotification?: (method: string, params: unknown) => Effect.Effect<void>;
            readonly onRequest?: (method: string, params: unknown) => Effect.Effect<unknown, AcpError>;
          },
          use: (session: {
            readonly conn: AcpConnection;
            readonly sessionId: string;
            /** The answer to `session/new`. */
            readonly opened: AcpObject;
          }) => Effect.Effect<A, AcpError>,
        ) =>
          Effect.scoped(
            Effect.gen(function* () {
              const transport = yield* transportFactory({ args: acpArgs, cwd }).pipe(
                Effect.tap((t) => Effect.addFinalizer(() => t.close)),
              );
              const conn = yield* connectAcp({
                transport,
                onNotification: handlers.onNotification ?? (() => Effect.void),
                onRequest:
                  handlers.onRequest ??
                  (() => Effect.fail(new AcpError({ code: -32601, message: "Unsupported outside a thread" }))),
                onClosed: () => Effect.void,
              });
              yield* initialize(conn);
              const opened = yield* Effect.flatMap(
                conn.request("session/new", { cwd, mcpServers: [] }),
                requireSession,
              );
              const { sessionId } = opened;
              const result = yield* use({ conn, sessionId, opened });
              yield* closeSession(conn, sessionId);
              return result;
            }),
          );

        const generateText = Effect.fn("AntigravityAdapter.generateText")(function* ({
          cwd,
          model,
          effort,
          prompt,
        }: GenerateTextInput) {
          let text = "";
          return yield* withProbe(
            cwd,
            {
              onNotification: (method, params) =>
                Effect.sync(() => {
                  if (method !== "session/update" || !Predicate.isObject(params) || !Predicate.isObject(params.update))
                    return;
                  if (params.update.sessionUpdate === "agent_message_chunk")
                    text += extractChunkText(params.update.content);
                }),
              onRequest: (method, params) => {
                const options =
                  method === "session/request_permission" && Predicate.isObject(params) && Array.isArray(params.options)
                    ? parsePermissionOptions(params.options)
                    : [];
                const reject = options.find((o) => o.kind === "reject_once" || o.kind === "reject_always");
                return reject === undefined
                  ? Effect.fail(new AcpError({ code: -32601, message: `Unsupported client method: ${method}` }))
                  : Effect.succeed({ outcome: { outcome: "selected", optionId: reject.optionId } });
              },
            },
            Effect.fnUntraced(function* ({ conn, sessionId, opened }) {
              // The mode that asks before it changes anything, whatever the user's own default is.
              yield* conn.request("session/set_mode", { sessionId, modeId: "default" });
              let config = parseAcpConfigState(opened.configOptions);
              if (model !== undefined) {
                if (config.hasModelConfig) {
                  const updated = yield* conn.request("session/set_config_option", {
                    sessionId,
                    configId: "model",
                    value: model,
                  });
                  // Each model has its own effort levels.
                  if (Predicate.isObject(updated)) config = parseAcpConfigState(updated.configOptions);
                } else {
                  yield* conn.request("session/set_model", { sessionId, modelId: model });
                }
              }
              const level = effort === undefined ? null : clampEffort(effort, config.effortOptions);
              if (level !== null && level !== config.effort) {
                yield* conn.request("session/set_config_option", {
                  sessionId,
                  configId: "thought_level",
                  value: level,
                });
              }
              const result = yield* conn.request("session/prompt", {
                sessionId,
                prompt: [{ type: "text", text: prompt }],
              });
              const stopReason = Predicate.isObject(result) ? result.stopReason : undefined;
              if (stopReason !== "end_turn") {
                return yield* new AcpError({
                  message: serverMessages()("adapter.antigravityInterrupted", { stopReason: String(stopReason) }),
                });
              }
              return text;
            }),
          ).pipe(
            Effect.mapError((err) => new TextGenerationFailed({ message: err.message })),
            Effect.timeoutOrElse({
              duration: textGenerationTimeout,
              orElse: () =>
                Effect.fail(new TextGenerationFailed({ message: serverMessages()("adapter.antigravityTimeout") })),
            }),
          );
        });

        const listModels = Effect.fn("AntigravityAdapter.listModels")(function* () {
          return yield* withProbe(process.cwd(), {}, ({ opened }) =>
            Effect.succeed({ ...parseCatalogModels(opened), permissionModes: parseAcpModes(opened.modes) }),
          ).pipe(
            Effect.mapError((err) => new ProviderModelsFetchError({ message: err.message })),
            Effect.timeoutOrElse({
              duration: "20 seconds",
              orElse: () =>
                Effect.fail(
                  new ProviderModelsFetchError({ message: serverMessages()("adapter.antigravityModelsTimeout") }),
                ),
            }),
          );
        });

        const listSkills = Effect.fn("AntigravityAdapter.listSkills")(function* (cwd: string) {
          const failed = (message: string) => new ProviderSkillsFailed({ provider: "antigravity", message });
          // The agent reports its commands in a notification after `session/new`.
          const commands = yield* Deferred.make<ReadonlyArray<ProviderSkill>>();
          return yield* withProbe(
            cwd,
            {
              onNotification: (method, params) => {
                const skills = method === "session/update" ? parseAvailableCommands(params) : undefined;
                return skills === undefined ? Effect.void : Effect.asVoid(Deferred.succeed(commands, skills));
              },
            },
            () => Deferred.await(commands),
          ).pipe(
            Effect.mapError((err) => failed(err.message)),
            Effect.timeoutOrElse({
              duration: "20 seconds",
              orElse: () => Effect.fail(failed(serverMessages()("adapter.antigravitySkillsTimeout"))),
            }),
          );
        });

        const readUsage = runUsage.pipe(
          Effect.flatMap(antigravityUsageWindows),
          Effect.timeoutOrElse({
            duration: "30 seconds",
            orElse: () =>
              Effect.fail(new UsageReadFailed({ message: serverMessages()("adapter.antigravityUsageTimeout") })),
          }),
          Effect.withSpan("AntigravityAdapter.readUsage"),
        );

        return AntigravityAdapter.of({
          kind: "antigravity",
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
        const installed = findInstalled("antigravity", command);
        return AntigravityAdapter.layerWith(
          (input) =>
            installed.pipe(
              Effect.mapError(({ message }) => new AcpError({ message })),
              Effect.flatMap((found) => makeChildProcessTransport(spawner, found)(input)),
            ),
          Effect.asVoid(installed),
          installed.pipe(
            Effect.mapError(({ message }) => new UsageReadFailed({ message })),
            Effect.flatMap((found) => usageCommand(spawner, found)),
          ),
          antigravityConversations,
        );
      }),
    );
}

type AcpObject = { readonly [key: string]: unknown };

/** The answer to `session/new` or `session/resume`, which has to name the session. */
const requireSession = (answer: unknown): Effect.Effect<AcpObject & { readonly sessionId: string }, AcpError> =>
  Predicate.isObject(answer) && Predicate.isString(answer.sessionId)
    ? Effect.succeed({ ...answer, sessionId: answer.sessionId })
    : Effect.fail(new AcpError({ message: "ACP session response missing sessionId" }));

function splitLegacyCompoundModel(modelId: string):
  | {
      readonly baseModelId: string;
      readonly effort: EffortLevel;
    }
  | undefined {
  const [, baseModelId, effort] = /^(.+)-([a-z]+)$/.exec(modelId) ?? [];
  return baseModelId !== undefined && isEffortLevel(effort) ? { baseModelId, effort } : undefined;
}

function flattenConfigSelectOptions(raw: unknown): ReadonlyArray<AcpObject> {
  if (!Array.isArray(raw)) return [];
  const items: Array<AcpObject> = [];
  for (const entry of raw) {
    if (!Predicate.isObject(entry)) continue;
    if (Array.isArray(entry.options)) {
      for (const sub of entry.options) {
        if (Predicate.isObject(sub)) items.push(sub);
      }
    } else {
      items.push(entry);
    }
  }
  return items;
}

interface AcpConfigState {
  readonly hasModelConfig: boolean;
  readonly modelId: string | undefined;
  readonly models: ReadonlyArray<ProviderModel>;
  readonly hasEffortConfig: boolean;
  readonly effort: EffortLevel | undefined;
  readonly effortOptions: ReadonlyArray<EffortLevel>;
}

/** The configuration in the answer to a change of it. */
const configOf = (answer: unknown): AcpConfigState | undefined =>
  Predicate.isObject(answer) ? parseAcpConfigState(answer.configOptions) : undefined;

const toProviderModel = (id: string, { name, description }: AcpObject): ProviderModel => ({
  id,
  name: Predicate.isString(name) && name.trim() !== "" ? name : id,
  ...(Predicate.isString(description) && description.trim() !== "" ? { description } : {}),
});

function parseAcpConfigState(configOptions: unknown): AcpConfigState {
  let hasModelConfig = false;
  let modelId: string | undefined;
  const models: Array<ProviderModel> = [];

  let hasEffortConfig = false;
  let effort: EffortLevel | undefined;
  const effortOptions: Array<EffortLevel> = [];

  for (const entry of Array.isArray(configOptions) ? configOptions : []) {
    if (!Predicate.isObject(entry) || !Predicate.isString(entry.id)) continue;
    if (entry.id === "model") {
      hasModelConfig = true;
      if (Predicate.isString(entry.currentValue)) {
        modelId = entry.currentValue;
      }
      for (const opt of flattenConfigSelectOptions(entry.options)) {
        if (Predicate.isString(opt.value)) models.push(toProviderModel(opt.value, opt));
      }
    } else if (entry.id === "thought_level") {
      hasEffortConfig = true;
      effort = isEffortLevel(entry.currentValue) ? entry.currentValue : undefined;
      for (const opt of flattenConfigSelectOptions(entry.options)) {
        if (isEffortLevel(opt.value) && !effortOptions.includes(opt.value)) effortOptions.push(opt.value);
      }
    }
  }

  return { hasModelConfig, modelId, models, hasEffortConfig, effort, effortOptions };
}

type AcpModels = Omit<ProviderModelCatalog, "permissionModes">;

function parseCatalogModels(sessionResult: AcpObject): AcpModels {
  const config = parseAcpConfigState(sessionResult.configOptions);
  const legacy = parseLegacyModels(sessionResult.models);
  if (config.hasModelConfig && config.models.length > 0) {
    const effortsByBase = new Map<string, Set<EffortLevel>>();
    for (const m of legacy.models) {
      const split = splitLegacyCompoundModel(m.id);
      if (!split) continue;
      let set = effortsByBase.get(split.baseModelId);
      if (!set) {
        set = new Set<EffortLevel>();
        effortsByBase.set(split.baseModelId, set);
      }
      set.add(split.effort);
    }

    const models: Array<ProviderModel> = config.models.map((m) => {
      const fromLegacy = effortsByBase.get(m.id);
      const derivedEfforts =
        fromLegacy !== undefined
          ? EffortLevels.filter((level) => fromLegacy.has(level))
          : m.id === config.modelId && config.hasEffortConfig && config.effortOptions.length > 0
            ? config.effortOptions
            : undefined;
      return {
        ...m,
        ...(derivedEfforts !== undefined ? { supportedEfforts: derivedEfforts } : {}),
      };
    });
    return {
      models,
      defaultModelId: config.modelId ?? models[0]?.id ?? null,
      defaultEffort: config.effort ?? null,
    };
  }
  return legacy;
}

function parseLegacyModels(modelsObj: unknown): AcpModels {
  if (!Predicate.isObject(modelsObj)) {
    return { models: [], defaultModelId: null, defaultEffort: null };
  }
  const defaultModelId = Predicate.isString(modelsObj.currentModelId) ? modelsObj.currentModelId : null;
  const rawAvailable = Array.isArray(modelsObj.availableModels) ? modelsObj.availableModels : [];
  const models: Array<ProviderModel> = [];
  for (const item of rawAvailable) {
    if (Predicate.isObject(item) && Predicate.isString(item.modelId)) {
      models.push(toProviderModel(item.modelId, item));
    }
  }
  if (models.length === 0 && defaultModelId !== null) {
    models.push({ id: defaultModelId, name: defaultModelId });
  }
  return { models, defaultModelId, defaultEffort: null };
}

/** The commands an `available_commands_update` lists. ACP doesn't say where each comes from. */
function parseAvailableCommands(params: unknown): ReadonlyArray<ProviderSkill> | undefined {
  if (!Predicate.isObject(params) || !Predicate.isObject(params.update)) return undefined;
  const { update } = params;
  if (update.sessionUpdate !== "available_commands_update" || !Array.isArray(update.availableCommands)) {
    return undefined;
  }
  const skills = new Map<string, ProviderSkill>();
  for (const item of update.availableCommands) {
    if (!Predicate.isObject(item) || !Predicate.isString(item.name) || skills.has(item.name)) continue;
    skills.set(item.name, {
      name: item.name,
      description: Predicate.isString(item.description) ? item.description : "",
      builtin: false,
    });
  }
  return [...skills.values()];
}

function extractChunkText(content: unknown): string {
  if (Predicate.isObject(content) && content.type === "text" && Predicate.isString(content.text)) {
    return content.text;
  }
  return "";
}

const isToolOver = ({ status }: AcpObject): boolean => status === "completed" || status === "failed";

/** The server's own tool that the agent calls through a tool for all of MCP; undefined for any other call. */
function ownTool({ name, rawInput, args }: AcpObject): { readonly name: string; readonly input: unknown } | undefined {
  const call = rawInput ?? args;
  return name === "call_mcp_tool" &&
    Predicate.isObject(call) &&
    call.ServerName === MCP_SERVER_NAME &&
    Predicate.isString(call.ToolName) &&
    OWN_TOOLS.includes(call.ToolName)
    ? { name: ownToolCall(call.ToolName), input: call.Arguments ?? {} }
    : undefined;
}

function toolDisplayName(obj: AcpObject): string {
  const own = ownTool(obj);
  if (own !== undefined) return own.name;
  if (Predicate.isString(obj.name) && obj.name !== "") return obj.name;
  if (Predicate.isString(obj.title) && obj.title !== "") return obj.title;
  if (Predicate.isString(obj.kind) && obj.kind !== "") return obj.kind;
  return "Tool";
}

const toolInputValue = (obj: AcpObject): unknown => ownTool(obj)?.input ?? obj.rawInput ?? obj.args ?? {};

interface PermissionOption {
  readonly optionId: string;
  readonly name?: string;
  readonly kind?: string;
}

function parsePermissionOptions(rawOptions: ReadonlyArray<unknown>): ReadonlyArray<PermissionOption> {
  const result: Array<PermissionOption> = [];
  for (const item of rawOptions) {
    if (!Predicate.isObject(item) || !Predicate.isString(item.optionId)) continue;
    result.push({
      optionId: item.optionId,
      ...(Predicate.isString(item.name) ? { name: item.name } : {}),
      ...(Predicate.isString(item.kind) ? { kind: item.kind } : {}),
    });
  }
  return result;
}

function normalizeAcpOptionKind(option: PermissionOption): ApprovalOptionKind {
  switch (option.kind) {
    case "allow_once":
    case "allow_always":
    case "reject_once":
    case "reject_always":
      return option.kind;
    default: {
      const text = `${option.optionId} ${option.name ?? ""}`;
      if (/(deny|reject)/i.test(text)) {
        return /always/i.test(text) ? "reject_always" : "reject_once";
      }
      return /always/i.test(text) ? "allow_always" : "allow_once";
    }
  }
}

function defaultAcpOptionLabel(kind: ApprovalOptionKind): string {
  const t = serverMessages();
  switch (kind) {
    case "allow_once":
      return t("approval.allowOnce");
    case "allow_always":
      return t("approval.allowAlways");
    case "reject_once":
      return t("approval.rejectOnce");
    case "reject_always":
      return t("approval.rejectAlways");
  }
}

function toApprovalOptions(parsedOptions: ReadonlyArray<PermissionOption>): ReadonlyArray<ApprovalOption> {
  return parsedOptions.map((o) => {
    const kind = normalizeAcpOptionKind(o);
    const label = o.name !== undefined && o.name.trim() !== "" ? o.name : defaultAcpOptionLabel(kind);
    return {
      id: o.optionId,
      label,
      kind,
    };
  });
}

function extractToolOutput(rawOutput: unknown, content: unknown): string {
  if (Predicate.isString(rawOutput)) return rawOutput;
  if (Predicate.isObject(rawOutput) && Predicate.isString(rawOutput.output)) {
    return rawOutput.output;
  }
  if (rawOutput !== undefined && rawOutput !== null) {
    return JSON.stringify(rawOutput, null, 2);
  }
  if (Array.isArray(content)) {
    const parts: Array<string> = [];
    for (const item of content) {
      if (!Predicate.isObject(item)) continue;
      if (
        item.type === "content" &&
        Predicate.isObject(item.content) &&
        item.content.type === "text" &&
        Predicate.isString(item.content.text)
      ) {
        parts.push(item.content.text);
      } else if (item.type === "text" && Predicate.isString(item.text)) {
        parts.push(item.text);
      } else if (item.type === "diff" && Predicate.isString(item.path)) {
        parts.push(`[diff: ${item.path}]`);
      } else if (item.type === "terminal" && Predicate.isString(item.terminalId)) {
        parts.push(`[terminal: ${item.terminalId}]`);
      }
    }
    return parts.join("\n");
  }
  return "";
}
