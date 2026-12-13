import { Clock, Context, Deferred, Effect, Exit, FiberMap, Layer, Predicate, Scope, Semaphore } from "effect"
import { ChildProcessSpawner } from "effect/process"
import {
  ApprovalNotFound,
  type ApprovalOption,
  type ApprovalOptionKind,
  ThreadNotFound,
  TurnInProgress,
  type AppEvent,
  type Decision,
  type PermissionMode,
} from "@ade/protocol"
import { EventStore } from "../EventStore"
import {
  type AcpConnection,
  AcpError,
  type AcpTransportFactory,
  connectAcp,
  makeChildProcessTransport,
} from "./AcpClient"
import type { ApprovalResponseInput, ProviderAdapter, StartSessionInput } from "./ProviderAdapter"

interface ApprovalAnswer {
  readonly decision: Decision
  readonly optionId?: string | undefined
  readonly cancelled: boolean
}

interface ReadySession {
  readonly conn: AcpConnection
  readonly sessionId: string
}

interface Session {
  readonly threadId: string
  readonly cwd: string
  readonly scope: Scope.Closeable
  readonly modeLock: Semaphore.Semaphore
  readonly onUnexpectedExit: (() => Effect.Effect<void>) | undefined
  ready: Deferred.Deferred<ReadySession, AcpError>
  connScope: Scope.Closeable | undefined
  conn: AcpConnection | undefined
  acpSessionId: string | undefined
  generation: number
  activeModel: string | undefined
  bypassPermissions: boolean
  turnId: string | null
  interruptRequested: boolean
  closed: boolean
  initialized: boolean
  currentPermissionMode: PermissionMode | undefined
  pendingMessage: string
  pendingThinking: string
  readonly startedTools: Set<string>
  readonly completedTools: Set<string>
  readonly approvals: Map<string, Deferred.Deferred<ApprovalAnswer>>
}

const argsForBypass = (baseArgs: ReadonlyArray<string>, bypass: boolean): ReadonlyArray<string> =>
  !bypass || baseArgs.includes("--dangerously-skip-permissions")
    ? baseArgs
    : [...baseArgs, "--dangerously-skip-permissions"]

export interface AntigravityAdapterOptions {
  readonly command?: string
  readonly args?: ReadonlyArray<string>
}

/**
 * Wraps Google Antigravity CLI (`agy acp`) over ACP JSON-RPC 2.0 stdio.
 */
