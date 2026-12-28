import { Cause, Context, Effect, Option, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Toaster } from "effect/ui/kit";
import {
  Decision,
  EffortLevel,
  GitAction,
  MessageInput,
  ProjectIcon,
  ProviderKind,
  type WorktreeRemoval,
  type WorktreeTeardownFailed,
  WorktreeUse,
} from "@hiramake/protocol";
import { FollowUp } from "@hiramake/protocol/window";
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

type Client = HiramakeClient["Service"];

/** What any of the server's endpoints fails with, or the way to it. */
type ApiError = {
  [Name in keyof Client]: Client[Name] extends (...args: never) => Effect.Effect<infer _, infer E> ? E : never;
}[keyof Client];

export const formatApiError = (err: ApiError): string => {
  switch (err._tag) {
    case "ThreadNotFound":
      return `スレッドが見つかりません (${err.threadId})`;
    case "TurnInProgress":
      return "このスレッドはすでに実行中です";
    case "QueuedMessageNotFound":
      return "このメッセージはすでに送信または削除されています";
    case "ApprovalNotFound":
      return "承認リクエストはすでに処理されています";
    case "AttachmentNotFound":
      return "添付ファイルが見つかりません。外してから添付し直してください";
    case "ToolOutputNotFound":
      return "出力は残っていません";
    case "ProjectNotFound":
      return `プロジェクトが見つかりません (${err.cwd})`;
    case "InvalidProjectPath":
      return `無効なプロジェクトフォルダです (${err.cwd})`;
    case "NotAGitRepository":
      return `Git リポジトリではありません — 先に \`git init\` を実行してください (${err.cwd})`;
    case "ProjectNeedsGit":
      return `Git リポジトリではありません (${err.cwd})`;
    case "ProjectFolderExists":
      return `同じ名前のフォルダかファイルがすでにあります。別の名前にするか、「既存のフォルダを選択」から追加してください (${err.cwd})`;
    case "ProjectSetupFailed":
      return `プロジェクトを追加できませんでした: ${err.message}`;
    case "WorktreeCreationFailed":
      return `Worktree を作成できませんでした: ${err.message}`;
    case "WorktreeNotFound":
      return `Worktree が見つかりません (${err.path})`;
    case "WorktreeRemovalFailed":
      return `Worktree を削除できませんでした: ${err.message}`;
    case "ThreadArchived":
      return "このスレッドの Worktree は削除されているため、メッセージを送信できません";
    case "TurnNotFound":
      return "このメッセージはすでにスレッドにありません";
    case "TurnNotRecorded":
      return "このターンの変更は記録されていません";
    case "BaseBranchNotFound":
      return "この Worktree の分岐元ブランチが見つかりません";
    case "InvalidGitFilePath":
      return `無効な Git ファイルパスです: ${err.file}`;
    case "FileNotFound":
      return `ファイルが見つかりません: ${err.file}`;
    case "FileReadFailed":
      return `ファイルを読み込めませんでした: ${err.message}`;
    case "NothingToPush":
      return "プッシュするコミットがありません";
    case "PushRejected":
      return "リモートのブランチに、まだ取り込んでいないコミットがあります。取り込んでからプッシュしてください";
    case "NothingToMerge":
      return "マージするコミットがありません";
    case "MergeConflicts":
      return `${err.baseBranch} と競合するためマージできません。Git ボタンのメニューから「競合を解決」を選ぶと、${err.baseBranch} を取り込んで解決できます`;
    case "GitActionUnavailable":
      return "現在の Worktree の状態では、この Git 操作を実行できません";
    case "PullRequestNotFound":
      return `PR #${err.number} はすでにマージ・クローズされたか、この Worktree の PR ではありません`;
    case "GitHubFailed":
      return `GitHub の操作に失敗しました: ${err.message}`;
    case "TerminalCreationFailed":
      return `ターミナルを起動できませんでした: ${err.message}`;
    default:
      return err.message;
  }
};

/** Fails with a CommandError that says what went wrong at the server. */
export const orCommandError = Effect.mapError((err: ApiError) => new CommandError({ message: formatApiError(err) }));

/** Shows the system's dialog to pick a folder, which is the server's to show: a page never learns a folder's path. */
export class PickDirectory extends Command.Service<PickDirectory>()("hiramake/web/PickDirectory", {
  success: Schema.NullOr(Schema.String),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return () =>
        client.pickDirectory().pipe(
          Effect.map(({ path }) => path),
          orCommandError,
        );
    }),
  );
}

