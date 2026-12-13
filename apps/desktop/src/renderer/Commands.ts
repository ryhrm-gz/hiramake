import { Effect, Schema } from "effect"
import { Command } from "effect/ui"
import { Decision, PermissionMode, ProviderKind } from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import { DesktopBridge } from "./DesktopBridge"

export class CommandError extends Schema.TaggedError<CommandError>()("CommandError", {
  message: Schema.String,
}) {}

const hasTag = (err: unknown): err is { readonly _tag: string } =>
  typeof err === "object" && err !== null && "_tag" in err && typeof err._tag === "string"

export const formatApiError = (err: unknown): string => {
  if (hasTag(err)) {
    switch (err._tag) {
      case "ThreadNotFound":
        return `Thread not found (${"threadId" in err ? String(err.threadId) : ""})`
      case "TurnInProgress":
        return "A turn is already running in this thread"
      case "ApprovalNotFound":
        return "Approval request is no longer pending"
      case "ProviderUnavailable":
        return `Provider unavailable: ${"provider" in err ? String(err.provider) : ""}`
      case "ThreadAlreadyActive":
        return "Thread is already active"
      case "ProjectNotFound":
        return `Project not found (${"cwd" in err ? String(err.cwd) : ""})`
      case "InvalidProjectPath":
        return `Invalid project folder (${"cwd" in err ? String(err.cwd) : ""})`
    }
  }
  if (err instanceof Error && err.message) return err.message
  if (typeof err === "object" && err !== null && "message" in err && typeof err.message === "string") {
    return err.message
  }
  return String(err)
}

export class PickDirectory extends Command.Service<PickDirectory>()("ade/desktop/PickDirectory", {
  success: Schema.NullOr(Schema.String),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const bridge = yield* DesktopBridge
      return () => bridge.pickDirectory
    }),
  )
}

export class AddProject extends Command.Service<AddProject>()("ade/desktop/AddProject", {
  args: {
    cwd: Schema.String,
  },
  success: Schema.Struct({ cwd: Schema.String, seq: Schema.Int }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ cwd }) =>
        client.addProject({ payload: { cwd } }).pipe(
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

export class RemoveProject extends Command.Service<RemoveProject>()("ade/desktop/RemoveProject", {
  args: {
    cwd: Schema.String,
  },
  success: Schema.Struct({ cwd: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ cwd }) =>
        client.removeProject({ query: { cwd } }).pipe(
          Effect.as({ cwd }),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

export class StartThread extends Command.Service<StartThread>()("ade/desktop/StartThread", {
  args: {
    provider: ProviderKind,
    cwd: Schema.String,
    model: Schema.NullOr(Schema.String),
    permissionMode: PermissionMode,
    initialMessage: Schema.NullOr(Schema.String),
  },
  success: Schema.Struct({ threadId: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ provider, cwd, model, permissionMode, initialMessage }) =>
        client.startThread({
          payload: {
            provider,
            cwd,
            ...(model !== null && model !== "" ? { model } : {}),
            permissionMode,
            ...(initialMessage !== null && initialMessage !== "" ? { initialMessage } : {}),
          },
        }).pipe(
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

export class SendTurn extends Command.Service<SendTurn>()("ade/desktop/SendTurn", {
  args: {
    threadId: Schema.String,
    text: Schema.String,
  },
  success: Schema.Struct({ turnId: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ threadId, text }) =>
        client.sendTurn({
          params: { threadId },
          payload: { text },
        }).pipe(
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

export class InterruptThread extends Command.Service<InterruptThread>()("ade/desktop/InterruptThread", {
  args: {
    threadId: Schema.String,
  },
  success: Schema.Struct({ threadId: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ threadId }) =>
        client.interrupt({ params: { threadId } }).pipe(
          Effect.as({ threadId }),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

export class RespondToApproval extends Command.Service<RespondToApproval>()("ade/desktop/RespondToApproval", {
  args: {
    threadId: Schema.String,
    requestId: Schema.String,
    decision: Decision,
    message: Schema.NullOr(Schema.String),
  },
  mode: "concurrent",
  success: Schema.Struct({ requestId: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ threadId, requestId, decision, message }) =>
        client.respondToApproval({
          params: { threadId, requestId },
          payload: {
            decision,
            ...(message !== null && message !== "" ? { message } : {}),
          },
        }).pipe(
          Effect.as({ requestId }),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

export class StopThread extends Command.Service<StopThread>()("ade/desktop/StopThread", {
  args: {
    threadId: Schema.String,
  },
  success: Schema.Struct({ threadId: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ threadId }) =>
        client.stopThread({ params: { threadId } }).pipe(
          Effect.as({ threadId }),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

export class ResumeThread extends Command.Service<ResumeThread>()("ade/desktop/ResumeThread", {
  args: {
    threadId: Schema.String,
  },
  success: Schema.Struct({ threadId: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ threadId }) =>
        client.resumeThread({ params: { threadId } }).pipe(
          Effect.as({ threadId }),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

export class SetPermissionMode extends Command.Service<SetPermissionMode>()("ade/desktop/SetPermissionMode", {
  args: {
    threadId: Schema.String,
    permissionMode: PermissionMode,
  },
  success: Schema.Struct({ permissionMode: PermissionMode }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ threadId, permissionMode }) =>
        client.setPermissionMode({
          params: { threadId },
          payload: { permissionMode },
        }).pipe(
          Effect.as({ permissionMode }),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}