export class AntigravityAdapter extends Context.Service<AntigravityAdapter, ProviderAdapter>()(
  "ade/server/providers/AntigravityAdapter",
) {
  /** `transportFactory` is swappable so tests can run without spawning `agy`. */
  static readonly layerWith = (
    transportFactory: AcpTransportFactory,
    options?: AntigravityAdapterOptions,
  ) =>
    Layer.effect(
      AntigravityAdapter,
      Effect.gen(function*() {
        const command = options?.command ?? "agy"
        const args = options?.args ?? ["acp"]
        const store = yield* EventStore
        const fibers = yield* FiberMap.make<string>()
        const sessions = new Map<string, Session>()

        const emit = (event: AppEvent) => Effect.asVoid(store.append(event))

        const get = (threadId: string) => {
          const s = sessions.get(threadId)
          return s ? Effect.succeed(s) : Effect.fail(new ThreadNotFound({ threadId }))
        }

        // -------------------------------------------------------------------
        // Approvals
        // -------------------------------------------------------------------

        const settleApproval = Effect.fnUntraced(function*(
          s: Session,
          requestId: string,
          answer: ApprovalAnswer,
        ) {
          const deferred = s.approvals.get(requestId)
          if (!deferred) return false
          s.approvals.delete(requestId)
          yield* emit({
            _tag: "ApprovalResolved",
            threadId: s.threadId,
            requestId,
            decision: answer.decision,
            ...(answer.optionId !== undefined ? { optionId: answer.optionId } : {}),
          })
          yield* Deferred.succeed(deferred, answer)
          return true
        })

        const cancelAllApprovals = (s: Session) =>
          Effect.forEach(
            [...s.approvals.keys()],
            (id) => settleApproval(s, id, { decision: "deny", cancelled: true }),
            { discard: true },
          )

        // -------------------------------------------------------------------
        // Stream flushing & turn lifecycle
        // -------------------------------------------------------------------

        const flushThinking = Effect.fnUntraced(function*(s: Session) {
          if (s.pendingThinking === "") return
          const text = s.pendingThinking
          s.pendingThinking = ""
          if (s.turnId) {
            yield* emit({ _tag: "ThinkingCompleted", threadId: s.threadId, turnId: s.turnId, text })
          }
        })

        const flushMessage = Effect.fnUntraced(function*(s: Session) {
          if (s.pendingMessage === "") return
          const text = s.pendingMessage
          s.pendingMessage = ""
          if (s.turnId) {
            yield* emit({ _tag: "MessageCompleted", threadId: s.threadId, turnId: s.turnId, text })
          }
        })

        const flushStreams = Effect.fnUntraced(function*(s: Session) {
          yield* flushThinking(s)
          yield* flushMessage(s)
        })

        const finishTurn = Effect.fnUntraced(function*(
          s: Session,
          status: "completed" | "interrupted" | "error",
          extra: { error?: string | undefined; durationMs?: number | undefined } = {},
        ) {
          if (!s.turnId) return
          const turnId = s.turnId
          yield* flushStreams(s)
          s.turnId = null
          s.interruptRequested = false
          yield* cancelAllApprovals(s)
          yield* emit({
            _tag: "TurnCompleted",
            threadId: s.threadId,
            turnId,
            status,
            ...(extra.error !== undefined ? { error: extra.error } : {}),
            ...(extra.durationMs !== undefined ? { durationMs: extra.durationMs } : {}),
          })
        })

        const closeConnScope = Effect.fnUntraced(function*(s: Session) {
          const conn = s.conn
          const connScope = s.connScope
          s.conn = undefined
          s.connScope = undefined
          if (conn) {
            yield* Effect.ignore(conn.close)
          }
          if (connScope) {
            yield* Effect.ignore(Scope.close(connScope, Exit.void))
          }
        })

        const handleUnexpectedClose = Effect.fnUntraced(function*(
          s: Session,
          err: AcpError,
          onUnexpectedExit: (() => Effect.Effect<void>) | undefined,
        ) {
          if (s.closed) return
          s.closed = true
          s.generation++
          sessions.delete(s.threadId)
          yield* Deferred.fail(s.ready, err)
          yield* emit({ _tag: "ProviderError", threadId: s.threadId, message: err.message })
          yield* finishTurn(s, "error", { error: err.message })
          yield* closeConnScope(s)
          yield* Effect.ignore(Scope.close(s.scope, Exit.void))
          if (onUnexpectedExit) yield* onUnexpectedExit()
        })

        // -------------------------------------------------------------------
        // ACP notifications & server-initiated requests
        // -------------------------------------------------------------------

        const handleNotification = Effect.fnUntraced(function*(
          s: Session,
          method: string,
          params: unknown,
        ) {
          if (method !== "session/update" || !Predicate.isObject(params) || !Predicate.isObject(params.update)) {
            return
          }
          const update = params.update
          const sessionUpdate = "sessionUpdate" in update && Predicate.isString(update.sessionUpdate)
            ? update.sessionUpdate
            : undefined
          if (!sessionUpdate) return

          switch (sessionUpdate) {
            case "agent_thought_chunk": {
              const text = extractChunkText(update.content)
              if (!s.turnId || text === "") return
              yield* flushMessage(s)
              s.pendingThinking += text
              yield* emit({ _tag: "ThinkingDelta", threadId: s.threadId, turnId: s.turnId, text })
              return
            }
            case "agent_message_chunk": {
              const text = extractChunkText(update.content)
              if (!s.turnId || text === "") return
              yield* flushThinking(s)
              s.pendingMessage += text
              yield* emit({ _tag: "MessageDelta", threadId: s.threadId, turnId: s.turnId, text })
              return
            }
            case "tool_call": {
              if (!s.turnId || !Predicate.isString(update.toolCallId)) return
              const toolCallId = update.toolCallId
              yield* flushStreams(s)
              if (!s.startedTools.has(toolCallId)) {
                s.startedTools.add(toolCallId)
                yield* emit({
                  _tag: "ToolStarted",
                  threadId: s.threadId,
                  turnId: s.turnId,
                  toolUseId: toolCallId,
                  name: toolDisplayName(update),
                  input: toolInputValue(update),
                })
              }
              if ((update.status === "completed" || update.status === "failed") && !s.completedTools.has(toolCallId)) {
                s.completedTools.add(toolCallId)
                yield* emit({
                  _tag: "ToolCompleted",
                  threadId: s.threadId,
                  turnId: s.turnId,
                  toolUseId: toolCallId,
                  isError: update.status === "failed",
                  output: extractToolOutput(update.rawOutput, update.content),
                })
              }
              return
            }
            case "tool_call_update": {
              if (!s.turnId || !Predicate.isString(update.toolCallId)) return
              const toolCallId = update.toolCallId
              if (update.status !== "completed" && update.status !== "failed") return
              if (s.completedTools.has(toolCallId)) return
              s.completedTools.add(toolCallId)
              if (!s.startedTools.has(toolCallId)) {
                yield* flushStreams(s)
                s.startedTools.add(toolCallId)
                yield* emit({
                  _tag: "ToolStarted",
                  threadId: s.threadId,
                  turnId: s.turnId,
                  toolUseId: toolCallId,
                  name: toolDisplayName(update),
                  input: toolInputValue(update),
                })
              }
              yield* emit({
                _tag: "ToolCompleted",
                threadId: s.threadId,
                turnId: s.turnId,
                toolUseId: toolCallId,
                isError: update.status === "failed",
                output: extractToolOutput(update.rawOutput, update.content),
              })
              return
            }
            case "current_mode_update": {
              if (s.bypassPermissions) return
              const pm = fromAcpModeId(update.currentModeId)
              if (pm !== undefined && pm !== s.currentPermissionMode) {
                s.currentPermissionMode = pm
                if (s.initialized) {
                  yield* emit({ _tag: "PermissionModeChanged", threadId: s.threadId, permissionMode: pm })
                }
              }
              return
            }
          }
        })

        const handleServerRequest = Effect.fnUntraced(function*(
          s: Session,
          method: string,
          params: unknown,
        ) {
          if (method !== "session/request_permission") {
            return yield* new AcpError({ code: -32601, message: `Unsupported client method: ${method}` })
          }

          const paramObj = Predicate.isObject(params) ? params : {}
          const toolCall = Predicate.isObject(paramObj.toolCall) ? paramObj.toolCall : {}
          const rawOptions = Array.isArray(paramObj.options) ? paramObj.options : []
          const parsedOptions = parsePermissionOptions(rawOptions)

          const allowOptionId =
            parsedOptions.find((o) => o.kind === "allow_once")?.optionId ??
            parsedOptions.find((o) => o.kind === "allow_always")?.optionId ??
            parsedOptions.find((o) => /allow/i.test(o.optionId))?.optionId ??
            parsedOptions[0]?.optionId
          const denyOptionId =
            parsedOptions.find((o) => o.kind === "reject_once")?.optionId ??
            parsedOptions.find((o) => o.kind === "reject_always")?.optionId ??
            parsedOptions.find((o) => /deny|reject/i.test(o.optionId))?.optionId ??
            parsedOptions.at(-1)?.optionId

          const approvalOptions = toApprovalOptions(parsedOptions)
          const toolName = toolDisplayName(toolCall)
          const input = toolInputValue(toolCall)
          const reason = Predicate.isString(toolCall.title) && toolCall.title !== toolName ? toolCall.title : undefined

          const requestId = crypto.randomUUID()
          const deferred = yield* Deferred.make<ApprovalAnswer>()
          s.approvals.set(requestId, deferred)

          yield* emit({
            _tag: "ApprovalRequested",
            threadId: s.threadId,
            requestId,
            toolName,
            input,
            ...(reason !== undefined ? { reason } : {}),
            ...(approvalOptions.length > 0 ? { options: approvalOptions } : {}),
          })

          const answer = yield* Deferred.await(deferred)
          if (answer.cancelled) {
            return { outcome: { outcome: "cancelled" } }
          }
          if (answer.optionId !== undefined && parsedOptions.some((o) => o.optionId === answer.optionId)) {
            return { outcome: { outcome: "selected", optionId: answer.optionId } }
          }
          if (answer.decision === "allow" && allowOptionId !== undefined) {
            return { outcome: { outcome: "selected", optionId: allowOptionId } }
          }
          if (denyOptionId !== undefined) {
            return { outcome: { outcome: "selected", optionId: denyOptionId } }
          }
          return { outcome: { outcome: "cancelled" } }
        })

        // -------------------------------------------------------------------
        // Connection lifecycle
        // -------------------------------------------------------------------

        const openConnection = Effect.fnUntraced(function*(
          s: Session,
          opts: {
            readonly resumeSessionId?: string | undefined
            readonly requestedModel?: string | undefined
            readonly requestedMode?: PermissionMode | undefined
            readonly bypass: boolean
          },
        ): Effect.fn.Return<{
          readonly conn: AcpConnection
          readonly sessionId: string
          readonly activeModel: string
          readonly permissionMode: PermissionMode
        } | null, AcpError> {
          const gen = ++s.generation
          const connScope = yield* Scope.make()
          s.connScope = connScope

          return yield* Effect.gen(function*() {
            let connAttached = false
            const transport = yield* transportFactory({
              command,
              args: argsForBypass(args, opts.bypass),
              cwd: s.cwd,
            }).pipe(
              Effect.tap((t) =>
                Scope.addFinalizer(
                  connScope,
                  Effect.suspend(() => (connAttached ? Effect.void : Effect.ignore(t.close))),
                )
              ),
            )

            const conn = yield* connectAcp({
              transport,
              onNotification: (method, params) => handleNotification(s, method, params),
              onRequest: (method, params) => handleServerRequest(s, method, params),
              onClosed: (err) =>
                s.closed || gen !== s.generation
                  ? Effect.void
                  : handleUnexpectedClose(
                    s,
                    err ?? new AcpError({ message: "ACP session closed unexpectedly" }),
                    s.onUnexpectedExit,
                  ),
            }).pipe(Scope.provide(connScope))

            connAttached = true
            s.conn = conn

            yield* conn.request("initialize", {
              protocolVersion: 1,
              clientCapabilities: {},
              clientInfo: { name: "ade", version: "0.0.1" },
            })

            const sessionResult = opts.resumeSessionId
              ? yield* conn.request("session/resume", {
                sessionId: opts.resumeSessionId,
                cwd: s.cwd,
                mcpServers: [],
              })
              : yield* conn.request("session/new", {
                cwd: s.cwd,
                mcpServers: [],
              })

            if (!Predicate.isObject(sessionResult) || !Predicate.isString(sessionResult.sessionId)) {
              return yield* new AcpError({ message: "ACP session response missing sessionId" })
            }
            const sessionId = sessionResult.sessionId

            let activeModel =
              Predicate.isObject(sessionResult.models) && Predicate.isString(sessionResult.models.currentModelId)
                ? sessionResult.models.currentModelId
                : (opts.requestedModel ?? "antigravity")

            const serverMode = Predicate.isObject(sessionResult.modes)
              ? fromAcpModeId(sessionResult.modes.currentModeId)
              : undefined

            if (opts.requestedModel && opts.requestedModel !== activeModel) {
              yield* conn.request("session/set_model", { sessionId, modelId: opts.requestedModel }).pipe(
                Effect.matchEffect({
                  onSuccess: () =>
                    Effect.sync(() => {
                      activeModel = opts.requestedModel!
                    }),
                  onFailure: (err) =>
                    emit({
                      _tag: "ProviderError",
                      threadId: s.threadId,
                      message: `Failed to set model "${opts.requestedModel}": ${err.message}`,
                    }),
                }),
              )
            }

            let effectiveMode: PermissionMode = serverMode ?? "default"
            if (opts.bypass) {
              effectiveMode = "bypassPermissions"
            } else if (opts.requestedMode !== undefined) {
              const modeId = toAcpModeId(opts.requestedMode)
              if (modeId === undefined) {
                yield* emit({
                  _tag: "ProviderError",
                  threadId: s.threadId,
                  message: `Permission mode "${opts.requestedMode}" is not supported by Antigravity`,
                })
              } else if (opts.requestedMode !== serverMode) {
                yield* conn.request("session/set_mode", { sessionId, modeId }).pipe(
                  Effect.matchEffect({
                    onSuccess: () =>
                      Effect.sync(() => {
                        effectiveMode = opts.requestedMode!
                      }),
                    onFailure: (err) =>
                      emit({
                        _tag: "ProviderError",
                        threadId: s.threadId,
                        message: `Failed to set permission mode: ${err.message}`,
                      }),
                  }),
                )
              } else {
                effectiveMode = opts.requestedMode
              }
            }

            if (s.closed || gen !== s.generation) {
              if (s.connScope === connScope) {
                s.connScope = undefined
                s.conn = undefined
              }
              yield* Effect.ignore(Scope.close(connScope, Exit.void))
              return null
            }

            s.acpSessionId = sessionId
            s.activeModel = activeModel
            s.bypassPermissions = opts.bypass
            s.currentPermissionMode = effectiveMode
            s.initialized = true

            return { conn, sessionId, activeModel, permissionMode: effectiveMode }
          }).pipe(
            Effect.onError(() =>
              Effect.gen(function*() {
                if (s.connScope === connScope) {
                  s.connScope = undefined
                  s.conn = undefined
                }
                yield* Effect.ignore(Scope.close(connScope, Exit.void))
              })
            ),
          )
        })

        // -------------------------------------------------------------------
        // ProviderAdapter
        // -------------------------------------------------------------------

        const stopSession = Effect.fn("AntigravityAdapter.stopSession")(function*(threadId: string) {
          const s = yield* get(threadId)
          s.closed = true
          s.generation++
          sessions.delete(threadId)
          yield* Deferred.fail(s.ready, new AcpError({ message: "Session stopped" }))
          yield* cancelAllApprovals(s)
          yield* finishTurn(s, "interrupted")
          if (s.conn && s.acpSessionId) {
            yield* s.conn.request("session/close", { sessionId: s.acpSessionId }).pipe(
              Effect.timeoutOption("500 millis"),
              Effect.ignore,
            )
          }
          yield* closeConnScope(s)
          yield* Scope.close(s.scope, Exit.void)
          yield* FiberMap.remove(fibers, threadId)
        })

        yield* Effect.addFinalizer(() =>
          Effect.forEach([...sessions.keys()], (id) => Effect.ignore(stopSession(id)), { discard: true }),
        )

        const startSession = Effect.fn("AntigravityAdapter.startSession")(function*(
          input: StartSessionInput,
        ) {
          const scope = yield* Scope.make()
          const ready = yield* Deferred.make<ReadySession, AcpError>()
          const modeLock = yield* Semaphore.make(1)
          const bypass = input.permissionMode === "bypassPermissions"
          const s: Session = {
            threadId: input.threadId,
            cwd: input.cwd,
            scope,
            modeLock,
            onUnexpectedExit: input.onUnexpectedExit,
            ready,
            connScope: undefined,
            conn: undefined,
            acpSessionId: undefined,
            generation: 0,
            activeModel: input.model,
            bypassPermissions: bypass,
            turnId: null,
            interruptRequested: false,
            closed: false,
            initialized: false,
            currentPermissionMode: undefined,
            pendingMessage: "",
            pendingThinking: "",
            startedTools: new Set(),
            completedTools: new Set(),
            approvals: new Map(),
          }
          sessions.set(input.threadId, s)

          const startup = openConnection(s, {
            resumeSessionId: input.resumeSessionId,
            requestedModel: input.model,
            requestedMode: input.permissionMode,
            bypass,
          }).pipe(
            Effect.matchEffect({
              onSuccess: (opened) =>
                opened
                  ? Effect.gen(function*() {
                    yield* emit({
                      _tag: "SessionReady",
                      threadId: s.threadId,
                      model: opened.activeModel,
                      providerSessionId: opened.sessionId,
                      permissionMode: opened.permissionMode,
                    })
                    yield* Deferred.succeed(s.ready, { conn: opened.conn, sessionId: opened.sessionId })
                  })
                  : Effect.void,
              onFailure: (err) => handleUnexpectedClose(s, err, input.onUnexpectedExit),
            }),
          )

          yield* FiberMap.run(fibers, input.threadId)(startup)
        })

        const sendTurn = Effect.fn("AntigravityAdapter.sendTurn")(function*(threadId: string, text: string) {
          const s = yield* get(threadId)
          if (s.turnId !== null) return yield* new TurnInProgress({ threadId })

          const turnId = crypto.randomUUID()
          s.turnId = turnId
          s.interruptRequested = false
          s.pendingMessage = ""
          s.pendingThinking = ""
          s.startedTools.clear()
          s.completedTools.clear()

          const startedAt = yield* Clock.currentTimeMillis
          yield* emit({ _tag: "TurnStarted", threadId, turnId, text })

          const runTurn = Effect.gen(function*() {
            const ready = yield* Deferred.await(s.ready).pipe(
              Effect.matchEffect({
                onSuccess: (r) => Effect.succeed(r),
                onFailure: () => Effect.succeed(null),
              }),
            )
            if (!ready || s.closed) return
            if (s.interruptRequested) {
              yield* finishTurn(s, "interrupted")
              return
            }

            yield* ready.conn.request("session/prompt", {
              sessionId: ready.sessionId,
              prompt: [{ type: "text", text }],
            }).pipe(
              Effect.matchEffect({
                onSuccess: (result) =>
                  Effect.gen(function*() {
                    if (s.closed) return
                    const durationMs = (yield* Clock.currentTimeMillis) - startedAt
                    const stopReason = Predicate.isObject(result) && Predicate.isString(result.stopReason)
                      ? result.stopReason
                      : "end_turn"
                    const status = s.interruptRequested || stopReason === "cancelled"
                      ? ("interrupted" as const)
                      : stopReason === "refusal"
                      ? ("error" as const)
                      : ("completed" as const)
                    const error = status === "error" ? "Refused" : undefined
                    yield* finishTurn(s, status, { durationMs, ...(error !== undefined ? { error } : {}) })
                  }),
                onFailure: (err) =>
                  Effect.gen(function*() {
                    if (s.closed) return
                    const durationMs = (yield* Clock.currentTimeMillis) - startedAt
                    yield* emit({ _tag: "ProviderError", threadId: s.threadId, message: err.message })
                    yield* finishTurn(s, s.interruptRequested ? "interrupted" : "error", {
                      error: err.message,
                      durationMs,
                    })
                  }),
              }),
            )
          })

          yield* Effect.forkIn(runTurn, s.scope)
          return { turnId }
        })

        const interrupt = Effect.fn("AntigravityAdapter.interrupt")(function*(threadId: string) {
          const s = yield* get(threadId)
          if (!s.turnId) return
          s.interruptRequested = true
          yield* cancelAllApprovals(s)
          if (s.conn && s.acpSessionId) {
            yield* Effect.ignore(s.conn.notify("session/cancel", { sessionId: s.acpSessionId }))
          }
        })

        const respondToApproval = Effect.fn("AntigravityAdapter.respondToApproval")(function*(
          threadId: string,
          requestId: string,
          response: ApprovalResponseInput,
        ) {
          const s = yield* get(threadId)
          const found = yield* settleApproval(s, requestId, {
            decision: response.decision,
            optionId: response.optionId,
            cancelled: false,
          })
          if (!found) return yield* new ApprovalNotFound({ requestId })
        })

        const setPermissionMode = Effect.fn("AntigravityAdapter.setPermissionMode")(function*(
          threadId: string,
          permissionMode: PermissionMode,
        ) {
          const s = yield* get(threadId)

          yield* Semaphore.withPermits(s.modeLock, 1)(
            Effect.gen(function*() {
              if (s.closed) return

              const wantBypass = permissionMode === "bypassPermissions"
              const modeId = toAcpModeId(permissionMode)
              if (!wantBypass && modeId === undefined) {
                yield* emit({
                  _tag: "ProviderError",
                  threadId,
                  message: `Permission mode "${permissionMode}" is not supported by Antigravity`,
                })
                return
              }

              const ready = yield* Deferred.await(s.ready).pipe(
                Effect.matchEffect({
                  onSuccess: (r) => Effect.succeed(r),
                  onFailure: (err) =>
                    emit({
                      _tag: "ProviderError",
                      threadId,
                      message: `Failed to set permission mode: ${err.message}`,
                    }).pipe(Effect.as(null)),
                }),
              )
              if (!ready || s.closed) return

              if (wantBypass === s.bypassPermissions) {
                if (wantBypass) return
                yield* ready.conn.request("session/set_mode", { sessionId: ready.sessionId, modeId: modeId! }).pipe(
                  Effect.matchEffect({
                    onSuccess: () => {
                      if (s.currentPermissionMode === permissionMode) return Effect.void
                      s.currentPermissionMode = permissionMode
                      return emit({ _tag: "PermissionModeChanged", threadId, permissionMode })
                    },
                    onFailure: (err) =>
                      emit({
                        _tag: "ProviderError",
                        threadId,
                        message: `Failed to set permission mode: ${err.message}`,
                      }),
                  }),
                )
                return
              }

              if (s.turnId !== null) {
                yield* emit({
                  _tag: "ProviderError",
                  threadId,
                  message: "Cannot switch to/from bypassPermissions while a turn is running",
                })
                return
              }

              const nextReady = yield* Deferred.make<ReadySession, AcpError>()
              s.ready = nextReady
              s.generation++
              s.initialized = false

              yield* ready.conn.request("session/close", { sessionId: ready.sessionId }).pipe(
                Effect.timeoutOption("500 millis"),
                Effect.ignore,
              )
              yield* closeConnScope(s)

              if (s.closed) {
                yield* Deferred.fail(nextReady, new AcpError({ message: "Session stopped" }))
                return
              }

              yield* openConnection(s, {
                resumeSessionId: ready.sessionId,
                requestedModel: s.activeModel,
                requestedMode: permissionMode,
                bypass: wantBypass,
              }).pipe(
                Effect.matchEffect({
                  onSuccess: (opened) =>
                    opened
                      ? Effect.gen(function*() {
                        yield* emit({
                          _tag: "PermissionModeChanged",
                          threadId,
                          permissionMode: opened.permissionMode,
                        })
                        yield* Deferred.succeed(nextReady, { conn: opened.conn, sessionId: opened.sessionId })
                      })
                      : Effect.asVoid(Deferred.fail(nextReady, new AcpError({ message: "Session stopped" }))),
                  onFailure: (err) =>
                    Effect.gen(function*() {
                      yield* Deferred.fail(nextReady, err)
                      yield* handleUnexpectedClose(s, err, s.onUnexpectedExit)
                    }),
                }),
              )
            }),
          )
        })

        return AntigravityAdapter.of({
          kind: "antigravity",
          startSession,
          sendTurn,
          interrupt,
          respondToApproval,
          stopSession,
          setPermissionMode,
        })
      }),
    )

  static readonly layer = (options?: AntigravityAdapterOptions) =>
    Layer.unwrap(
      Effect.gen(function*() {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        return AntigravityAdapter.layerWith(makeChildProcessTransport(spawner), options)
      }),
    )
}