/** Shows the system's dialog to name a new folder and pick where it goes. */
export class PickNewFolder extends Command.Service<PickNewFolder>()("hiramake/web/PickNewFolder", {
  success: Schema.NullOr(Schema.String),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return () =>
        client.pickNewFolder().pipe(
          Effect.map(({ path }) => path),
          orCommandError,
        );
    }),
  );
}

export const AddProjectResult = UiSchema.TaggedEnum({
  Added: { cwd: Schema.String, seq: Schema.Int },
  /** `outerRepository` is the root of the repository the folder is somewhere inside of, if it is. */
  NeedsGit: { cwd: Schema.String, outerRepository: Schema.NullOr(Schema.String) },
});

/** Adds a folder that is there. One without a repository gets it with `initGit`, and is otherwise not added. */
export class AddProject extends Command.Service<AddProject>()("hiramake/web/AddProject", {
  args: {
    cwd: Schema.String,
    initGit: Schema.Boolean,
  },
  success: AddProjectResult,
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ cwd, initGit }) =>
        client.addProject({ payload: { cwd, initGit } }).pipe(
          Effect.map((added) => AddProjectResult.Added(added)),
          Effect.catchTag("ProjectNeedsGit", ({ cwd, outerRepository }) =>
            Effect.succeed(AddProjectResult.NeedsGit({ cwd, outerRepository })),
          ),
          orCommandError,
        );
    }),
  );
}

/** Makes the folder with a repository in it, and adds it. */
export class CreateProject extends Command.Service<CreateProject>()("hiramake/web/CreateProject", {
  args: {
    cwd: Schema.String,
  },
  success: Schema.Struct({ cwd: Schema.String, seq: Schema.Int }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ cwd }) => client.createProject({ payload: { cwd } }).pipe(orCommandError);
    }),
  );
}

export interface ConfirmOptions {
  readonly message: string;
  readonly detail: string;
}

/** The browser's own dialog to confirm something. A Reference, so the app needs no Layer for it; tests answer it. */
export const ConfirmDialog = Context.Reference<{ readonly ask: (options: ConfirmOptions) => Effect.Effect<boolean> }>(
  "hiramake/web/ConfirmDialog",
  {
    defaultValue: () => ({
      ask: ({ message, detail }) => Effect.sync(() => globalThis.confirm(`${message}\n\n${detail}`)),
    }),
  },
);

/** Asks whether to make a folder a repository, which puts a `.git` into it. */
export class ConfirmInitGit extends Command.Service<ConfirmInitGit>()("hiramake/web/ConfirmInitGit", {
  args: {
    name: Schema.String,
    outerRepository: Schema.NullOr(Schema.String),
  },
  success: Schema.Boolean,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const dialog = yield* ConfirmDialog;
      return ({ name, outerRepository }) => {
        const outerNote =
          outerRepository === null
            ? ""
            : `\nこのフォルダは別の Git リポジトリ（${outerRepository}）の中にあります。このまま進めると、その中に独立したリポジトリが作成されます。`;
        return dialog.ask({
          message: `フォルダ「${name}」を Git リポジトリにしますか？`,
          detail: `プロジェクトとして追加するには Git リポジトリが必要です。空のコミットを 1 つ作成しますが、フォルダ内のファイルは変更されず、未コミットのまま残ります。${outerNote}`,
        });
      };
    }),
  );
}

export class ConfirmRemoveProject extends Command.Service<ConfirmRemoveProject>()("hiramake/web/ConfirmRemoveProject", {
  args: {
    name: Schema.String,
  },
  success: Schema.Boolean,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const dialog = yield* ConfirmDialog;
      return ({ name }) =>
        dialog.ask({
          message: `プロジェクト「${name}」を削除しますか？`,
          detail:
            "一覧から削除され、開いているターミナルは終了します。フォルダ、Worktree、スレッドは残るため、もう一度追加すると元に戻ります。",
        });
    }),
  );
}

export class RemoveProject extends Command.Service<RemoveProject>()("hiramake/web/RemoveProject", {
  args: {
    cwd: Schema.String,
  },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ cwd }) => client.removeProject({ query: { cwd } }).pipe(orCommandError);
    }),
  );
}

export class RenameProject extends Command.Service<RenameProject>()("hiramake/web/RenameProject", {
  args: {
    cwd: Schema.String,
    name: Schema.String,
  },
  mode: "concurrent",
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return (payload) => client.renameProject({ payload }).pipe(orCommandError);
    }),
  );
}

