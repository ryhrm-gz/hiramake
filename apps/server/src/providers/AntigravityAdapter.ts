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
  Path,
  Predicate,
  Result,
  Scope,
  Semaphore,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import {
  ApprovalNotFound,
  type ApprovalOption,
  type ApprovalOptionKind,
  type EffortLevel,
  EffortLevels,
  parseFileMentions,
  ProviderSkillsFailed,
  ThreadNotFound,
  TurnInProgress,
  type AppEvent,
  type Decision,
  type PermissionMode,
  type ProviderModel,
  type ProviderSkill,
} from "@hiramake/protocol";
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
  type StartSessionInput,
  TextGenerationFailed,
  textGenerationTimeout,
  type TurnInput,
  messageSent,
  UsageReadFailed,
} from "./ProviderAdapter";
import { antigravityUsageWindows, type UsageOutput, usageCommand } from "./antigravityUsage";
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
  readonly scope: Scope.Closeable;
  readonly modeLock: Semaphore.Semaphore;
  readonly onUnexpectedExit: (() => Effect.Effect<void>) | undefined;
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
  supportedEffortsForActiveModel: ReadonlyArray<EffortLevel> | undefined;
  bypassPermissions: boolean;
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
  /** What the next message tells a new session of the conversation, when the one to resume was gone. */
  history: string | null;
  pendingMessage: string;
  pendingThinking: string;
  readonly startedTools: Set<string>;
  readonly completedTools: Set<string>;
  readonly approvals: Map<string, Deferred.Deferred<ApprovalAnswer>>;
}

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

const argsForBypass = (baseArgs: ReadonlyArray<string>, bypass: boolean): ReadonlyArray<string> =>
  !bypass || baseArgs.includes("--dangerously-skip-permissions")
    ? baseArgs
    : [...baseArgs, "--dangerously-skip-permissions"];

export interface AntigravityAdapterOptions {
  readonly command?: string;
  readonly args?: ReadonlyArray<string>;
}

/**
 * Wraps Google Antigravity CLI (`agy acp`) over ACP JSON-RPC 2.0 stdio.
 */
