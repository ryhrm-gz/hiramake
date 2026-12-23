import { Cause, Context, Effect, Option, Schema } from "effect";
import { Command } from "effect/ui";
import { Toaster } from "effect/ui/kit";
import {
  AgentsSettingsPatch,
  Decision,
  EffortLevel,
  GitAction,
  GitActionModelsPatch,
  MessageInput,
  ModelChoice,
  PermissionMode,
  ProviderKind,
  Settings,
  WorktreeSetup,
  WorktreeUse,
} from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";

export class CommandError extends Schema.TaggedError<CommandError>()("CommandError", {
  message: Schema.String,
}) {}

/** What a failed Command or query shows: its CommandError's message, or the cause of a defect. */
export const failureMessage = (cause: Cause.Cause<CommandError>): string =>
  Option.match(Cause.findErrorOption(cause), {
    onSome: (err) => err.message,
    onNone: () => Cause.pretty(cause),
  });

const hasTag = (err: unknown): err is { readonly _tag: string } =>
  typeof err === "object" && err !== null && "_tag" in err && typeof err._tag === "string";

export const formatApiError = (err: unknown): string => {
  if (hasTag(err)) {
    switch (err._tag) {
      case "ThreadNotFound":
        return `スレッドが見つかりません (${"threadId" in err ? String(err.threadId) : ""})`;
      case "TurnInProgress":
        return "このスレッドではすでにターンが実行中です";
      case "ApprovalNotFound":
        return "承認リクエストはすでに処理されています";
      case "ProviderUnavailable":
        return "message" in err ? String(err.message) : "Provider を利用できません";
      case "AttachmentNotFound":
        return "添付ファイルが見つかりません。外してから添付し直してください";
      case "AttachmentTooLarge":
        return `添付ファイルが大きすぎます: ${"name" in err ? String(err.name) : ""}`;
      case "AttachmentSaveFailed":
        return `添付ファイルを保存できませんでした: ${"message" in err ? String(err.message) : ""}`;
      case "ToolOutputNotFound":
        return "出力は残っていません";
      case "ThreadAlreadyActive":
        return "スレッドはすでにアクティブです";
      case "ProjectNotFound":
        return `プロジェクトが見つかりません (${"cwd" in err ? String(err.cwd) : ""})`;
      case "InvalidProjectPath":
        return `無効なプロジェクトフォルダです (${"cwd" in err ? String(err.cwd) : ""})`;
      case "NotAGitRepository":
        return `Git リポジトリではありません — 先に \`git init\` を実行してください (${"cwd" in err ? String(err.cwd) : ""})`;
      case "WorktreeCreationFailed":
        return `Worktree を作成できませんでした: ${"message" in err ? String(err.message) : ""}`;
      case "WorktreeNotFound":
        return `Worktree が見つかりません (${"path" in err ? String(err.path) : ""})`;
      case "WorktreeInUse":
        return "この Worktree は使用中のため、自動では削除されません";
      case "WorktreeRemovalFailed":
        return `Worktree を削除できませんでした: ${"message" in err ? String(err.message) : ""}`;
      case "ThreadArchived":
        return "このスレッドの Worktree は削除されているため、メッセージを送信できません";
      case "InvalidSettings":
        return "message" in err ? String(err.message) : "設定内容が正しくありません";
      case "InvalidGitFilePath":
        return `無効な Git ファイルパスです: ${"file" in err ? String(err.file) : ""}`;
      case "FileNotFound":
        return `ファイルが見つかりません: ${"file" in err ? String(err.file) : ""}`;
      case "FileReadFailed":
        return `ファイルを読み込めませんでした: ${"message" in err ? String(err.message) : ""}`;
      case "GitCommandFailed":
        return "message" in err ? String(err.message) : "Git コマンドの実行に失敗しました";
      case "NothingToPush":
        return "プッシュするコミットがありません";
      case "PushRejected":
        return "リモートのブランチに、まだ取り込んでいないコミットがあります。取り込んでからプッシュしてください";
      case "NothingToMerge":
        return "マージするコミットがありません";
      case "MergeConflicts": {
        const base = "baseBranch" in err ? String(err.baseBranch) : "分岐元";
        return `${base} と競合するためマージできません。ブランチのメニューの「競合を解決」で、${base} を取り込んで解決できます`;
      }
      case "GitActionUnavailable":
        return "いまの Worktree の状態では、この Git 操作を実行できません";
      case "TerminalNotFound":
        return `ターミナルが見つかりません (${"terminalId" in err ? String(err.terminalId) : ""})`;
      case "TerminalCreationFailed":
        return `ターミナルを起動できませんでした: ${"message" in err ? String(err.message) : ""}`;
    }
  }
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "object" && err !== null && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return String(err);
};

