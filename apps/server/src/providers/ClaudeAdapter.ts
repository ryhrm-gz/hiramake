import {
  query as sdkQuery,
  type PermissionResult,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk"
import { Context, Deferred, Effect, FiberMap, Layer, Schema, Stream } from "effect"
import {
  ApprovalNotFound,
  ThreadNotFound,
  TurnInProgress,
  type AppEvent,
  type Decision,
  type PermissionMode,
} from "@ade/protocol"
import { AsyncQueue } from "../AsyncQueue"
import { EventStore } from "../EventStore"
import type { ProviderAdapter, StartSessionInput } from "./ProviderAdapter"

class ClaudeStreamError extends Schema.TaggedError<ClaudeStreamError>()("ClaudeStreamError", {
  message: Schema.String,
}) {}

interface Answer {
  readonly decision: Decision
  readonly message?: string | undefined
}

interface Session {
  readonly threadId: string
  readonly input: AsyncQueue<SDKUserMessage>
  query: Query
  turnId: string | null
  interruptRequested: boolean
  closed: boolean
  readonly approvals: Map<string, Deferred.Deferred<Answer>>
}

/**
 * Wraps the Claude Agent SDK. One long-lived query() per thread, fed through
 * streaming input so follow-up turns, interrupt() and permission prompts work.
 */
export class ClaudeAdapter extends Context.Service<ClaudeAdapter, ProviderAdapter>()(
  "ade/server/providers/ClaudeAdapter",
) {
  /** `queryFn` is swappable so tests can run without credentials. */
  static readonly layerWith = (queryFn: typeof sdkQuery) =>
    Layer.effect(
      ClaudeAdapter,
      Effect.gen(function*() {
        const store = yield* EventStore
        const fibers = yield* FiberMap.make<string>()
        const sessions = new Map<string, Session>()
        // The SDK calls canUseTool / abort listeners from outside Effect.
        const context = yield* Effect.context<EventStore>()
        const runPromise = Effect.runPromiseWith(context)
        const runFork = Effect.runForkWith(context)

        const emit = (event: AppEvent) => Effect.asVoid(store.append(event))

        const get = (threadId: string) => {
          const s = sessions.get(threadId)
          return s ? Effect.succeed(s) : Effect.fail(new ThreadNotFound({ threadId }))
        }

        // -------------------------------------------------------------------
        // Approvals
        // -------------------------------------------------------------------

        const settle = Effect.fnUntraced(function*(s: Session, requestId: string, answer: Answer) {
          const deferred = s.approvals.get(requestId)
          if (!deferred) return false
          s.approvals.delete(requestId)
          yield* emit({ _tag: "ApprovalResolved", threadId: s.threadId, requestId, decision: answer.decision })
          yield* Deferred.succeed(deferred, answer)
          return true
        })

        const denyAll = (s: Session, message: string) =>
          Effect.forEach([...s.approvals.keys()], (id) => settle(s, id, { decision: "deny", message }), {
            discard: true,
          })

        /** Called by the SDK only when the permission flow falls through to "ask the user". */
        const requestApproval = Effect.fnUntraced(function*(
          s: Session,
          toolName: string,
          input: Record<string, unknown>,
          signal: AbortSignal,
          reason: string | undefined,
        ) {
          const requestId = crypto.randomUUID()
          const deferred = yield* Deferred.make<Answer>()
          s.approvals.set(requestId, deferred)
          signal.addEventListener(
            "abort",
            () => runFork(settle(s, requestId, { decision: "deny", message: "Aborted" })),
            { once: true },
          )
          yield* emit({ _tag: "ApprovalRequested", threadId: s.threadId, requestId, toolName, input, reason })
          const answer = yield* Deferred.await(deferred)
          return answer.decision === "allow"
            ? { behavior: "allow" }
            : { behavior: "deny", message: answer.message ?? "The user denied this tool call." }
        })

        // -------------------------------------------------------------------
        // SDK stream → AppEvents
        // -------------------------------------------------------------------

        const finishTurn = Effect.fnUntraced(function*(
          s: Session,
          status: "completed" | "interrupted" | "error",
          extra: { error?: string | undefined; costUsd?: number; durationMs?: number } = {},
        ) {
          if (!s.turnId) return
          const turnId = s.turnId
          s.turnId = null
          s.interruptRequested = false
          yield* denyAll(s, "Turn ended")
          yield* emit({ _tag: "TurnCompleted", threadId: s.threadId, turnId, status, ...extra })
        })

        /** Everything Claude-specific about the event shapes lives here. */
        const handle = Effect.fnUntraced(function*(s: Session, msg: SDKMessage) {
          const { threadId } = s
          const parentToolUseId =
            "parent_tool_use_id" in msg && typeof msg.parent_tool_use_id === "string"
              ? msg.parent_tool_use_id
              : undefined
          const parentField = parentToolUseId !== undefined ? { parentToolUseId } : {}

          switch (msg.type) {
            case "system": {
              if (msg.subtype === "init") {
                const pm = toPermissionMode(msg.permissionMode)
                yield* emit({
                  _tag: "SessionReady",
                  threadId,
                  model: msg.model,
                  providerSessionId: msg.session_id,
                  ...(pm !== undefined ? { permissionMode: pm } : {}),
                })
              }
              return
            }
            case "stream_event": {
              const ev = msg.event
              if (!s.turnId || ev.type !== "content_block_delta") return
              if (ev.delta.type === "text_delta") {
                yield* emit({ _tag: "MessageDelta", threadId, turnId: s.turnId, text: ev.delta.text, ...parentField })
              } else if (ev.delta.type === "thinking_delta") {
                yield* emit({
                  _tag: "ThinkingDelta",
                  threadId,
                  turnId: s.turnId,
                  text: ev.delta.thinking,
                  ...parentField,
                })
              }
              return
            }
            case "assistant": {
              if (!s.turnId) return
              for (const block of msg.message.content) {
                if (block.type === "text") {
                  yield* emit({ _tag: "MessageCompleted", threadId, turnId: s.turnId, text: block.text, ...parentField })
                } else if (block.type === "thinking") {
                  yield* emit({
                    _tag: "ThinkingCompleted",
                    threadId,
                    turnId: s.turnId,
                    text: block.thinking,
                    ...parentField,
                  })
                } else if (block.type === "tool_use") {
                  yield* emit({
                    _tag: "ToolStarted",
                    threadId,
                    turnId: s.turnId,
                    toolUseId: block.id,
                    name: block.name,
                    input: block.input,
                    ...parentField,
                  })
                }
              }
              return
            }
            case "user": {
              const content = msg.message.content
              if (!s.turnId || typeof content === "string") return
              for (const block of content) {
                if (block.type !== "tool_result") continue
                yield* emit({
                  _tag: "ToolCompleted",
                  threadId,
                  turnId: s.turnId,
                  toolUseId: block.tool_use_id,
                  isError: block.is_error ?? false,
                  output: toolResultText(block.content),
                  ...parentField,
                })
              }
              return
            }
            case "result": {
              const ok = msg.subtype === "success" && !msg.is_error
              yield* finishTurn(s, s.interruptRequested ? "interrupted" : ok ? "completed" : "error", {
                error: msg.subtype !== "success"
                  ? msg.errors.join("\n") || msg.subtype
                  : msg.is_error
                  ? msg.result
                  : undefined,
                costUsd: msg.total_cost_usd,
                durationMs: msg.duration_ms,
              })
              return
            }
          }
        })

        const consume = (s: Session, onUnexpectedExit: (() => Effect.Effect<void>) | undefined) =>
          Stream.fromAsyncIterable(s.query, (e) => new ClaudeStreamError({ message: String(e) })).pipe(
            Stream.runForEach((msg) => handle(s, msg)),
            Effect.matchEffect({
              onSuccess: () =>
                s.closed
                  ? Effect.void
                  : Effect.gen(function*() {
                    yield* finishTurn(s, "error", { error: "Session exited unexpectedly" })
                    close(s)
                    sessions.delete(s.threadId)
                    if (onUnexpectedExit) yield* onUnexpectedExit()
                  }),
              onFailure: (err) =>
                s.closed
                  ? Effect.void
                  : Effect.gen(function*() {
                    yield* emit({ _tag: "ProviderError", threadId: s.threadId, message: err.message })
                    yield* finishTurn(s, "error", { error: err.message })
                    close(s)
                    sessions.delete(s.threadId)
                    if (onUnexpectedExit) yield* onUnexpectedExit()
                  }),
            }),
          )

        // -------------------------------------------------------------------
        // ProviderAdapter
        // -------------------------------------------------------------------

        const close = (s: Session) => {
          s.closed = true
          s.input.end()
          s.query.close()
        }
        // Runs before FiberMap's own finalizer (LIFO): kill the CLI processes first.
        yield* Effect.addFinalizer(() => Effect.sync(() => sessions.forEach(close)))

        const startSession = Effect.fn("ClaudeAdapter.startSession")(function*(
          { threadId, cwd, model, permissionMode, resumeSessionId, onUnexpectedExit }: StartSessionInput,
        ) {
          const s: Session = {
            threadId,
            input: new AsyncQueue<SDKUserMessage>(),
            query: undefined as unknown as Query,
            turnId: null,
            interruptRequested: false,
            closed: false,
            approvals: new Map(),
          }
          s.query = queryFn({
            prompt: s.input,
            options: {
              cwd,
              ...(model ? { model } : {}),
              ...(permissionMode ? { permissionMode } : {}),
              allowDangerouslySkipPermissions: true,
              // Claude rejects setting both `resume` and `sessionId` (without `forkSession`).
              ...(resumeSessionId ? { resume: resumeSessionId } : { sessionId: threadId }),
              includePartialMessages: true,
              forwardSubagentText: true,
              canUseTool: (toolName, toolInput, { signal, decisionReason }) =>
                runPromise(requestApproval(s, toolName, toolInput, signal, decisionReason)) as Promise<
                  PermissionResult
                >,
            },
          })
          sessions.set(threadId, s)
          yield* FiberMap.run(fibers, threadId)(consume(s, onUnexpectedExit))
        })

        const sendTurn = Effect.fn("ClaudeAdapter.sendTurn")(function*(threadId: string, text: string) {
          const s = yield* get(threadId)
          if (s.turnId) return yield* new TurnInProgress({ threadId })
          const turnId = crypto.randomUUID()
          s.turnId = turnId
          s.interruptRequested = false
          yield* emit({ _tag: "TurnStarted", threadId, turnId, text })
          s.input.push({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null })
          return { turnId }
        })

        const interrupt = Effect.fn("ClaudeAdapter.interrupt")(function*(threadId: string) {
          const s = yield* get(threadId)
          if (!s.turnId) return
          s.interruptRequested = true
          yield* denyAll(s, "Interrupted by user")
          yield* Effect.ignore(Effect.tryPromise(() => s.query.interrupt()))
        })

        const respondToApproval = Effect.fn("ClaudeAdapter.respondToApproval")(function*(
          threadId: string,
          requestId: string,
          decision: Decision,
          message?: string,
        ) {
          const s = yield* get(threadId)
          const found = yield* settle(s, requestId, { decision, message })
          if (!found) return yield* new ApprovalNotFound({ requestId })
        })

        const stopSession = Effect.fn("ClaudeAdapter.stopSession")(function*(threadId: string) {
          const s = yield* get(threadId)
          yield* denyAll(s, "Session stopped")
          yield* finishTurn(s, "interrupted")
          close(s)
          yield* FiberMap.remove(fibers, threadId)
          sessions.delete(threadId)
        })

        const setPermissionMode = Effect.fn("ClaudeAdapter.setPermissionMode")(function*(
          threadId: string,
          permissionMode: PermissionMode,
        ) {
          const s = yield* get(threadId)
          yield* Effect.tryPromise(() => s.query.setPermissionMode(permissionMode)).pipe(
            Effect.matchEffect({
              onSuccess: () => emit({ _tag: "PermissionModeChanged", threadId, permissionMode }),
              onFailure: (cause) =>
                emit({ _tag: "ProviderError", threadId, message: `Failed to set permission mode: ${String(cause)}` }),
            }),
          )
        })

        return ClaudeAdapter.of({
          kind: "claude",
          startSession,
          sendTurn,
          interrupt,
          respondToApproval,
          stopSession,
          setPermissionMode,
        })
      }),
    )

  static readonly layer = ClaudeAdapter.layerWith(sdkQuery)
}

function toPermissionMode(mode: unknown): PermissionMode | undefined {
  switch (mode) {
    case "default":
    case "acceptEdits":
    case "bypassPermissions":
    case "plan":
    case "dontAsk":
    case "auto":
      return mode
    default:
      return undefined
  }
}

function toolResultText(content: unknown): string {
  if (typeof content === "string") return content
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        part && typeof part === "object" && "text" in part && typeof part.text === "string"
          ? part.text
          : `[${(part as { type?: string })?.type ?? "content"}]`
      )
      .join("\n")
  }
  return content == null ? "" : JSON.stringify(content)
}