export class RunWorktreeSetup extends Command.Service<RunWorktreeSetup>()("hiramake/web/RunWorktreeSetup", {
  args: {
    path: Schema.String,
  },
  mode: "concurrent",
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) => client.runWorktreeSetup({ payload: { path } }).pipe(orCommandError);
    }),
  );
}

export class ChangeProjectIcon extends Command.Service<ChangeProjectIcon>()("hiramake/web/ChangeProjectIcon", {
  args: {
    cwd: Schema.String,
    icon: ProjectIcon,
  },
  mode: "concurrent",
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return (payload) => client.changeProjectIcon({ payload }).pipe(orCommandError);
    }),
  );
}

export class CreateWorktree extends Command.Service<CreateWorktree>()("hiramake/web/CreateWorktree", {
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
      return ({ projectCwd }) => client.createWorktree({ payload: { projectCwd } }).pipe(orCommandError);
    }),
  );
}

export class ConfirmRemoveWorktree extends Command.Service<ConfirmRemoveWorktree>()(
  "hiramake/web/ConfirmRemoveWorktree",
  {
    args: {
      branch: Schema.String,
      threadCount: Schema.Int,
      deleteThreads: Schema.Boolean,
      deleteBranch: Schema.Boolean,
      /** Whether a merged pull request has all that was done in it. */
      merged: Schema.Boolean,
    },
    success: Schema.Boolean,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const dialog = yield* ConfirmDialog;
      return ({ branch, threadCount, deleteThreads, deleteBranch, merged }) => {
        const threadNote =
          threadCount === 0
            ? ""
            : deleteThreads
              ? `${threadCount} 件のスレッドも削除されます。`
              : `${threadCount} 件のスレッドはプロジェクトフォルダの履歴に読み取り専用として残ります。`;
        const folderNote = merged
          ? "プルリクエストはマージ済みです。Worktree のフォルダは削除されます。"
          : "Worktree のフォルダは未コミットの変更を含めて削除されます。";
        const branchNote = deleteBranch
          ? `ローカルブランチ「${branch}」も${merged ? "" : "未マージのコミットを含めて"}削除されます。`
          : `ブランチ「${branch}」は残ります。`;
        return dialog.ask({
          message: `Worktree「${branch}」を削除しますか？`,
          detail: `${folderNote}${branchNote}${threadNote}`,
        });
      };
    }),
  );
}

/** How much of a failed teardown's output a dialog shows, from its end. */
const DIALOG_OUTPUT_LINES = 8;
const DIALOG_OUTPUT_LENGTH = 600;

/** Asks whether to remove a worktree although its teardown has failed. */
export class ConfirmSkipTeardown extends Command.Service<ConfirmSkipTeardown>()("hiramake/web/ConfirmSkipTeardown", {
  args: {
    branch: Schema.String,
    message: Schema.String,
    output: Schema.String,
  },
  success: Schema.Boolean,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const dialog = yield* ConfirmDialog;
      return ({ branch, message, output }) => {
        const end = output.trim().split("\n").slice(-DIALOG_OUTPUT_LINES).join("\n").slice(-DIALOG_OUTPUT_LENGTH);
        return dialog.ask({
          message: `クリーンアップに失敗しました。このまま Worktree「${branch}」を削除しますか？`,
          detail: `${message}${end === "" ? "" : `\n\n${end}`}\n\n続けると、クリーンアップを実行せずに削除します。`,
        });
      };
    }),
  );
}

export const WorktreeRemovalResult = UiSchema.TaggedEnum({
  Removed: { branchError: Schema.NullOr(Schema.String) },
  /** Something was done in it, so it is still there. Only of `DiscardWorktree`. */
  InUse: { use: WorktreeUse },
  /** It is still there. */
  TeardownFailed: { message: Schema.String, output: Schema.String },
});

const removed = ({ branchError }: WorktreeRemoval) =>
  WorktreeRemovalResult.Removed({ branchError: branchError ?? null });

const teardownFailed = ({ message, output }: WorktreeTeardownFailed) =>
  Effect.succeed(WorktreeRemovalResult.TeardownFailed({ message, output }));

export class RemoveWorktree extends Command.Service<RemoveWorktree>()("hiramake/web/RemoveWorktree", {
  args: {
    path: Schema.String,
    skipTeardown: Schema.Boolean,
  },
  mode: "concurrent",
  success: WorktreeRemovalResult,
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path, skipTeardown }) =>
        client
          .removeWorktree({ query: { path, ...(skipTeardown ? { skipTeardown: "true" } : {}) } })
          .pipe(Effect.map(removed), Effect.catchTag("WorktreeTeardownFailed", teardownFailed), orCommandError);
    }),
  );
}

