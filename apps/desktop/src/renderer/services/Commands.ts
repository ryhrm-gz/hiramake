import { Cause, Effect, Option, Schema } from "effect"
import { Command } from "effect/ui"
import { Toaster } from "effect/ui/kit"
import { AgentsSettingsPatch, Decision, EffortLevel, PermissionMode, ProviderKind, Settings } from "@ade/protocol"
import { AdeClient } from "./AdeClient"
import { DesktopBridge } from "./DesktopBridge"

export class CommandError extends Schema.TaggedError<CommandError>()("CommandError", {
  message: Schema.String,
}) {}

/** What a failed Command or query shows: its CommandError's message, or the cause of a defect. */
export const failureMessage = (cause: Cause.Cause<CommandError>): string =>
  Option.match(Cause.findErrorOption(cause), {
    onSome: (err) => err.message,
    onNone: () => Cause.pretty(cause),
  })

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
      case "NotAGitRepository":
        return `Not a git repository — run \`git init\` first (${"cwd" in err ? String(err.cwd) : ""})`
      case "WorktreeCreationFailed":
        return `Could not create worktree: ${"message" in err ? String(err.message) : ""}`
      case "WorktreeNotFound":
        return `Worktree not found (${"path" in err ? String(err.path) : ""})`
      case "WorktreeRemovalFailed":
        return `Could not remove worktree: ${"message" in err ? String(err.message) : ""}`
      case "ThreadArchived":
        return "This thread's worktree was removed; it can no longer take messages"
      case "InvalidSettings":
        return "message" in err ? String(err.message) : "Invalid settings"
      case "InvalidGitFilePath":
        return `Invalid git file path: ${"file" in err ? String(err.file) : ""}`
      case "GitCommandFailed":
        return "message" in err ? String(err.message) : "Git command failed"
      case "TerminalNotFound":
        return `Terminal not found (${"terminalId" in err ? String(err.terminalId) : ""})`
      case "TerminalCreationFailed":
        return `Could not start terminal: ${"message" in err ? String(err.message) : ""}`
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

export class CreateWorktree extends Command.Service<CreateWorktree>()("ade/desktop/CreateWorktree", {
  args: {
    projectCwd: Schema.String,
  },
  mode: "concurrent",
  success: Schema.Struct({ path: Schema.String, branch: Schema.String, seq: Schema.Int }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ projectCwd }) =>
        client.createWorktree({ payload: { projectCwd } }).pipe(
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

export class ConfirmRemoveWorktree extends Command.Service<ConfirmRemoveWorktree>()(
  "ade/desktop/ConfirmRemoveWorktree",
  {
    args: {
      branch: Schema.String,
      threadCount: Schema.Int,
      deleteThreads: Schema.Boolean,
      deleteBranch: Schema.Boolean,
    },
    success: Schema.Boolean,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const bridge = yield* DesktopBridge
      return ({ branch, threadCount, deleteThreads, deleteBranch }) => {
        const threads = threadCount === 1 ? "1 thread" : `${threadCount} threads`
        const threadNote = threadCount === 0
          ? ""
          : deleteThreads
          ? ` Its ${threads} will be deleted.`
          : ` Its ${threads} will be kept as read-only history in the project folder.`
        const branchNote = deleteBranch
          ? ` The local branch "${branch}" is deleted too, including commits not merged elsewhere.`
          : ` The branch "${branch}" is kept.`
        return bridge.confirm({
          message: `Delete worktree "${branch}"?`,
          detail: `The worktree folder is removed, including uncommitted changes.${branchNote}${threadNote}`,
          confirmLabel: "Delete",
        })
      }
    }),
  )
}