function toAcpModeId(mode: PermissionMode): string | undefined {
  switch (mode) {
    case "default":
      return "default"
    case "acceptEdits":
      return "accept-edits"
    case "auto":
      return "auto"
    case "plan":
      return "plan"
    case "dontAsk":
    case "bypassPermissions":
      return undefined
  }
}

function fromAcpModeId(modeId: unknown): PermissionMode | undefined {
  switch (modeId) {
    case "default":
      return "default"
    case "accept-edits":
      return "acceptEdits"
    case "auto":
      return "auto"
    case "plan":
      return "plan"
    default:
      return undefined
  }
}

function extractChunkText(content: unknown): string {
  if (Predicate.isObject(content) && content.type === "text" && Predicate.isString(content.text)) {
    return content.text
  }
  return ""
}

function toolDisplayName(obj: { readonly [key: string]: unknown }): string {
  if (Predicate.isString(obj.name) && obj.name !== "") return obj.name
  if (Predicate.isString(obj.title) && obj.title !== "") return obj.title
  if (Predicate.isString(obj.kind) && obj.kind !== "") return obj.kind
  return "Tool"
}

function toolInputValue(obj: { readonly [key: string]: unknown }): unknown {
  if ("rawInput" in obj && obj.rawInput !== undefined) return obj.rawInput
  if ("args" in obj && obj.args !== undefined) return obj.args
  return {}
}