/** Removes a worktree nothing was done in, and leaves any other. */
export class DiscardWorktree extends Command.Service<DiscardWorktree>()("hiramake/web/DiscardWorktree", {
  args: {
    path: Schema.String,
  },
  mode: "concurrent",
  success: WorktreeRemovalResult,
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) =>
        client.discardWorktree({ payload: { path } }).pipe(
          Effect.map(removed),
          Effect.catchTag("WorktreeInUse", ({ use }) => Effect.succeed(WorktreeRemovalResult.InUse({ use }))),
          Effect.catchTag("WorktreeTeardownFailed", teardownFailed),
          orCommandError,
        );
    }),
  );
}

export class StartThread extends Command.Service<StartThread>()("hiramake/web/StartThread", {
  args: {
    provider: ProviderKind,
    cwd: Schema.String,
    model: Schema.NullOr(Schema.String),
    effort: Schema.NullOr(EffortLevel),
    initialMessage: MessageInput,
  },
  success: Schema.Struct({ threadId: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ provider, cwd, model, effort, initialMessage }) =>
        client
          .startThread({
            payload: {
              provider,
              cwd,
              ...(model !== null ? { model } : {}),
              ...(effort !== null ? { effort } : {}),
              initialMessage,
            },
          })
          .pipe(orCommandError);
    }),
  );
}

/** Has the thread's agent carry out a git action, after the running turn if there is one. */
export class SendGitAction extends Command.Service<SendGitAction>()("hiramake/web/SendGitAction", {
  args: { threadId: Schema.String, action: GitAction },
  mode: "concurrent",
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId, action }) =>
        client.sendGitAction({ params: { threadId }, payload: { action } }).pipe(orCommandError);
    }),
  );
}

/** Starts a thread that carries out a git action in the worktree at `path`. */
export class StartGitAction extends Command.Service<StartGitAction>()("hiramake/web/StartGitAction", {
  args: {
    path: Schema.String,
    action: GitAction,
    provider: ProviderKind,
    model: Schema.NullOr(Schema.String),
    effort: Schema.NullOr(EffortLevel),
  },
  success: Schema.Struct({ threadId: Schema.String }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path, action, provider, model, effort }) =>
        client
          .startGitAction({
            payload: {
              path,
              action,
              provider,
              ...(model !== null ? { model } : {}),
              ...(effort !== null ? { effort } : {}),
            },
          })
          .pipe(orCommandError);
    }),
  );
}

/** How much of a thread's title, which is all of its first message, a dialog shows. */
const DIALOG_TITLE_LENGTH = 60;

export class ConfirmDeleteThread extends Command.Service<ConfirmDeleteThread>()("hiramake/web/ConfirmDeleteThread", {
  args: {
    title: Schema.String,
    running: Schema.Boolean,
  },
  success: Schema.Boolean,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const dialog = yield* ConfirmDialog;
      return ({ title, running }) => {
        const characters = [...title];
        const shown =
          characters.length > DIALOG_TITLE_LENGTH ? `${characters.slice(0, DIALOG_TITLE_LENGTH).join("")}…` : title;
        return dialog.ask({
          message: `スレッド「${shown}」を削除しますか？`,
          detail: `${running ? "実行中の処理は中断されます。" : ""}履歴と添付ファイルが削除され、元に戻せません。`,
        });
      };
    }),
  );
}

/** What going back does to the thread and to its folder, of which `changedFiles` would change (`RewindOutlook`). */
const rewindDetail = (changedFiles: number | null): string => {
  const folder =
    changedFiles === null
      ? "フォルダのファイルは、このときの状態が記録されていないため、いまのまま残ります。"
      : changedFiles === 0
        ? "フォルダのファイルは、このメッセージを送ったときから変わっていません。"
        : `フォルダの ${changedFiles} 個のファイルが、このメッセージを送ったときの状態に戻ります。その後の変更は、自分で加えたものも含めて失われます。コミットとブランチはそのままです。`;
  return `このメッセージと、それより後のやりとりがスレッドから削除されます。メッセージの文面は入力欄に戻ります。${folder}元に戻せません。`;
};

/** Asks whether to take a thread back to before a turn, and says what that does to its folder, as the server tells. */
export class ConfirmRewindThread extends Command.Service<ConfirmRewindThread>()("hiramake/web/ConfirmRewindThread", {
  args: {
    threadId: Schema.String,
    turnId: Schema.String,
  },
  success: Schema.Boolean,
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      const dialog = yield* ConfirmDialog;
      return ({ threadId, turnId }) =>
        client.getRewindOutlook({ params: { threadId }, query: { turnId } }).pipe(
          orCommandError,
          Effect.flatMap(({ changedFiles }) =>
            dialog.ask({ message: "このメッセージの前まで巻き戻しますか？", detail: rewindDetail(changedFiles) }),
          ),
        );
    }),
  );
}