/** Shows the system's dialog to pick a folder, which is the server's to show: a page never learns a folder's path. */
export class PickDirectory extends Command.Service<PickDirectory>()("hiramake/desktop/PickDirectory", {
  success: Schema.NullOr(Schema.String),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return () =>
        client.pickDirectory().pipe(
          Effect.map(({ path }) => path),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        );
    }),
  );
}

export class AddProject extends Command.Service<AddProject>()("hiramake/desktop/AddProject", {
  args: {
    cwd: Schema.String,
  },
  success: Schema.Struct({ cwd: Schema.String, seq: Schema.Int }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ cwd }) =>
        client
          .addProject({ payload: { cwd } })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

export interface ConfirmOptions {
  readonly message: string;
  readonly detail: string;
}

/** The browser's own dialog to confirm something. A Reference, so the app needs no Layer for it; tests answer it. */
export const ConfirmDialog = Context.Reference<{ readonly ask: (options: ConfirmOptions) => Effect.Effect<boolean> }>(
  "hiramake/desktop/ConfirmDialog",
  {
    defaultValue: () => ({
      ask: ({ message, detail }) => Effect.sync(() => globalThis.confirm(`${message}\n\n${detail}`)),
    }),
  },
);

export class ConfirmRemoveProject extends Command.Service<ConfirmRemoveProject>()(
  "hiramake/desktop/ConfirmRemoveProject",
  {
    args: {
      name: Schema.String,
    },
    success: Schema.Boolean,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const dialog = yield* ConfirmDialog;
      return ({ name }) =>
        dialog.ask({
          message: `プロジェクト「${name}」を削除しますか？`,
          detail:
            "一覧から外れ、開いているターミナルは終了します。フォルダ、Worktree、スレッドは削除されず、もう一度追加すると元に戻ります。",
        });
    }),
  );
}

export class RemoveProject extends Command.Service<RemoveProject>()("hiramake/desktop/RemoveProject", {
  args: {
    cwd: Schema.String,
  },
  success: Schema.Struct({ cwd: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ cwd }) =>
        client.removeProject({ query: { cwd } }).pipe(
          Effect.as({ cwd }),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        );
    }),
  );
}