export class AntigravityAdapter extends Context.Service<AntigravityAdapter, ProviderAdapter>()(
  "hiramake/server/providers/AntigravityAdapter",
) {
  /** `transportFactory` and `runUsage` are swappable so tests can run without spawning `agy`. */
  static readonly layerWith = (
    transportFactory: AcpTransportFactory,
    options?: AntigravityAdapterOptions,
    checkInstalled: ProviderAdapter["checkInstalled"] = Effect.void,
    runUsage: Effect.Effect<UsageOutput, UsageReadFailed> = Effect.fail(new UsageReadFailed({ message: "No agy" })),
  ) =>
    Layer.effect(
      AntigravityAdapter,
      Effect.gen(function* () {
        const command = options?.command ?? "agy";
        const args = options?.args ?? ["acp"];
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

        // -------------------------------------------------------------------
        // Approvals
        // -------------------------------------------------------------------

        const settleApproval = Effect.fnUntraced(function* (s: Session, requestId: string, answer: ApprovalAnswer) {
          const deferred = s.approvals.get(requestId);
          if (!deferred) return false;
          s.approvals.delete(requestId);
          yield* emit({
            _tag: "ApprovalResolved",
            threadId: s.threadId,
            requestId,
            decision: answer.decision,
            ...(answer.optionId !== undefined ? { optionId: answer.optionId } : {}),
          });
          yield* Deferred.succeed(deferred, answer);
          return true;
        });

        const cancelAllApprovals = (s: Session) =>
          Effect.forEach(
            [...s.approvals.keys()],
            (id) => settleApproval(s, id, { decision: "deny", cancelled: true }),
            { discard: true },
          );

        // -------------------------------------------------------------------
        // Stream flushing & turn lifecycle
        // -------------------------------------------------------------------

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
          s.turnId = null;
          s.interruptRequested = false;
          yield* cancelAllApprovals(s);
          yield* emit({
            _tag: "TurnCompleted",
            threadId: s.threadId,
            turnId,
            status,
            ...(extra.error !== undefined ? { error: extra.error } : {}),
            ...(extra.durationMs !== undefined ? { durationMs: extra.durationMs } : {}),
          });
        });

        const closeConnScope = Effect.fnUntraced(function* (s: Session) {
          const conn = s.conn;
          const connScope = s.connScope;
          s.conn = undefined;
          s.connScope = undefined;
          if (conn) {
            yield* Effect.ignore(conn.close);
          }
          if (connScope) {
            yield* Effect.ignore(Scope.close(connScope, Exit.void));
          }
        });

        const handleUnexpectedClose = Effect.fnUntraced(function* (
          s: Session,
          err: AcpError,
          onUnexpectedExit: (() => Effect.Effect<void>) | undefined,
        ) {
          if (s.closed) return;
          s.closed = true;
          s.generation++;
          sessions.delete(s.threadId);
          yield* Deferred.fail(s.ready, err);
          yield* emit({ _tag: "ProviderError", threadId: s.threadId, message: err.message });
          yield* finishTurn(s, "error", { error: err.message });
          yield* closeConnScope(s);
          yield* Effect.ignore(Scope.close(s.scope, Exit.void));
          if (onUnexpectedExit) yield* onUnexpectedExit();
        });

        // -------------------------------------------------------------------
        // ACP notifications & server-initiated requests
        // -------------------------------------------------------------------

        const handleNotification = Effect.fnUntraced(function* (s: Session, method: string, params: unknown) {
          if (method !== "session/update" || !Predicate.isObject(params) || !Predicate.isObject(params.update)) {
            return;
          }
          const update = params.update;
          const sessionUpdate =
            "sessionUpdate" in update && Predicate.isString(update.sessionUpdate) ? update.sessionUpdate : undefined;
          if (!sessionUpdate) return;

          switch (sessionUpdate) {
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
              const toolCallId = update.toolCallId;
              yield* flushStreams(s);
              if (!s.startedTools.has(toolCallId)) {
                s.startedTools.add(toolCallId);
                yield* emit({
                  _tag: "ToolStarted",
                  threadId: s.threadId,
                  turnId: s.turnId,
                  toolUseId: toolCallId,
                  name: toolDisplayName(update),
                  input: toolInputValue(update),
                });
              }
              if ((update.status === "completed" || update.status === "failed") && !s.completedTools.has(toolCallId)) {
                s.completedTools.add(toolCallId);
                yield* emit({
                  _tag: "ToolCompleted",
                  threadId: s.threadId,
                  turnId: s.turnId,
                  toolUseId: toolCallId,
                  isError: update.status === "failed",
                  output: extractToolOutput(update.rawOutput, update.content),
                });
              }
              return;
            }
            case "tool_call_update": {
              if (!s.turnId || !Predicate.isString(update.toolCallId)) return;
              const toolCallId = update.toolCallId;
              if (update.status !== "completed" && update.status !== "failed") return;
              if (s.completedTools.has(toolCallId)) return;
              s.completedTools.add(toolCallId);
              if (!s.startedTools.has(toolCallId)) {
                yield* flushStreams(s);
                s.startedTools.add(toolCallId);
                yield* emit({
                  _tag: "ToolStarted",
                  threadId: s.threadId,
                  turnId: s.turnId,
                  toolUseId: toolCallId,
                  name: toolDisplayName(update),
                  input: toolInputValue(update),
                });
              }
              yield* emit({
                _tag: "ToolCompleted",
                threadId: s.threadId,
                turnId: s.turnId,
                toolUseId: toolCallId,
                isError: update.status === "failed",
                output: extractToolOutput(update.rawOutput, update.content),
              });
              return;
            }
            case "current_mode_update": {
              if (s.bypassPermissions) return;
              const pm = fromAcpModeId(update.currentModeId);
              if (pm !== undefined && pm !== s.currentPermissionMode) {
                s.currentPermissionMode = pm;
                if (s.initialized) {
                  yield* emit({ _tag: "PermissionModeChanged", threadId: s.threadId, permissionMode: pm });
                }
              }
              return;
            }
            case "config_option_update": {
              const next = parseAcpConfigState(update.configOptions);
              if (next.hasModelConfig) {
                s.supportsConfigOptions = true;
                if (next.modelId !== undefined && next.modelId !== s.activeModel) {
                  s.activeModel = next.modelId;
                  if (s.initialized) {
                    yield* emit({ _tag: "ModelChanged", threadId: s.threadId, model: next.modelId });
                  }
                }
              }
              s.supportedEffortsForActiveModel = next.hasEffortConfig ? next.effortOptions : undefined;
              if (next.hasEffortConfig && next.effort !== undefined && next.effort !== s.activeEffort) {
                s.activeEffort = next.effort;
                if (s.initialized) {
                  yield* emit({ _tag: "EffortChanged", threadId: s.threadId, effort: next.effort });
                }
              } else if (!next.hasEffortConfig) {
                s.activeEffort = undefined;
              }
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
          const rawOptions = Array.isArray(paramObj.options) ? paramObj.options : [];
          const parsedOptions = parsePermissionOptions(rawOptions);

          const allowOptionId =
            parsedOptions.find((o) => o.kind === "allow_once")?.optionId ??
            parsedOptions.find((o) => o.kind === "allow_always")?.optionId ??
            parsedOptions.find((o) => /allow/i.test(o.optionId))?.optionId ??
            parsedOptions[0]?.optionId;
          const denyOptionId =
            parsedOptions.find((o) => o.kind === "reject_once")?.optionId ??
            parsedOptions.find((o) => o.kind === "reject_always")?.optionId ??
            parsedOptions.find((o) => /deny|reject/i.test(o.optionId))?.optionId ??
            parsedOptions.at(-1)?.optionId;

          const approvalOptions = toApprovalOptions(parsedOptions);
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
            ...(approvalOptions.length > 0 ? { options: approvalOptions } : {}),
          });

          const answer = yield* Deferred.await(deferred);
          if (answer.cancelled) {
            return { outcome: { outcome: "cancelled" } };
          }
          if (answer.optionId !== undefined && parsedOptions.some((o) => o.optionId === answer.optionId)) {
            return { outcome: { outcome: "selected", optionId: answer.optionId } };
          }
          if (answer.decision === "allow" && allowOptionId !== undefined) {
            return { outcome: { outcome: "selected", optionId: allowOptionId } };
          }
          if (denyOptionId !== undefined) {
            return { outcome: { outcome: "selected", optionId: denyOptionId } };
          }
          return { outcome: { outcome: "cancelled" } };
        });

        // -------------------------------------------------------------------
        // Connection lifecycle
        // -------------------------------------------------------------------

        const openConnection = Effect.fnUntraced(function* (
          s: Session,
          opts: {
            readonly resumeSessionId?: string | undefined;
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
            let connAttached = false;
            const transport = yield* transportFactory({
              command,
              args: argsForBypass(args, opts.bypass),
              cwd: s.cwd,
            }).pipe(
              Effect.tap((t) =>
                Scope.addFinalizer(
                  connScope,
                  Effect.suspend(() => (connAttached ? Effect.void : Effect.ignore(t.close))),
                ),
              ),
            );

            const conn = yield* connectAcp({
              transport,
              onNotification: (method, params) => handleNotification(s, method, params),
              onRequest: (method, params) => handleServerRequest(s, method, params),
              onClosed: (err) =>
                s.closed || gen !== s.generation
                  ? Effect.void
                  : handleUnexpectedClose(
                      s,
                      err ?? new AcpError({ message: "ACP セッションが予期せず終了しました" }),
                      s.onUnexpectedExit,
                    ),
            }).pipe(Scope.provide(connScope));

            connAttached = true;
            s.conn = conn;

            const initialized = yield* conn.request("initialize", {
              protocolVersion: 1,
              clientCapabilities: {},
              clientInfo: { name: "hiramake", version: "0.0.1" },
            });
            const capabilities = parseCapabilities(initialized);
            s.supportsImages = capabilities.images;

            const sessionParams = {
              cwd: s.cwd,
              mcpServers: [],
              // Lets the agent read attached files without asking.
              ...(capabilities.additionalDirectories ? { additionalDirectories: [s.attachmentsDirectory] } : {}),
            };
            const newSession = conn.request("session/new", sessionParams);
            const sessionResult = opts.resumeSessionId
              ? yield* conn.request("session/resume", { sessionId: opts.resumeSessionId, ...sessionParams }).pipe(
                  // The agent asks for another try when it can't read a session, and gives the same
                  // answer for one that is gone.
                  Effect.retry({ times: 1 }),
                  Effect.catch(() =>
                    Effect.gen(function* () {
                      const result = yield* newSession;
                      // The message that waits for this session is in the log already, and is sent itself.
                      const earlier = (yield* store.threadEvents(s.threadId, 0)).filter(
                        ({ event }) => !("turnId" in event) || event.turnId !== s.turnId,
                      );
                      s.history = sessionHistory(earlier);
                      return result;
                    }),
                  ),
                )
              : yield* newSession;

            if (!Predicate.isObject(sessionResult) || !Predicate.isString(sessionResult.sessionId)) {
              return yield* new AcpError({ message: "ACP session response missing sessionId" });
            }
            const sessionId = sessionResult.sessionId;

            const initialConfig = parseAcpConfigState(sessionResult.configOptions);
            const supportsModelConfig = initialConfig.hasModelConfig;
            let supportsEffortConfig = initialConfig.hasEffortConfig;
            let supportedEfforts = initialConfig.hasEffortConfig ? initialConfig.effortOptions : undefined;

            let activeModel = supportsModelConfig
              ? (initialConfig.modelId ?? opts.requestedModel ?? "antigravity")
              : Predicate.isObject(sessionResult.models) && Predicate.isString(sessionResult.models.currentModelId)
                ? sessionResult.models.currentModelId
                : (opts.requestedModel ?? "antigravity");
            let activeEffort: EffortLevel | undefined = initialConfig.effort;

            const serverMode = Predicate.isObject(sessionResult.modes)
              ? fromAcpModeId(sessionResult.modes.currentModeId)
              : undefined;

            if (supportsModelConfig) {
              let targetModel = opts.requestedModel;
              let derivedEffortFromModel: EffortLevel | undefined = undefined;
              if (targetModel !== undefined && !initialConfig.models.some((m) => m.id === targetModel)) {
                const split = splitLegacyCompoundModel(targetModel);
                if (split && initialConfig.models.some((m) => m.id === split.baseModelId)) {
                  targetModel = split.baseModelId;
                  derivedEffortFromModel = split.effort;
                }
              }

              if (targetModel && targetModel !== activeModel) {
                yield* conn
                  .request("session/set_config_option", {
                    sessionId,
                    configId: "model",
                    value: targetModel,
                  })
                  .pipe(
                    Effect.matchEffect({
                      onSuccess: (res) =>
                        Effect.sync(() => {
                          const updated = Predicate.isObject(res) ? parseAcpConfigState(res.configOptions) : undefined;
                          activeModel = updated?.modelId ?? targetModel;
                          if (updated) {
                            supportsEffortConfig = updated.hasEffortConfig;
                            supportedEfforts = updated.hasEffortConfig ? updated.effortOptions : undefined;
                            activeEffort = updated.hasEffortConfig ? updated.effort : undefined;
                          }
                        }),
                      onFailure: (err) =>
                        emit({
                          _tag: "ProviderError",
                          threadId: s.threadId,
                          message: `Model「${targetModel}」の設定に失敗しました: ${err.message}`,
                        }),
                    }),
                  );
              }

              const desiredEffort = opts.requestedEffort ?? derivedEffortFromModel;
              if (desiredEffort !== undefined && supportsEffortConfig) {
                const targetEffort =
                  supportedEfforts && supportedEfforts.length > 0 && !supportedEfforts.includes(desiredEffort)
                    ? clampEffortToSupported(desiredEffort, supportedEfforts)
                    : desiredEffort;
                if (targetEffort !== undefined && targetEffort !== activeEffort) {
                  yield* conn
                    .request("session/set_config_option", {
                      sessionId,
                      configId: "thought_level",
                      value: targetEffort,
                    })
                    .pipe(
                      Effect.matchEffect({
                        onSuccess: (res) =>
                          Effect.sync(() => {
                            const updated = Predicate.isObject(res)
                              ? parseAcpConfigState(res.configOptions)
                              : undefined;
                            if (updated?.hasEffortConfig) {
                              supportedEfforts = updated.effortOptions;
                              activeEffort = updated.effort ?? targetEffort;
                            } else {
                              activeEffort = targetEffort;
                            }
                          }),
                        onFailure: (err) =>
                          emit({
                            _tag: "ProviderError",
                            threadId: s.threadId,
                            message: `Effort「${targetEffort}」の設定に失敗しました: ${err.message}`,
                          }),
                      }),
                    );
                }
              }
            } else if (opts.requestedModel && opts.requestedModel !== activeModel) {
              yield* conn.request("session/set_model", { sessionId, modelId: opts.requestedModel }).pipe(
                Effect.matchEffect({
                  onSuccess: () =>
                    Effect.sync(() => {
                      activeModel = opts.requestedModel!;
                    }),
                  onFailure: (err) =>
                    emit({
                      _tag: "ProviderError",
                      threadId: s.threadId,
                      message: `Model「${opts.requestedModel}」の設定に失敗しました: ${err.message}`,
                    }),
                }),
              );
            }

            let effectiveMode: PermissionMode = serverMode ?? "default";
            if (opts.bypass) {
              effectiveMode = "bypassPermissions";
            } else if (opts.requestedMode !== undefined) {
              const modeId = toAcpModeId(opts.requestedMode);
              if (modeId === undefined) {
                yield* emit({
                  _tag: "ProviderError",
                  threadId: s.threadId,
                  message: `権限モード「${opts.requestedMode}」は Antigravity ではサポートされていません`,
                });
              } else if (opts.requestedMode !== serverMode) {
                yield* conn.request("session/set_mode", { sessionId, modeId }).pipe(
                  Effect.matchEffect({
                    onSuccess: () =>
                      Effect.sync(() => {
                        effectiveMode = opts.requestedMode!;
                      }),
                    onFailure: (err) =>
                      emit({
                        _tag: "ProviderError",
                        threadId: s.threadId,
                        message: `権限モードの変更に失敗しました: ${err.message}`,
                      }),
                  }),
                );
              } else {
                effectiveMode = opts.requestedMode;
              }
            }

            if (s.closed || gen !== s.generation) {
              if (s.connScope === connScope) {
                s.connScope = undefined;
                s.conn = undefined;
              }
              yield* Effect.ignore(Scope.close(connScope, Exit.void));
              return null;
            }

            s.acpSessionId = sessionId;
            s.activeModel = activeModel;
            s.activeEffort = activeEffort;
            s.supportsConfigOptions = supportsModelConfig;
            s.supportedEffortsForActiveModel = supportedEfforts;
            s.bypassPermissions = opts.bypass;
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
                yield* Effect.ignore(Scope.close(connScope, Exit.void));
              }),
            ),
          );
        });

        // -------------------------------------------------------------------
        // ProviderAdapter
        // -------------------------------------------------------------------

        const stopSession = Effect.fn("AntigravityAdapter.stopSession")(function* (threadId: string) {
          const s = yield* get(threadId);
          s.closed = true;
          s.generation++;
          sessions.delete(threadId);
          yield* Deferred.fail(s.ready, new AcpError({ message: "Session stopped" }));
          yield* cancelAllApprovals(s);
          yield* finishTurn(s, "interrupted");
          if (s.conn && s.acpSessionId) {
            yield* s.conn
              .request("session/close", { sessionId: s.acpSessionId })
              .pipe(Effect.timeoutOption("500 millis"), Effect.ignore);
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
          const bypass = input.permissionMode === "bypassPermissions";
          const s: Session = {
            threadId: input.threadId,
            cwd: input.cwd,
            attachmentsDirectory: input.attachmentsDirectory,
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
            supportedEffortsForActiveModel: undefined,
            bypassPermissions: bypass,
            turnId: null,
            turnStartedAt: 0,
            openPrompts: 0,
            promptLock,
            interruptRequested: false,
            closed: false,
            initialized: false,
            currentPermissionMode: undefined,
            history: null,
            pendingMessage: "",
            pendingThinking: "",
            startedTools: new Set(),
            completedTools: new Set(),
            approvals: new Map(),
          };
          sessions.set(input.threadId, s);

          const startup = openConnection(s, {
            resumeSessionId: input.resumeSessionId,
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
              onFailure: (err) => handleUnexpectedClose(s, err, input.onUnexpectedExit),
            }),
          );

          yield* FiberMap.run(fibers, input.threadId)(startup);
        });

        /**
         * The message, an ACP link to each file or folder it mentions that exists, the files sent with it, and
         * the conversation before it if the session has to be told. The message stays first, where a skill is.
         */
        const promptBlocks = Effect.fnUntraced(function* (
          s: Session,
          { text, files }: TurnInput,
          history: string | null,
        ) {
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
            ...(history !== null ? [{ type: "text", text: history }] : []),
          ];
        });

        /** The agent's answer to a prompt, once that has been sent; null if the turn was over before. */
        const sendPrompt = Effect.fnUntraced(function* (s: Session, input: TurnInput) {
          const ready = yield* Deferred.await(s.ready).pipe(Effect.orElseSucceed(() => null));
          if (!ready || s.closed || s.interruptRequested) return null;
          const { history } = s;
          s.history = null;
          if (history !== null) yield* emit({ _tag: "SessionRebuilt", threadId: s.threadId });
          const prompt = yield* promptBlocks(s, input, history);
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
          else if (stopReason === "refusal") yield* finishPrompts(s, "error", "リクエストが拒否されました");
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
          const found = yield* settleApproval(s, requestId, {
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

              const wantBypass = permissionMode === "bypassPermissions";
              const modeId = toAcpModeId(permissionMode);
              if (!wantBypass && modeId === undefined) {
                yield* emit({
                  _tag: "ProviderError",
                  threadId,
                  message: `権限モード「${permissionMode}」は Antigravity ではサポートされていません`,
                });
                return;
              }

              const ready = yield* Deferred.await(s.ready).pipe(
                Effect.matchEffect({
                  onSuccess: (r) => Effect.succeed(r),
                  onFailure: (err) =>
                    emit({
                      _tag: "ProviderError",
                      threadId,
                      message: `権限モードの変更に失敗しました: ${err.message}`,
                    }).pipe(Effect.as(null)),
                }),
              );
              if (!ready || s.closed) return;

              if (wantBypass === s.bypassPermissions) {
                if (wantBypass) return;
                yield* ready.conn.request("session/set_mode", { sessionId: ready.sessionId, modeId: modeId! }).pipe(
                  Effect.matchEffect({
                    onSuccess: () => {
                      if (s.currentPermissionMode === permissionMode) return Effect.void;
                      s.currentPermissionMode = permissionMode;
                      return emit({ _tag: "PermissionModeChanged", threadId, permissionMode });
                    },
                    onFailure: (err) =>
                      emit({
                        _tag: "ProviderError",
                        threadId,
                        message: `権限モードの変更に失敗しました: ${err.message}`,
                      }),
                  }),
                );
                return;
              }

              if (s.turnId !== null) {
                yield* emit({
                  _tag: "ProviderError",
                  threadId,
                  message: "ターン実行中は bypassPermissions の切り替えができません",
                });
                return;
              }

              const nextReady = yield* Deferred.make<ReadySession, AcpError>();
              s.ready = nextReady;
              s.generation++;
              s.initialized = false;

              yield* ready.conn
                .request("session/close", { sessionId: ready.sessionId })
                .pipe(Effect.timeoutOption("500 millis"), Effect.ignore);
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
                      yield* handleUnexpectedClose(s, err, s.onUnexpectedExit);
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

              const ready = yield* Deferred.await(s.ready).pipe(
                Effect.matchEffect({
                  onSuccess: (r) => Effect.succeed(r),
                  onFailure: (err) =>
                    emit({
                      _tag: "ProviderError",
                      threadId,
                      message: `Model の変更に失敗しました: ${err.message}`,
                    }).pipe(Effect.as(null)),
                }),
              );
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
                      onSuccess: (res) =>
                        Effect.gen(function* () {
                          const config = Predicate.isObject(res) ? parseAcpConfigState(res.configOptions) : undefined;
                          const resolvedModel = config?.modelId ?? model;
                          if (resolvedModel !== s.activeModel) {
                            s.activeModel = resolvedModel;
                            yield* emit({ _tag: "ModelChanged", threadId, model: resolvedModel });
                          }
                          if (config?.hasEffortConfig) {
                            s.supportedEffortsForActiveModel = config.effortOptions;
                            if (config.effort !== undefined && config.effort !== s.activeEffort) {
                              s.activeEffort = config.effort;
                              yield* emit({ _tag: "EffortChanged", threadId, effort: config.effort });
                            }
                          } else if (config !== undefined) {
                            s.supportedEffortsForActiveModel = undefined;
                            s.activeEffort = undefined;
                          }
                        }),
                      onFailure: (err) =>
                        emit({
                          _tag: "ProviderError",
                          threadId,
                          message: `Model の変更に失敗しました: ${err.message}`,
                        }),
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
                  onFailure: (err) =>
                    emit({
                      _tag: "ProviderError",
                      threadId,
                      message: `Model の変更に失敗しました: ${err.message}`,
                    }),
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

              const ready = yield* Deferred.await(s.ready).pipe(
                Effect.matchEffect({
                  onSuccess: (r) => Effect.succeed(r),
                  onFailure: (err) =>
                    emit({
                      _tag: "ProviderError",
                      threadId,
                      message: `Effort の変更に失敗しました: ${err.message}`,
                    }).pipe(Effect.as(null)),
                }),
              );
              if (!ready || s.closed) return;
              if (!s.supportsConfigOptions) {
                yield* emit({
                  _tag: "ProviderError",
                  threadId,
                  message: "Antigravity ACP サーバーは Effort の変更に対応していません",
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
                    onSuccess: (res) =>
                      Effect.gen(function* () {
                        const config = Predicate.isObject(res) ? parseAcpConfigState(res.configOptions) : undefined;
                        const resolvedEffort = config?.effort ?? effort;
                        if (config?.hasEffortConfig) {
                          s.supportedEffortsForActiveModel = config.effortOptions;
                        }
                        if (resolvedEffort !== s.activeEffort) {
                          s.activeEffort = resolvedEffort;
                          yield* emit({ _tag: "EffortChanged", threadId, effort: resolvedEffort });
                        }
                      }),
                    onFailure: (err) =>
                      emit({
                        _tag: "ProviderError",
                        threadId,
                        message: `Effort の変更に失敗しました: ${err.message}`,
                      }),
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
            readonly opened: { readonly [key: string]: unknown };
          }) => Effect.Effect<A, AcpError>,
        ) =>
          Effect.scoped(
            Effect.gen(function* () {
              let connAttached = false;
              const transport = yield* transportFactory({ command, args, cwd }).pipe(
                Effect.tap((t) =>
                  Effect.addFinalizer(() =>
                    Effect.suspend(() => (connAttached ? Effect.void : Effect.ignore(t.close))),
                  ),
                ),
              );

              const conn = yield* connectAcp({
                transport,
                onNotification: handlers.onNotification ?? (() => Effect.void),
                onRequest:
                  handlers.onRequest ??
                  (() => Effect.fail(new AcpError({ code: -32601, message: "Unsupported outside a thread" }))),
                onClosed: () => Effect.void,
              });
              connAttached = true;

              yield* conn.request("initialize", {
                protocolVersion: 1,
                clientCapabilities: {},
                clientInfo: { name: "hiramake", version: "0.0.1" },
              });

              const sessionResult = yield* conn.request("session/new", { cwd, mcpServers: [] });

              if (!Predicate.isObject(sessionResult) || !Predicate.isString(sessionResult.sessionId)) {
                return yield* new AcpError({ message: "ACP session response missing sessionId" });
              }

              const { sessionId } = sessionResult;
              const result = yield* use({ conn, sessionId, opened: sessionResult });

              yield* conn
                .request("session/close", { sessionId })
                .pipe(Effect.timeoutOption("500 millis"), Effect.ignore);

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
              yield* conn.request("session/set_mode", { sessionId, modeId: toAcpModeId("default") });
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
              const level = effort === undefined ? undefined : clampEffortToSupported(effort, config.effortOptions);
              if (level !== undefined && level !== config.effort) {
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
                return yield* new AcpError({ message: `Antigravity が応答を中断しました: ${String(stopReason)}` });
              }
              return text;
            }),
          ).pipe(
            Effect.mapError((err) => new TextGenerationFailed({ message: err.message })),
            Effect.timeoutOrElse({
              duration: textGenerationTimeout,
              orElse: () =>
                Effect.fail(new TextGenerationFailed({ message: "Antigravity の応答がタイムアウトしました" })),
            }),
          );
        });

        const listModels = Effect.fn("AntigravityAdapter.listModels")(function* () {
          return yield* withProbe(process.cwd(), {}, ({ opened }) => Effect.succeed(parseAcpCatalog(opened))).pipe(
            Effect.mapError((err) => new ProviderModelsFetchError({ message: err.message })),
            Effect.timeoutOrElse({
              duration: "20 seconds",
              orElse: () =>
                Effect.fail(
                  new ProviderModelsFetchError({ message: "Antigravity のモデル一覧取得がタイムアウトしました" }),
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
              orElse: () => Effect.fail(failed("Antigravity のスキル一覧取得がタイムアウトしました")),
            }),
          );
        });

        const readUsage = runUsage.pipe(
          Effect.flatMap(antigravityUsageWindows),
          Effect.timeoutOrElse({
            duration: "30 seconds",
            orElse: () =>
              Effect.fail(new UsageReadFailed({ message: "Antigravity の使用量の取得がタイムアウトしました" })),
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

  static readonly layer = (options?: AntigravityAdapterOptions) =>
    Layer.unwrap(
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const transport = makeChildProcessTransport(spawner);
        const installed = findInstalled("antigravity", "Antigravity CLI", options?.command ?? "agy");
        return AntigravityAdapter.layerWith(
          (input) =>
            installed.pipe(
              Effect.mapError(({ message }) => new AcpError({ message })),
              Effect.flatMap((command) => transport({ ...input, command })),
            ),
          options,
          Effect.asVoid(installed),
          installed.pipe(
            Effect.mapError(({ message }) => new UsageReadFailed({ message })),
            Effect.flatMap((command) => usageCommand(spawner, command)),
          ),
        );
      }),
    );
}

function toEffortLevel(value: unknown): EffortLevel | undefined {
  switch (value) {
    case "low":
    case "medium":
    case "high":
    case "xhigh":
    case "max":
      return value;
    default:
      return undefined;
  }
}

function clampEffortToSupported(desired: EffortLevel, supported: ReadonlyArray<EffortLevel>): EffortLevel | undefined {
  if (supported.length === 0) return undefined;
  if (supported.includes(desired)) return desired;
  const desiredIdx = EffortLevels.indexOf(desired);
  for (let i = desiredIdx - 1; i >= 0; i--) {
    const candidate = EffortLevels[i]!;
    if (supported.includes(candidate)) return candidate;
  }
  return supported[0];
}

function splitLegacyCompoundModel(modelId: string):
  | {
      readonly baseModelId: string;
      readonly effort: EffortLevel;
    }
  | undefined {
  const match = /^(.*)-(low|medium|high|xhigh|max)$/.exec(modelId);
  if (!match || !match[1] || !match[2]) return undefined;
  const effort = toEffortLevel(match[2]);
  if (effort === undefined) return undefined;
  return { baseModelId: match[1], effort };
}

function flattenConfigSelectOptions(raw: unknown): ReadonlyArray<{ readonly [key: string]: unknown }> {
  if (!Array.isArray(raw)) return [];
  const items: Array<{ readonly [key: string]: unknown }> = [];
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

function parseAcpConfigState(configOptions: unknown): AcpConfigState {
  if (!Array.isArray(configOptions)) {
    return {
      hasModelConfig: false,
      modelId: undefined,
      models: [],
      hasEffortConfig: false,
      effort: undefined,
      effortOptions: [],
    };
  }

  let hasModelConfig = false;
  let modelId: string | undefined;
  const models: Array<ProviderModel> = [];

  let hasEffortConfig = false;
  let effort: EffortLevel | undefined;
  const effortOptions: Array<EffortLevel> = [];

  for (const entry of configOptions) {
    if (!Predicate.isObject(entry) || !Predicate.isString(entry.id)) continue;
    if (entry.id === "model") {
      hasModelConfig = true;
      if (Predicate.isString(entry.currentValue)) {
        modelId = entry.currentValue;
      }
      for (const opt of flattenConfigSelectOptions(entry.options)) {
        if (!Predicate.isString(opt.value)) continue;
        const name = Predicate.isString(opt.name) && opt.name.trim() !== "" ? opt.name : opt.value;
        const description =
          Predicate.isString(opt.description) && opt.description.trim() !== "" ? opt.description : undefined;
        models.push({
          id: opt.value,
          name,
          ...(description !== undefined ? { description } : {}),
        });
      }
    } else if (entry.id === "thought_level") {
      hasEffortConfig = true;
      effort = toEffortLevel(entry.currentValue);
      for (const opt of flattenConfigSelectOptions(entry.options)) {
        const level = toEffortLevel(opt.value);
        if (level !== undefined && !effortOptions.includes(level)) {
          effortOptions.push(level);
        }
      }
    }
  }

  return { hasModelConfig, modelId, models, hasEffortConfig, effort, effortOptions };
}

function parseAcpCatalog(sessionResult: { readonly [key: string]: unknown }): ProviderModelCatalog {
  const config = parseAcpConfigState(sessionResult.configOptions);
  const legacy = parseAcpModels(sessionResult.models);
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
        fromLegacy && fromLegacy.size > 0
          ? EffortLevels.filter((level) => fromLegacy.has(level))
          : m.id === config.modelId && config.hasEffortConfig && config.effortOptions.length > 0
            ? config.effortOptions
            : undefined;
      return {
        ...m,
        ...(derivedEfforts && derivedEfforts.length > 0 ? { supportedEfforts: derivedEfforts } : {}),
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

function parseAcpModels(modelsObj: unknown): ProviderModelCatalog {
  if (!Predicate.isObject(modelsObj)) {
    return { models: [], defaultModelId: null, defaultEffort: null };
  }
  const defaultModelId = Predicate.isString(modelsObj.currentModelId) ? modelsObj.currentModelId : null;
  const rawAvailable = Array.isArray(modelsObj.availableModels) ? modelsObj.availableModels : [];
  const models: Array<ProviderModel> = [];
  for (const item of rawAvailable) {
    if (!Predicate.isObject(item) || !Predicate.isString(item.modelId)) continue;
    const name = Predicate.isString(item.name) && item.name.trim() !== "" ? item.name : item.modelId;
    const description =
      Predicate.isString(item.description) && item.description.trim() !== "" ? item.description : undefined;
    models.push({
      id: item.modelId,
      name,
      ...(description !== undefined ? { description } : {}),
    });
  }
  if (models.length === 0 && defaultModelId !== null) {
    models.push({ id: defaultModelId, name: defaultModelId });
  }
  return { models, defaultModelId, defaultEffort: null };
}

function toAcpModeId(mode: PermissionMode): string | undefined {
  switch (mode) {
    case "default":
      return "default";
    case "acceptEdits":
      return "accept-edits";
    case "auto":
      return "auto";
    case "plan":
      return "plan";
    case "dontAsk":
    case "bypassPermissions":
      return undefined;
  }
}

function fromAcpModeId(modeId: unknown): PermissionMode | undefined {
  switch (modeId) {
    case "default":
      return "default";
    case "accept-edits":
      return "acceptEdits";
    case "auto":
      return "auto";
    case "plan":
      return "plan";
    default:
      return undefined;
  }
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

function toolDisplayName(obj: { readonly [key: string]: unknown }): string {
  if (Predicate.isString(obj.name) && obj.name !== "") return obj.name;
  if (Predicate.isString(obj.title) && obj.title !== "") return obj.title;
  if (Predicate.isString(obj.kind) && obj.kind !== "") return obj.kind;
  return "Tool";
}

function toolInputValue(obj: { readonly [key: string]: unknown }): unknown {
  if ("rawInput" in obj && obj.rawInput !== undefined) return obj.rawInput;
  if ("args" in obj && obj.args !== undefined) return obj.args;
  return {};
}

function parsePermissionOptions(
  rawOptions: ReadonlyArray<unknown>,
): ReadonlyArray<{ readonly optionId: string; readonly name?: string; readonly kind?: string }> {
  const result: Array<{ readonly optionId: string; readonly name?: string; readonly kind?: string }> = [];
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

function normalizeAcpOptionKind(option: {
  readonly optionId: string;
  readonly name?: string;
  readonly kind?: string;
}): ApprovalOptionKind {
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
  switch (kind) {
    case "allow_once":
      return "今回のみ許可";
    case "allow_always":
      return "常に許可";
    case "reject_once":
      return "拒否";
    case "reject_always":
      return "常に拒否";
  }
}

function toApprovalOptions(
  parsedOptions: ReadonlyArray<{ readonly optionId: string; readonly name?: string; readonly kind?: string }>,
): ReadonlyArray<ApprovalOption> {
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
  if (Predicate.isObject(rawOutput) && "output" in rawOutput && Predicate.isString(rawOutput.output)) {
    return rawOutput.output;
  }
  if (rawOutput !== undefined && rawOutput !== null) {
    return JSON.stringify(rawOutput, null, 2) ?? String(rawOutput);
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