function parsePermissionOptions(
  rawOptions: ReadonlyArray<unknown>,
): ReadonlyArray<{ readonly optionId: string; readonly name?: string; readonly kind?: string }> {
  const result: Array<{ readonly optionId: string; readonly name?: string; readonly kind?: string }> = []
  for (const item of rawOptions) {
    if (!Predicate.isObject(item) || !Predicate.isString(item.optionId)) continue
    result.push({
      optionId: item.optionId,
      ...(Predicate.isString(item.name) ? { name: item.name } : {}),
      ...(Predicate.isString(item.kind) ? { kind: item.kind } : {}),
    })
  }
  return result
}

function normalizeAcpOptionKind(option: {
  readonly optionId: string
  readonly name?: string
  readonly kind?: string
}): ApprovalOptionKind {
  switch (option.kind) {
    case "allow_once":
    case "allow_always":
    case "reject_once":
    case "reject_always":
      return option.kind
    default: {
      const text = `${option.optionId} ${option.name ?? ""}`
      if (/(deny|reject)/i.test(text)) {
        return /always/i.test(text) ? "reject_always" : "reject_once"
      }
      return /always/i.test(text) ? "allow_always" : "allow_once"
    }
  }
}

function defaultAcpOptionLabel(kind: ApprovalOptionKind): string {
  switch (kind) {
    case "allow_once":
      return "Allow once"
    case "allow_always":
      return "Always allow"
    case "reject_once":
      return "Deny"
    case "reject_always":
      return "Always deny"
  }
}