/** Updates the files copied and command run automatically for new worktrees of a project. */
export class UpdateProjectWorktreeSetup extends Command.Service<UpdateProjectWorktreeSetup>()(
  "hiramake/desktop/UpdateProjectWorktreeSetup",
  {
    args: {
      cwd: Schema.String,
      worktreeSetup: WorktreeSetup,
    },
    mode: "concurrent",
    success: Schema.Struct({ worktreeSetup: WorktreeSetup, seq: Schema.Int }),
    error: CommandError,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return (payload) =>
        client
          .updateProjectWorktreeSetup({ payload })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

/** Runs the project's worktree setup in an existing worktree. */
export class RunWorktreeSetup extends Command.Service<RunWorktreeSetup>()("hiramake/desktop/RunWorktreeSetup", {
  args: {
    path: Schema.String,
  },
  mode: "concurrent",
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) =>
        client
          .runWorktreeSetup({ payload: { path } })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

export class CreateWorktree extends Command.Service<CreateWorktree>()("hiramake/desktop/CreateWorktree", {
  args: {
    projectCwd: Schema.String,
  },
  mode: "concurrent",
  success: Schema.Struct({ path: Schema.String, branch: Schema.String, seq: Schema.Int }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ projectCwd }) =>
        client
          .createWorktree({ payload: { projectCwd } })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

export class ConfirmRemoveWorktree extends Command.Service<ConfirmRemoveWorktree>()(
  "hiramake/desktop/ConfirmRemoveWorktree",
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
    Effect.gen(function* () {
      const dialog = yield* ConfirmDialog;
      return ({ branch, threadCount, deleteThreads, deleteBranch }) => {
        const threadNote =
          threadCount === 0
            ? ""
            : deleteThreads
              ? `${threadCount} 件のスレッドも削除されます。`
              : `${threadCount} 件のスレッドはプロジェクトフォルダの履歴に読み取り専用として残ります。`;
        const branchNote = deleteBranch
          ? `ローカルブランチ「${branch}」も削除されます（未マージのコミットも含まれます）。`
          : `ブランチ「${branch}」は残ります。`;
        return dialog.ask({
          message: `Worktree「${branch}」を削除しますか？`,
          detail: `Worktree のフォルダは未コミットの変更を含めて削除されます。${branchNote}${threadNote}`,
        });
      };
    }),
  );
}

export class RemoveWorktree extends Command.Service<RemoveWorktree>()("hiramake/desktop/RemoveWorktree", {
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
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) =>
        client
          .removeWorktree({ query: { path } })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

/** Removes a worktree nothing was done in. `kept` says what was, when the worktree is therefore still there. */
export class DiscardWorktree extends Command.Service<DiscardWorktree>()("hiramake/desktop/DiscardWorktree", {
  args: {
    path: Schema.String,
  },
  mode: "concurrent",
  success: Schema.Struct({
    kept: Schema.NullOr(WorktreeUse),
    branchError: Schema.NullOr(Schema.String),
  }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) =>
        client.discardWorktree({ payload: { path } }).pipe(
          Effect.map(({ branchError }) => ({ kept: null, branchError: branchError ?? null })),
          Effect.catchTag("WorktreeInUse", ({ use }) => Effect.succeed({ kept: use, branchError: null })),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        );
    }),
  );
}

/** Changes only the settings given. */
export class UpdateSettings extends Command.Service<UpdateSettings>()("hiramake/desktop/UpdateSettings", {
  args: {
    worktreeRoot: Schema.optional(Schema.NullOr(Schema.String)),
    deleteThreadsWithWorktree: Schema.optional(Schema.Boolean),
    deleteBranchWithWorktree: Schema.optional(Schema.Boolean),
    pullPrimaryBranch: Schema.optional(Schema.Boolean),
    branchNaming: Schema.optional(Schema.NullOr(ModelChoice)),
    gitActions: Schema.optional(GitActionModelsPatch),
    agents: Schema.optional(AgentsSettingsPatch),
  },
  success: Schema.Struct({ settings: Settings, seq: Schema.Int }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return (patch) =>
        client
          .updateSettings({ payload: patch })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

export class StartThread extends Command.Service<StartThread>()("hiramake/desktop/StartThread", {
  args: {
    provider: ProviderKind,
    cwd: Schema.String,
    model: Schema.NullOr(Schema.String),
    effort: Schema.optional(Schema.NullOr(EffortLevel)),
    permissionMode: Schema.optional(PermissionMode),
    initialMessage: MessageInput,
  },
  success: Schema.Struct({ threadId: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ provider, cwd, model, effort, permissionMode, initialMessage }) =>
        client
          .startThread({
            payload: {
              provider,
              cwd,
              ...(model !== null && model !== "" ? { model } : {}),
              ...(effort !== undefined && effort !== null ? { effort } : {}),
              ...(permissionMode !== undefined ? { permissionMode } : {}),
              initialMessage,
            },
          })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

/** Has an agent carry out a git action in the worktree at `path`, in a new thread. */
export class StartGitAction extends Command.Service<StartGitAction>()("hiramake/desktop/StartGitAction", {
  args: { path: Schema.String, action: GitAction },
  mode: "concurrent",
  success: Schema.Struct({ threadId: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return (payload) =>
        client
          .startGitAction({ payload })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

/** How much of a thread's title, which is all of its first message, a dialog shows. */
const DIALOG_TITLE_LENGTH = 60;

export class ConfirmDeleteThread extends Command.Service<ConfirmDeleteThread>()(
  "hiramake/desktop/ConfirmDeleteThread",
  {
    args: {
      title: Schema.String,
      running: Schema.Boolean,
    },
    success: Schema.Boolean,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const dialog = yield* ConfirmDialog;
      return ({ title, running }) => {
        const characters = [...title];
        const shown =
          characters.length > DIALOG_TITLE_LENGTH ? `${characters.slice(0, DIALOG_TITLE_LENGTH).join("")}…` : title;
        return dialog.ask({
          message: `スレッド「${shown}」を削除しますか？`,
          detail: `${running ? "実行中の処理は中断されます。" : ""}会話の履歴と添付ファイルが削除され、元に戻せません。`,
        });
      };
    }),
  );
}

export class DeleteThread extends Command.Service<DeleteThread>()("hiramake/desktop/DeleteThread", {
  args: {
    threadId: Schema.String,
  },
  mode: "concurrent",
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId }) =>
        client
          .deleteThread({ params: { threadId } })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

export class SendTurn extends Command.Service<SendTurn>()("hiramake/desktop/SendTurn", {
  args: {
    threadId: Schema.String,
    message: MessageInput,
  },
  success: Schema.Struct({ turnId: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId, message }) =>
        client
          .sendTurn({
            params: { threadId },
            payload: message,
          })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}

export class InterruptThread extends Command.Service<InterruptThread>()("hiramake/desktop/InterruptThread", {
  args: {
    threadId: Schema.String,
  },
  success: Schema.Struct({ threadId: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId }) =>
        client.interrupt({ params: { threadId } }).pipe(
          Effect.as({ threadId }),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        );
    }),
  );
}

export class RespondToApproval extends Command.Service<RespondToApproval>()("hiramake/desktop/RespondToApproval", {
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
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId, requestId, decision, message, optionId, answers }) =>
        client
          .respondToApproval({
            params: { threadId, requestId },
            payload: {
              decision,
              ...(message !== null && message !== "" ? { message } : {}),
              ...(optionId !== undefined ? { optionId } : {}),
              ...(answers !== undefined ? { answers } : {}),
            },
          })
          .pipe(
            Effect.as({ requestId }),
            Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
          );
    }),
  );
}

export class SetModel extends Command.Service<SetModel>()("hiramake/desktop/SetModel", {
  args: {
    threadId: Schema.String,
    model: Schema.String,
  },
  success: Schema.Struct({ model: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId, model }) =>
        client
          .setModel({
            params: { threadId },
            payload: { model },
          })
          .pipe(
            Effect.as({ model }),
            Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
          );
    }),
  );
}

export class SetEffort extends Command.Service<SetEffort>()("hiramake/desktop/SetEffort", {
  args: {
    threadId: Schema.String,
    effort: EffortLevel,
  },
  success: Schema.Struct({ effort: EffortLevel }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId, effort }) =>
        client
          .setEffort({
            params: { threadId },
            payload: { effort },
          })
          .pipe(
            Effect.as({ effort }),
            Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
          );
    }),
  );
}

