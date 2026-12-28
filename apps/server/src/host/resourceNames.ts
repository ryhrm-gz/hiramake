import { basename } from "node:path";
import {
  hasInitialBranch,
  orderedProjects,
  projectName,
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
  const projects = orderedProjects(workspace);
  const listed = new Map(projects.map((project) => [project.projectId, project]));
  const owners = new Set(processes.flatMap(({ owner }) => (owner._tag === "Thread" ? [owner.threadId] : [])));
  return {
    worktrees: projects.flatMap((project) => [
      { path: project.cwd, label: project.branch ?? basename(project.cwd), project: projectName(project) },
      ...[...workspace.worktrees.values()]
        .filter(({ projectId, removed }) => projectId === project.projectId && !removed)
        .sort((a, b) => b.createdSeq - a.createdSeq)
        .map((worktree) => ({
          path: worktree.path,
          label: worktree.title ?? (hasInitialBranch(worktree) ? serverMessages()("common.newWorktree") : worktree.branch),
          project: projectName(project),
        })),
    ]),
    threads: [...workspace.threads.values()]
      .filter(({ threadId }) => owners.has(threadId))
      .sort((a, b) => b.createdSeq - a.createdSeq)
      .map(({ threadId, title, provider, projectId, worktreeId, status, stopped }) => {
        const worktree = worktreeId === null ? undefined : workspace.worktrees.get(worktreeId);
        const path = worktreeId === null ? listed.get(projectId)?.cwd : worktree?.path;
        return {
          threadId,
          title: (title ?? serverMessages()("common.newThread")).toWellFormed(),
          provider,
          path: path === undefined || worktree?.removed === true || !listed.has(projectId) ? null : path,
          status: stopped ? "stopped" : status,
        };
      }),
  };
};
