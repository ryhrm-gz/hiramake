import { Cause, Context, Effect, Option, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Toaster } from "effect/ui/kit";
import {
  Decision,
  EffortLevel,
  ElicitationContent,
  GitAction,
  MessageInput,
  RepositoryIcon,
  ProviderKind,
  type WorktreeRemoval,
  type WorktreeTeardownFailed,
  WorktreeUse,
} from "@hiramake/protocol";
import { type Language } from "@hiramake/i18n";
import { FollowUp } from "@hiramake/protocol/window";
import { currentLanguage, t } from "./AppLanguage";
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

export const formatApiError = (err: ApiError, language: Language = currentLanguage()): string => {
  const tr = t(language);
  switch (err._tag) {
    case "ThreadNotFound":
      return tr("apiError.threadNotFound", { threadId: err.threadId });
    case "TurnInProgress":
      return tr("apiError.turnInProgress");
    case "FilesChangedSince":
      return tr("apiError.filesChangedSince", { files: err.files.join(", ") });
    case "QueuedMessageNotFound":
      return tr("apiError.queuedMessageNotFound");
    case "ApprovalNotFound":
      return tr("apiError.approvalNotFound");
    case "AttachmentNotFound":
      return tr("apiError.attachmentNotFound");
    case "ToolOutputNotFound":
      return tr("apiError.toolOutputNotFound");
    case "RepositoryNotFound":
      return tr("apiError.repositoryNotFound", { cwd: err.cwd });
    case "InvalidRepositoryPath":
      return tr("repository.errorInvalidPath", { cwd: err.cwd });
    case "NotAGitRepository":
      return tr("apiError.notAGitRepository", { cwd: err.cwd });
    case "RepositoryNeedsGit":
      return tr("repository.errorNeedsGit", { cwd: err.cwd });
    case "RepositoryFolderExists":
      return tr("repository.errorFolderExists", { cwd: err.cwd });
    case "RepositorySetupFailed":
      return tr("repository.errorSetupFailed", { message: err.message });
    case "WorktreeCreationFailed":
      return tr("apiError.worktreeCreationFailed", { message: err.message });
    case "WorktreeNotFound":
      return tr("apiError.worktreeNotFound", { path: err.path });
    case "WorktreeRemovalFailed":
      return tr("apiError.worktreeRemovalFailed", { message: err.message });
    case "ThreadArchived":
      return tr("apiError.threadArchived");
    case "TurnNotFound":
      return tr("apiError.turnNotFound");
    case "BaseBranchNotFound":
      return tr("apiError.baseBranchNotFound");
    case "InvalidGitFilePath":
      return tr("apiError.invalidGitFilePath", { file: err.file });
    case "FileNotFound":
      return tr("apiError.fileNotFound", { file: err.file });
    case "FileReadFailed":
      return tr("apiError.fileReadFailed", { message: err.message });
    case "NothingToPush":
      return tr("apiError.nothingToPush");
    case "PushRejected":
      return tr("apiError.pushRejected");
    case "NothingToMerge":
      return tr("apiError.nothingToMerge");
    case "MergeConflicts":
      return tr("apiError.mergeConflicts", { baseBranch: err.baseBranch });
    case "GitActionUnavailable":
      return tr("apiError.gitActionUnavailable");
    case "PullRequestNotFound":
      return tr("apiError.pullRequestNotFound", { number: err.number });
    case "GitHubFailed":
      return tr("apiError.gitHubFailed", { message: err.message });
    case "ProjectNotFound":
      return tr("apiError.projectNotFound");
    case "ProjectMemoNotFound":
      return tr("apiError.memoNotFound");
    case "ProjectMemoChanged":
      return tr("project.memoOutdated");
    case "TerminalCreationFailed":
      return tr("apiError.terminalCreationFailed", { message: err.message });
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

export const AddRepositoryResult = UiSchema.TaggedEnum({
  Added: { cwd: Schema.String, seq: Schema.Int },
  /** `outerRepository` is the root of the repository the folder is somewhere inside of, if it is. */
  NeedsGit: { cwd: Schema.String, outerRepository: Schema.NullOr(Schema.String) },
});

/** Adds a folder that is there. One without a repository gets it with `initGit`, and is otherwise not added. */
export class AddRepository extends Command.Service<AddRepository>()("hiramake/web/AddRepository", {
  args: {
    cwd: Schema.String,
    initGit: Schema.Boolean,
  },
  success: AddRepositoryResult,
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ cwd, initGit }) =>
        client.addRepository({ payload: { cwd, initGit } }).pipe(
          Effect.map((added) => AddRepositoryResult.Added(added)),
          Effect.catchTag("RepositoryNeedsGit", ({ cwd, outerRepository }) =>
            Effect.succeed(AddRepositoryResult.NeedsGit({ cwd, outerRepository })),
          ),
          orCommandError,
        );
    }),
  );
}