function toApprovalOptions(
  parsedOptions: ReadonlyArray<{ readonly optionId: string; readonly name?: string; readonly kind?: string }>,
): ReadonlyArray<ApprovalOption> {
  return parsedOptions.map((o) => {
    const kind = normalizeAcpOptionKind(o)
    const label = o.name !== undefined && o.name.trim() !== "" ? o.name : defaultAcpOptionLabel(kind)
    return {
      id: o.optionId,
      label,
      kind,
    }
  })
}

function extractToolOutput(rawOutput: unknown, content: unknown): string {
  if (Predicate.isString(rawOutput)) return rawOutput
  if (Predicate.isObject(rawOutput) && "output" in rawOutput && Predicate.isString(rawOutput.output)) {
    return rawOutput.output
  }
  if (rawOutput !== undefined && rawOutput !== null) {
    return JSON.stringify(rawOutput, null, 2) ?? String(rawOutput)
  }
  if (Array.isArray(content)) {
    const parts: Array<string> = []
    for (const item of content) {
      if (!Predicate.isObject(item)) continue
      if (
        item.type === "content" &&
        Predicate.isObject(item.content) &&
        item.content.type === "text" &&
        Predicate.isString(item.content.text)
      ) {
        parts.push(item.content.text)
      } else if (item.type === "text" && Predicate.isString(item.text)) {
        parts.push(item.text)
      } else if (item.type === "diff" && Predicate.isString(item.path)) {
        parts.push(`[diff: ${item.path}]`)
      } else if (item.type === "terminal" && Predicate.isString(item.terminalId)) {
        parts.push(`[terminal: ${item.terminalId}]`)
      }
    }
    return parts.join("\n")
  }
  return ""
}