/** Takes the thread back to before the turn: its messages from there on are gone, and its folder is as it was then. */
export class RewindThread extends Command.Service<RewindThread>()("hiramake/web/RewindThread", {
  args: {
    threadId: Schema.String,
    turnId: Schema.String,
  },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId, turnId }) =>
        client.rewindThread({ params: { threadId }, payload: { turnId } }).pipe(orCommandError);
    }),
  );
}

/** Tells the server that the user has seen how the thread's last turn ended. */
export class MarkThreadRead extends Command.Service<MarkThreadRead>()("hiramake/web/MarkThreadRead", {
  args: {
    threadId: Schema.String,
  },
  mode: "concurrent",
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId }) => client.markThreadRead({ params: { threadId } }).pipe(orCommandError);
    }),
  );
}

export class DeleteThread extends Command.Service<DeleteThread>()("hiramake/web/DeleteThread", {
  args: {
    threadId: Schema.String,
  },
  mode: "concurrent",
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId }) => client.deleteThread({ params: { threadId } }).pipe(orCommandError);
    }),
  );
}

export class SendTurn extends Command.Service<SendTurn>()("hiramake/web/SendTurn", {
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
          .pipe(orCommandError);
    }),
  );
}

/** Sends a message while a turn runs. */
export class SendFollowUp extends Command.Service<SendFollowUp>()("hiramake/web/SendFollowUp", {
  args: {
    threadId: Schema.String,
    message: MessageInput,
    followUp: FollowUp,
  },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId, message, followUp }) =>
        (followUp === "steer" ? client.steerTurn : client.queueMessage)({
          params: { threadId },
          payload: message,
        }).pipe(orCommandError);
    }),
  );
}

/** Sends a queued message before its turn comes. */
export class SendQueuedMessage extends Command.Service<SendQueuedMessage>()("hiramake/web/SendQueuedMessage", {
  args: {
    threadId: Schema.String,
    messageId: Schema.String,
  },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId, messageId }) =>
        client.sendQueuedMessage({ params: { threadId, messageId } }).pipe(orCommandError);
    }),
  );
}

export class RemoveQueuedMessage extends Command.Service<RemoveQueuedMessage>()("hiramake/web/RemoveQueuedMessage", {
  args: {
    threadId: Schema.String,
    messageId: Schema.String,
  },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId, messageId }) =>
        client.removeQueuedMessage({ params: { threadId, messageId } }).pipe(orCommandError);
    }),
  );
}

export class InterruptThread extends Command.Service<InterruptThread>()("hiramake/web/InterruptThread", {
  args: {
    threadId: Schema.String,
  },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId }) => client.interrupt({ params: { threadId } }).pipe(orCommandError);
    }),
  );
}

export class RespondToApproval extends Command.Service<RespondToApproval>()("hiramake/web/RespondToApproval", {
  args: {
    threadId: Schema.String,
    requestId: Schema.String,
    decision: Decision,
    message: Schema.NullOr(Schema.String),
    optionId: Schema.optional(Schema.String),
    answers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  },
  mode: "concurrent",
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
          .pipe(orCommandError);
    }),
  );
}

export class SetModel extends Command.Service<SetModel>()("hiramake/web/SetModel", {
  args: {
    threadId: Schema.String,
    model: Schema.String,
  },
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
          .pipe(orCommandError);
    }),
  );
}

export class SetEffort extends Command.Service<SetEffort>()("hiramake/web/SetEffort", {
  args: {
    threadId: Schema.String,
    effort: EffortLevel,
  },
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
          .pipe(orCommandError);
    }),
  );
}

export class OpenInEditor extends Command.Service<OpenInEditor>()("hiramake/web/OpenInEditor", {
  args: { path: Schema.String },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) => client.openInEditor({ payload: { path } }).pipe(orCommandError);
    }),
  );
}

export class OpenInTerminal extends Command.Service<OpenInTerminal>()("hiramake/web/OpenInTerminal", {
  args: { path: Schema.String },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) => client.openInTerminal({ payload: { path } }).pipe(orCommandError);
    }),
  );
}

export class CopyText extends Command.Service<CopyText>()("hiramake/web/CopyText", {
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
export class ShowToast extends Command.Service<ShowToast>()("hiramake/web/ShowToast", {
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
