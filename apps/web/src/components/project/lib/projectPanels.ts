import type { Component } from "effect/ui";
import type { ProjectState, ProviderCatalogEntry, WorkspaceState } from "@hiramake/protocol";
import type { ProjectMemosNoDeps } from "../ProjectMemos";
import type { ProjectSettingsNoDeps } from "../ProjectSettings";
import type { ProjectThreadsNoDeps } from "../ProjectThreads";
import { projectRowsOf } from "./projectRows";
import { pickableRepositories } from "./repositories";

interface PanelState {
  readonly connected: boolean;
  /** Its tab is shown. */
  readonly active: boolean;
}

export const projectThreadsProps = (
  workspace: WorkspaceState,
  project: ProjectState,
  { connected, active }: PanelState,
): Component.Props<typeof ProjectThreadsNoDeps> => ({
  projectId: project.projectId,
  paused: project.paused,
  connected,
  active,
  rows: projectRowsOf(workspace, project),
});

/** The threads that were started and are still there, as the project calls them. */
const namedThreads = (workspace: WorkspaceState, project: ProjectState) =>
  project.threads.flatMap(({ threadId, title }) =>
    threadId !== null && workspace.threads.has(threadId) ? [{ threadId, title }] : [],
  );

export const projectMemosProps = (
  workspace: WorkspaceState,
  project: ProjectState,
  { connected, active }: PanelState,
): Component.Props<typeof ProjectMemosNoDeps> => ({
  projectId: project.projectId,
  connected,
  active,
  memos: project.memos,
  leadId: project.leadId,
  authors: Object.fromEntries(
    namedThreads(workspace, project).map(({ threadId, title }) => [threadId, title]),
  ),
});

export const projectSettingsProps = (
  workspace: WorkspaceState,
  project: ProjectState,
  {
    connected,
    active,
    deleting,
    homeDir,
    providerCatalog,
  }: PanelState & {
    readonly deleting: boolean;
    readonly homeDir: string | null;
    readonly providerCatalog: ReadonlyArray<ProviderCatalogEntry> | undefined;
  },
): Component.Props<typeof ProjectSettingsNoDeps> => {
  const lead = workspace.threads.get(project.leadId);
  const threads = namedThreads(workspace, project);
  const lastActiveAt = [project.leadId, ...threads.map(({ threadId }) => threadId)]
    .map((threadId) => workspace.threads.get(threadId)?.lastActiveAt ?? "")
    .reduce((latest, at) => (at > latest ? at : latest), "");
  return {
    projectId: project.projectId,
    connected,
    active,
    goal: project.goal,
    instructions: project.instructions,
    repositoryIds: project.repositoryIds,
    settings: project.settings,
    repositories: pickableRepositories(workspace, homeDir),
    lead: {
      threadId: project.leadId,
      choice: {
        provider: lead?.provider ?? project.settings.threadModel.provider,
        model: lead?.model ?? null,
        effort: lead?.effort ?? null,
      },
      running: lead?.status === "running",
    },
    agentsSettings: workspace.settings.agents,
    providerCatalog,
    threads,
    lastActiveAt,
    deleting,
  };
};
