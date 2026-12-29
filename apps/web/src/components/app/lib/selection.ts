import { AsyncResult } from "effect/reactivity";
import { orderedRepositories, projectOf, type WorkspaceState } from "@hiramake/protocol";
import {
  findPlace,
  findWorktree,
  orderedVisibleThreads,
  type Place,
  placeOf,
  projectPlace,
  threadsForWorktree,
  worktreesForRepository,
} from "../../../state/WorkspaceState";

export type WorkspaceResult = AsyncResult.AsyncResult<WorkspaceState, never>;

/** Connected once the workspace has loaded and no reconnect is in flight. */
export const isConnected = (result: WorkspaceResult): boolean => AsyncResult.isSuccess(result) && !result.waiting;

interface SelectionModel {
  readonly selectedPath: string | null;
  readonly pendingSeq: number | null;
}

/**
 * The selected worktree or project, or — before the user picks one — that of the most recent
 * thread (of a project's, always the project), then the first repository. While one that was just created hasn't arrived over the
 * event stream yet, it is "loading" rather than a fallback.
 */
export const resolvePlace = (model: SelectionModel, workspace: WorkspaceState): Place | "loading" | null => {
  if (model.selectedPath !== null) {
    const selected = findPlace(workspace, model.selectedPath);
    if (selected !== undefined) return selected;
    if (model.pendingSeq !== null && workspace.lastSeq < model.pendingSeq) return "loading";
  }
  const recent = orderedVisibleThreads(workspace)[0];
  if (recent !== undefined) {
    const project = projectOf(workspace, recent);
    const place = project === undefined ? placeOf(workspace, recent) : projectPlace(project);
    if (place !== undefined) return place;
  }
  const first = orderedRepositories(workspace)[0];
  return first === undefined ? null : (worktreesForRepository(workspace, first)[0] ?? null);
};

/** Whether the worktree at `path` can go when its last tab closes: no message was ever sent in it. */
export const isUnusedWorktree = (result: WorkspaceResult, path: string): boolean => {
  if (!AsyncResult.isSuccess(result) || result.waiting) return false;
  const entry = findWorktree(result.value, path);
  return entry !== undefined && entry.worktreeId !== null && threadsForWorktree(result.value, entry).length === 0;
};

/** The folder of the worktree or project that is shown. */
export const currentPath = (model: SelectionModel, workspaceResult: WorkspaceResult): string | null => {
  if (!AsyncResult.isSuccess(workspaceResult)) return model.selectedPath;
  const place = resolvePlace(model, workspaceResult.value);
  return place === "loading" || place === null ? model.selectedPath : place.path;
};