export class OpenInEditor extends Command.Service<OpenInEditor>()("hiramake/desktop/OpenInEditor", {
  args: { path: Schema.String },
  success: Schema.Struct({ path: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) =>
        client.openInEditor({ payload: { path } }).pipe(
          Effect.as({ path }),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        );
    }),
  );
}

export class OpenInTerminal extends Command.Service<OpenInTerminal>()("hiramake/desktop/OpenInTerminal", {
  args: { path: Schema.String },
  success: Schema.Struct({ path: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) =>
        client.openInTerminal({ payload: { path } }).pipe(
          Effect.as({ path }),
          Effect.mapError((err) => new CommandError({ message: formatApiError(err) })),
        );
    }),
  );
}

export class CopyText extends Command.Service<CopyText>()("hiramake/desktop/CopyText", {
  args: { text: Schema.String },
  success: Schema.Struct({ text: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(({ text }) =>
    Effect.tryPromise({
      try: () => navigator.clipboard.writeText(text),
      catch: () => new CommandError({ message: "テキストをコピーできませんでした" }),
    }).pipe(Effect.as({ text })),
  );
}

/** Shows a short notice in the app's toast stack, such as "Copied path". */
export class ShowToast extends Command.Service<ShowToast>()("hiramake/desktop/ShowToast", {
  args: {
    id: Schema.String,
    title: Schema.String,
    description: Schema.optional(Schema.String),
  },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const toaster = yield* Toaster;
      return (toast) => toaster.add(toast);
    }),
  );
}