export class RemoveWorktree extends Command.Service<RemoveWorktree>()("ade/desktop/RemoveWorktree", {
  args: {
    path: Schema.String,
  },
  mode: "concurrent",
  success: Schema.Struct({
    deletedThreadIds: Schema.Array(Schema.String),
    branchDeleted: Schema.Boolean,
    branchError: Schema.optional(Schema.String),
    seq: Schema.Int,
  }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ path }) =>
        client.removeWorktree({ query: { path } }).pipe(
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

/** Changes only the settings given. */
export class UpdateSettings extends Command.Service<UpdateSettings>()("ade/desktop/UpdateSettings", {
  args: {
    worktreeRoot: Schema.optional(Schema.NullOr(Schema.String)),
    deleteThreadsWithWorktree: Schema.optional(Schema.Boolean),
    deleteBranchWithWorktree: Schema.optional(Schema.Boolean),
    agents: Schema.optional(AgentsSettingsPatch),
  },
  success: Schema.Struct({ settings: Settings, seq: Schema.Int }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return (patch) =>
        client.updateSettings({ payload: patch }).pipe(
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
    effort: Schema.optional(Schema.NullOr(EffortLevel)),
    permissionMode: Schema.optional(PermissionMode),
    initialMessage: Schema.NullOr(Schema.String),
  },
  success: Schema.Struct({ threadId: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ provider, cwd, model, effort, permissionMode, initialMessage }) =>
        client.startThread({
          payload: {
            provider,
            cwd,
            ...(model !== null && model !== "" ? { model } : {}),
            ...(effort !== undefined && effort !== null ? { effort } : {}),
            ...(permissionMode !== undefined ? { permissionMode } : {}),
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
    optionId: Schema.optional(Schema.String),
    answers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  },
  mode: "concurrent",
  success: Schema.Struct({ requestId: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ threadId, requestId, decision, message, optionId, answers }) =>
        client.respondToApproval({
          params: { threadId, requestId },
          payload: {
            decision,
            ...(message !== null && message !== "" ? { message } : {}),
            ...(optionId !== undefined ? { optionId } : {}),
            ...(answers !== undefined ? { answers } : {}),
          },
        }).pipe(
          Effect.as({ requestId }),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

export class SetModel extends Command.Service<SetModel>()("ade/desktop/SetModel", {
  args: {
    threadId: Schema.String,
    model: Schema.String,
  },
  success: Schema.Struct({ model: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ threadId, model }) =>
        client.setModel({
          params: { threadId },
          payload: { model },
        }).pipe(
          Effect.as({ model }),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

export class SetEffort extends Command.Service<SetEffort>()("ade/desktop/SetEffort", {
  args: {
    threadId: Schema.String,
    effort: EffortLevel,
  },
  success: Schema.Struct({ effort: EffortLevel }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const client = yield* AdeClient
      return ({ threadId, effort }) =>
        client.setEffort({
          params: { threadId },
          payload: { effort },
        }).pipe(
          Effect.as({ effort }),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        )
    }),
  )
}

export class OpenInEditor extends Command.Service<OpenInEditor>()("ade/desktop/OpenInEditor", {
  args: { path: Schema.String },
  success: Schema.Struct({ path: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const bridge = yield* DesktopBridge
      return ({ path }) =>
        bridge.openInEditor(path).pipe(
          Effect.flatMap((result) =>
            result.ok
              ? Effect.succeed({ path })
              : Effect.fail(new CommandError({ message: result.error ?? "Could not open in editor" }))
          ),
        )
    }),
  )
}

export class OpenInTerminal extends Command.Service<OpenInTerminal>()("ade/desktop/OpenInTerminal", {
  args: { path: Schema.String },
  success: Schema.Struct({ path: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const bridge = yield* DesktopBridge
      return ({ path }) =>
        bridge.openInTerminal(path).pipe(
          Effect.flatMap((result) =>
            result.ok
              ? Effect.succeed({ path })
              : Effect.fail(new CommandError({ message: result.error ?? "Could not open terminal" }))
          ),
        )
    }),
  )
}

export class CopyText extends Command.Service<CopyText>()("ade/desktop/CopyText", {
  args: { text: Schema.String },
  success: Schema.Struct({ text: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const bridge = yield* DesktopBridge
      return ({ text }) =>
        bridge.copyText(text).pipe(
          Effect.flatMap((result) =>
            result.ok
              ? Effect.succeed({ text })
              : Effect.fail(new CommandError({ message: result.error ?? "Could not copy text" }))
          ),
        )
    }),
  )
}

/** Shows a short notice in the app's toast stack, such as "Copied path". */
export class ShowToast extends Command.Service<ShowToast>()("ade/desktop/ShowToast", {
  args: {
    id: Schema.String,
    title: Schema.String,
    description: Schema.optional(Schema.String),
  },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const toaster = yield* Toaster
      return (toast) => toaster.add(toast)
    }),
  )
}
