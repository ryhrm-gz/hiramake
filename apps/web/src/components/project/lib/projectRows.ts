import { Schema } from "effect";
import { type Language } from "@hiramake/i18n";
import {
  GitAction,
  type ProjectState,
  type ProjectThread,
  ProjectThreadStatus,
  projectThreadStatus,
  type ThreadState,
  type WorkspaceState,
} from "@hiramake/protocol";
import { t } from "../../../services/AppLanguage";
import { pendingApprovalCount, worktreeOf } from "../../../state/WorkspaceState";
import { runningOperationLabel } from "../../git/lib/gitOperations";
import { repositoryNameOf } from "./threadProject";

/** What else there is to say of a thread: why it needs the user, what it does with git, or how it came to be over. */
const RowNote = Schema.Union([
  Schema.Literals(["notStarted", "approval", "failed", "stopped", "stuck", "decision", "reported", "merged"]),
  GitAction,
]);
type RowNote = typeof RowNote.Type;

/** A thread of a project, as the list of them shows it. */
export const ProjectRow = Schema.Struct({
  itemId: Schema.String,
  title: Schema.String,
  /** The name of the repository. */
  repository: Schema.String,
  status: ProjectThreadStatus,
  /** Null until it is started, and once it is deleted. */
  threadId: Schema.NullOr(Schema.String),
  /** The worktree whose changes wait for the user to look at them. */
  reviewPath: Schema.NullOr(Schema.String),
  note: Schema.NullOr(RowNote),
});
export type ProjectRow = typeof ProjectRow.Type;

const needsYouNote = (item: ProjectThread, approvals: number): RowNote | null => {
  if (item.threadId === null) return "notStarted";
  if (approvals > 0) return "approval";
  const outcome = item.report?.outcome;
  return outcome === undefined || outcome === "done" || outcome === "review" ? null : outcome;
};

const noteOf = (
  workspace: WorkspaceState,
  item: ProjectThread,
  thread: ThreadState | undefined,
  status: ProjectThreadStatus,
): RowNote | null => {
  switch (status) {
    case "needsYou":
      return needsYouNote(item, thread === undefined ? 0 : pendingApprovalCount(workspace, thread));
    case "working":
      return thread?.gitAction ?? null;
    case "review":
      return item.report?.outcome === "done" ? "reported" : null;
    case "completed":
      return item.completed === "user" ? null : item.completed;
    case "waiting":
    case "proposed":
      return null;
  }
};

export const rowNoteLabel = (note: RowNote, language?: Language): string => {
  const tr = t(language);
  switch (note) {
    case "notStarted":
      return tr("project.noteNotStarted");
    case "approval":
      return tr("approval.waitingLabel");
    case "failed":
      return tr("project.noteFailed");
    case "stopped":
      return tr("project.noteStopped");
    case "stuck":
      return tr("project.noteStuck");
    case "decision":
      return tr("project.noteDecision");
    case "reported":
      return tr("project.noteReported");
    case "merged":
      return tr("project.noteMerged");
    default:
      return runningOperationLabel(note, language);
  }
};

/** The project's threads but for those that the user declined, the newest first. */
export const projectRowsOf = (workspace: WorkspaceState, project: ProjectState): ReadonlyArray<ProjectRow> =>
  project.threads
    .flatMap((item): ReadonlyArray<ProjectRow> => {
      const status = projectThreadStatus(workspace, project, item);
      if (status === null) return [];
      const thread = item.threadId === null ? undefined : workspace.threads.get(item.threadId);
      const worktree = thread === undefined ? undefined : worktreeOf(workspace, thread);
      return [
        {
          itemId: item.itemId,
          title: item.title,
          repository: repositoryNameOf(workspace, item.repositoryId),
          status,
          threadId: thread?.threadId ?? null,
          reviewPath: status === "review" && item.report?.outcome === "review" ? (worktree?.path ?? null) : null,
          note: noteOf(workspace, item, thread, status),
        },
      ];
    })
    .toReversed();
