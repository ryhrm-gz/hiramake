import { basename } from "node:path";
import {
  hasInitialBranch,
  orderedRepositories,
  projectOf,
  repositoryName,
  type ResourceProcess,
  type Resources,
  type WorkspaceState,
} from "@hiramake/protocol";
import { serverMessages } from "./ServerLanguage";

/** What the owners of the processes are called, as the sidebar and the tabs have it. */
export const resourceNames = (
  workspace: WorkspaceState,
  processes: ReadonlyArray<ResourceProcess>,
): Omit<Resources, "processes"> => {
  const repositories = orderedRepositories(workspace);
  const listed = new Map(repositories.map((repository) => [repository.repositoryId, repository]));
  const owners = new Set(processes.flatMap(({ owner }) => (owner._tag === "Thread" ? [owner.threadId] : [])));
  return {
    worktrees: repositories.flatMap((repository) => [
      {
        path: repository.cwd,
        label: repository.branch ?? basename(repository.cwd),
        repository: repositoryName(repository),
      },
      ...[...workspace.worktrees.values()]
        .filter(({ repositoryId, removed }) => repositoryId === repository.repositoryId && !removed)
        .sort((a, b) => b.createdSeq - a.createdSeq)
        .map((worktree) => ({
          path: worktree.path,
          label:
            worktree.title ?? (hasInitialBranch(worktree) ? serverMessages()("common.newWorktree") : worktree.branch),
          repository: repositoryName(repository),
        })),
    ]),
    threads: [...workspace.threads.values()]
      .filter(({ threadId }) => owners.has(threadId))
      .sort((a, b) => b.createdSeq - a.createdSeq)
      .map((thread) => {
        const { threadId, title, provider, repositoryId, worktreeId, cwd, status, stopped } = thread;
        const worktree = worktreeId === null ? undefined : workspace.worktrees.get(worktreeId);
        // The lead of a project works in the project's own folder.
        const isListed = repositoryId === null ? projectOf(workspace, thread) !== undefined : listed.has(repositoryId);
        const path =
          repositoryId !== null && worktreeId === null ? listed.get(repositoryId)?.cwd : (worktree?.path ?? cwd);
        return {
          threadId,
          title: (title ?? serverMessages()("common.newThread")).toWellFormed(),
          provider,
          path: path === undefined || worktree?.removed === true || !isListed ? null : path,
          status: stopped ? "stopped" : status,
        };
      }),
  };
};
