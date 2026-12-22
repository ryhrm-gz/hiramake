import { AsyncResult } from "effect/reactivity";
import type { WorkspaceState } from "@hiramake/protocol";
import {
  findWorktree,
  orderedProjects,
  orderedVisibleThreads,
  threadsForWorktree,
  type WorktreeEntry,
  worktreeOf,
  worktreesForProject,
} from "../../../state/WorkspaceState";

export type WorkspaceResult = AsyncResult.AsyncResult<WorkspaceState, never>;

/** Connected once the workspace has loaded and no reconnect is in flight. */
export const isConnected = (result: WorkspaceResult): boolean => AsyncResult.isSuccess(result) && !result.waiting;

/** What the main pane shows. */
export type ResolvedMain =
  | { readonly _tag: "Worktree"; readonly entry: WorktreeEntry }
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Empty" };

export interface SelectionModel {
  readonly selectedWorktree: string | null;
  readonly pendingSeq: number | null;
}

/**
 * The selected worktree, or — before the user picks one — the worktree of the most
 * recent thread, then the first project. While a just-created project or worktree
 * hasn't arrived over the event stream yet, it is Loading rather than a fallback.
 */
export const resolveWorktree = (model: SelectionModel, workspace: WorkspaceState): WorktreeEntry | "loading" | null => {
  if (model.selectedWorktree !== null) {
    const selected = findWorktree(workspace, model.selectedWorktree);
    if (selected !== undefined) return selected;
    if (model.pendingSeq !== null && workspace.lastSeq < model.pendingSeq) return "loading";
  }
  const recent = orderedVisibleThreads(workspace)[0];
  if (recent !== undefined) {
    const entry = worktreeOf(workspace, recent);
    if (entry !== undefined) return entry;
  }
  const first = orderedProjects(workspace)[0];
  return first === undefined ? null : (worktreesForProject(workspace, first)[0] ?? null);
};

/** Whether the worktree at `path` can go when its last tab closes: no message was ever sent in it. */
export const isUnusedWorktree = (result: WorkspaceResult, path: string): boolean => {
  if (!AsyncResult.isSuccess(result) || result.waiting) return false;
  const entry = findWorktree(result.value, path);
  return entry !== undefined && entry.worktreeId !== null && threadsForWorktree(result.value, entry).length === 0;
};

export const resolveMain = (model: SelectionModel, workspace: WorkspaceState): ResolvedMain => {
  const entry = resolveWorktree(model, workspace);
  if (entry === "loading") return { _tag: "Loading" };
  if (entry === null) return { _tag: "Empty" };
  return { _tag: "Worktree", entry };
};

export const currentWorktreePath = (model: SelectionModel, workspaceResult: WorkspaceResult): string | null => {
  if (!AsyncResult.isSuccess(workspaceResult)) return model.selectedWorktree;
  const entry = resolveWorktree(model, workspaceResult.value);
  return entry === "loading" || entry === null ? model.selectedWorktree : entry.path;
};