/** Makes the folder with a repository in it, and adds it. */
export class CreateRepository extends Command.Service<CreateRepository>()("hiramake/web/CreateRepository", {
  args: {
    cwd: Schema.String,
  },
  success: Schema.Struct({ cwd: Schema.String, seq: Schema.Int }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ cwd }) => client.createRepository({ payload: { cwd } }).pipe(orCommandError);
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
        const tr = t();
        const outerNote = outerRepository === null ? "" : tr("repository.confirmInitGitOuterNote", { outerRepository });
        return dialog.ask({
          message: tr("repository.confirmInitGitTitle", { name }),
          detail: tr("repository.confirmInitGitDetail", { outerNote }),
        });
      };
    }),
  );
}

export class ConfirmRemoveRepository extends Command.Service<ConfirmRemoveRepository>()(
  "hiramake/web/ConfirmRemoveRepository",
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
      return ({ name }) => {
        const tr = t();
        return dialog.ask({
          message: tr("confirm.removeRepositoryTitle", { name }),
          detail: tr("confirm.removeRepositoryDetail"),
        });
      };
    }),
  );
}

export class RemoveRepository extends Command.Service<RemoveRepository>()("hiramake/web/RemoveRepository", {
  args: {
    cwd: Schema.String,
  },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ cwd }) => client.removeRepository({ query: { cwd } }).pipe(orCommandError);
    }),
  );
}

export class RenameRepository extends Command.Service<RenameRepository>()("hiramake/web/RenameRepository", {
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
      return (payload) => client.renameRepository({ payload }).pipe(orCommandError);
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

export class ChangeRepositoryIcon extends Command.Service<ChangeRepositoryIcon>()("hiramake/web/ChangeRepositoryIcon", {
  args: {
    cwd: Schema.String,
    icon: RepositoryIcon,
  },
  mode: "concurrent",
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return (payload) => client.changeRepositoryIcon({ payload }).pipe(orCommandError);
    }),
  );
}

