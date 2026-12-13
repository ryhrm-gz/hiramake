import type { Effect } from "effect"
import type { ApprovalNotFound, Decision, PermissionMode, ProviderKind, ThreadNotFound, TurnInProgress } from "@ade/protocol"

export interface ApprovalResponseInput {
  readonly decision: Decision
  readonly message?: string | undefined
  readonly optionId?: string | undefined
  readonly answers?: Readonly<Record<string, string>> | undefined
}

export interface StartSessionInput {
  readonly threadId: string
  readonly cwd: string
  readonly model?: string | undefined
  readonly permissionMode?: PermissionMode | undefined
  readonly resumeSessionId?: string | undefined
  readonly onUnexpectedExit?: (() => Effect.Effect<void>) | undefined
}

/**
 * One implementation per agent (Claude, Codex, ACP, ...). It owns the agent's
 * process and turns the agent's own stream into AppEvents via EventStore.
 * Nothing outside an adapter knows which agent is underneath.
 */
export interface ProviderAdapter {
  readonly kind: ProviderKind
  startSession(input: StartSessionInput): Effect.Effect<void>
  sendTurn(threadId: string, text: string): Effect.Effect<{ turnId: string }, ThreadNotFound | TurnInProgress>
  interrupt(threadId: string): Effect.Effect<void, ThreadNotFound>
  respondToApproval(
    threadId: string,
    requestId: string,
    response: ApprovalResponseInput,
  ): Effect.Effect<void, ThreadNotFound | ApprovalNotFound>
  stopSession(threadId: string): Effect.Effect<void, ThreadNotFound>
  setPermissionMode(threadId: string, permissionMode: PermissionMode): Effect.Effect<void, ThreadNotFound>
}