export class CreateWorktree extends Command.Service<CreateWorktree>()("hiramake/web/CreateWorktree", {
  args: {
    repositoryCwd: Schema.String,
  },
  mode: "concurrent",
  success: Schema.Struct({ path: Schema.String, branch: Schema.String, seq: Schema.Int }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ repositoryCwd }) => client.createWorktree({ payload: { repositoryCwd } }).pipe(orCommandError);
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
        const tr = t();
        const sep = currentLanguage() === "ja" ? "" : " ";
        const threadNote =
          threadCount === 0
            ? ""
            : deleteThreads
              ? tr("confirm.removeWorktreeThreadsDeleted", { count: threadCount })
              : tr("confirm.removeWorktreeThreadsKept", { count: threadCount });
        const folderNote = merged ? tr("confirm.removeWorktreeMerged") : tr("confirm.removeWorktreeUnmerged");
        const branchNote = deleteBranch
          ? merged
            ? tr("confirm.removeWorktreeBranchDeletedMerged", { branch })
            : tr("confirm.removeWorktreeBranchDeletedUnmerged", { branch })
          : tr("confirm.removeWorktreeBranchKept", { branch });
        return dialog.ask({
          message: tr("confirm.removeWorktreeTitle", { branch }),
          detail: [folderNote, branchNote, threadNote].filter((s) => s !== "").join(sep),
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
        const tr = t();
        const end = output.trim().split("\n").slice(-DIALOG_OUTPUT_LINES).join("\n").slice(-DIALOG_OUTPUT_LENGTH);
        const body = `${message}${end === "" ? "" : `\n\n${end}`}`;
        return dialog.ask({
          message: tr("confirm.skipTeardownTitle", { branch }),
          detail: tr("confirm.skipTeardownDetail", { body }),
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
        const tr = t();
        const characters = [...title];
        const shown =
          characters.length > DIALOG_TITLE_LENGTH ? `${characters.slice(0, DIALOG_TITLE_LENGTH).join("")}…` : title;
        return dialog.ask({
          message: tr("confirm.deleteThreadTitle", { title: shown }),
          detail: running ? tr("confirm.deleteThreadRunningDetail") : tr("confirm.deleteThreadDetail"),
        });
      };
    }),
  );
}

/** Asks whether to throw away all that is not committed, in so many files. */
export class ConfirmDiscardChanges extends Command.Service<ConfirmDiscardChanges>()(
  "hiramake/web/ConfirmDiscardChanges",
  {
    args: {
      files: Schema.Int,
    },
    success: Schema.Boolean,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const dialog = yield* ConfirmDialog;
      return ({ files }) =>
        dialog.ask({
          message: t()("confirm.discardChangesTitle"),
          detail: t()("confirm.discardChangesDetail", { count: files }),
        });
    }),
  );
}

/** What going back does to the thread and to its folder, of which `changedFiles` would change (`RewindOutlook`). */
const rewindDetail = (changedFiles: number | null, language: Language = currentLanguage()): string => {
  const tr = t(language);
  const folder =
    changedFiles === null
      ? tr("confirm.rewindNoCheckpoint")
      : changedFiles === 0
        ? tr("confirm.rewindNoChanges")
        : tr("confirm.rewindChangedFiles", { count: changedFiles });
  return tr("confirm.rewindDetail", { folder });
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
            dialog.ask({ message: t()("confirm.rewindTitle"), detail: rewindDetail(changedFiles) }),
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

/** Has the thread no longer stop before the user's plan is used up. */
export class ClearUsageStop extends Command.Service<ClearUsageStop>()("hiramake/web/ClearUsageStop", {
  args: { threadId: Schema.String },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId }) => client.clearUsageStop({ params: { threadId } }).pipe(orCommandError);
    }),
  );
}

/** Whether a thread that was stopped goes on by itself once the window that stopped it starts over. */
export class SetUsageResume extends Command.Service<SetUsageResume>()("hiramake/web/SetUsageResume", {
  args: { threadId: Schema.String, resume: Schema.Boolean },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId, resume }) =>
        client.setUsageResume({ params: { threadId }, payload: { resume } }).pipe(orCommandError);
    }),
  );
}

/** Has a thread that was stopped go on now, and no longer stop. */
export class ContinueStoppedThread extends Command.Service<ContinueStoppedThread>()(
  "hiramake/web/ContinueStoppedThread",
  { args: { threadId: Schema.String }, error: CommandError },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId }) => client.continueStoppedThread({ params: { threadId } }).pipe(orCommandError);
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
    content: Schema.optional(ElicitationContent),
  },
  mode: "concurrent",
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ threadId, requestId, decision, message, optionId, answers, content }) =>
        client
          .respondToApproval({
            params: { threadId, requestId },
            payload: {
              decision,
              ...(message !== null && message !== "" ? { message } : {}),
              ...(optionId !== undefined ? { optionId } : {}),
              ...(answers !== undefined ? { answers } : {}),
              ...(content !== undefined ? { content } : {}),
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
      catch: () => new CommandError({ message: t()("apiError.copyFailed") }),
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
