import { type Language } from "@hiramake/i18n";
import { currentLanguage, t } from "../services/AppLanguage";
import {
  type AgentSettings,
  clampEffort,
  type EffortLevel,
  EffortLevels,
  type GitAction,
  hasInitialBranch,
  isAtWork,
  isEffortLevel,
  normalizeCwd,
  placeAt,
  projectAt,
  projectOf,
  type ProjectState,
  projectWorktrees,
  type ProviderCatalogEntry,
  type ProviderKind,
  type ProviderModel,
  repositoryName,
  type RepositoryState,
  type ThreadState,
  type WorkspaceState,
  type WorktreeSetupState,
  type WorktreeState,
} from "@hiramake/protocol";

/**
 * One row under a repository in the sidebar: the repository folder itself (`worktreeId` is null)
 * or a worktree created for it.
 */
export interface WorktreeEntry {
  readonly repositoryId: string;
  readonly worktreeId: string | null;
  readonly path: string;
  readonly repositoryCwd: string;
  readonly branch: string | null;
  /** Only that of a worktree, and null until it has one. */
  readonly title: string | null;
  readonly setup: WorktreeSetupState | null;
}

/** A project where its lead works, with the project's threads, memos and settings beside it. */
export interface ProjectPlace {
  readonly project: ProjectState;
  /** The folder of its lead. */
  readonly path: string;
}

/** What the sidebar picks, and the panes show. */
export type Place = WorktreeEntry | ProjectPlace;

export const isProjectPlace = (place: Place): place is ProjectPlace => "project" in place;

export const basenameOf = (path: string): string => normalizeCwd(path).split("/").at(-1) || "/";

/** `path` as it is shown, with the user's home folder as `~`. */
export const tildePath = (path: string, homeDir: string | null): string => {
  const home = homeDir === null ? "" : normalizeCwd(homeDir);
  if (home === "" || !path.startsWith(home)) return path;
  const rest = path.slice(home.length);
  return rest === "" || rest.startsWith("/") ? `~${rest}` : path;
};

export const orderedThreads = (workspace: WorkspaceState): ReadonlyArray<ThreadState> =>
  Array.from(workspace.threads.values()).sort((a, b) => b.createdSeq - a.createdSeq);

const rootEntry = ({ repositoryId, cwd, branch }: RepositoryState): WorktreeEntry => ({
  repositoryId,
  worktreeId: null,
  path: cwd,
  repositoryCwd: cwd,
  branch,
  title: null,
  setup: null,
});

const worktreeEntry = (
  repository: RepositoryState,
  { worktreeId, path, branch, title, setup }: WorktreeState,
): WorktreeEntry => ({
  repositoryId: repository.repositoryId,
  worktreeId,
  path,
  repositoryCwd: repository.cwd,
  branch,
  title,
  setup,
});

/** The repository folder first, then its worktrees that still exist, newest first. */
export const worktreesForRepository = (
  workspace: WorkspaceState,
  repository: RepositoryState,
): ReadonlyArray<WorktreeEntry> => {
  const created = Array.from(workspace.worktrees.values())
    .filter((wt) => wt.repositoryId === repository.repositoryId && !wt.removed)
    .sort((a, b) => b.createdSeq - a.createdSeq)
    .map((wt) => worktreeEntry(repository, wt));
  return [rootEntry(repository), ...created];
};

/** The entry at `path`, if it is a repository folder or a worktree of a repository that is still added. */
export const findWorktree = (workspace: WorkspaceState, path: string): WorktreeEntry | undefined => {
  const place = placeAt(workspace, path);
  if (place === undefined) return undefined;
  return place.worktree === null ? rootEntry(place.repository) : worktreeEntry(place.repository, place.worktree);
};

export const projectPlace = (project: ProjectState): ProjectPlace => ({ project, path: project.folder });

/** The worktree or the project at `path`. */
export const findPlace = (workspace: WorkspaceState, path: string): Place | undefined => {
  const project = projectAt(workspace, path);
  return project === undefined ? findWorktree(workspace, path) : projectPlace(project);
};

/** The folder of the repository that a folder of the app is or was in. */
export const repositoryCwdOf = (workspace: WorkspaceState, path: string): string | null => {
  const key = normalizeCwd(path);
  const worktree = Array.from(workspace.worktrees.values()).findLast((wt) => wt.path === key);
  const repository =
    worktree === undefined
      ? Array.from(workspace.repositories.values()).find(({ cwd }) => cwd === key)
      : workspace.repositories.get(worktree.repositoryId);
  return repository?.cwd ?? null;
};

/** The folder of the project that the worktree at `path` works for, also after the worktree is removed. */
export const projectFolderOf = (workspace: WorkspaceState, path: string): string | null => {
  const key = normalizeCwd(path);
  const worktree = Array.from(workspace.worktrees.values()).findLast((wt) => wt.path === key);
  return worktree === undefined ? null : (projectWorktrees(workspace).get(worktree.worktreeId)?.folder ?? null);
};

/** Whether a worktree has no title yet, and its branch still the name it was created with. */
export const isUnnamedWorktree = ({ path, branch, title, worktreeId }: WorktreeEntry): boolean =>
  worktreeId !== null && title === null && branch !== null && hasInitialBranch({ path, branch });

/** The worktree's title, or its branch for one without, such as the repository folder. */
export const worktreeLabel = (entry: WorktreeEntry, language: Language = currentLanguage()): string =>
  isUnnamedWorktree(entry)
    ? t(language)("common.newWorktree")
    : (entry.title ?? entry.branch ?? basenameOf(entry.path));

/** Whether a model is making a title for the thread. */
export const isThreadBeingNamed = ({ naming }: WorkspaceState, { threadId }: ThreadState): boolean =>
  naming.threadIds.includes(threadId);

/** Whether a model is making a name for the branch of a worktree; null is the repository's own folder. */
export const isBranchBeingNamed = ({ naming }: WorkspaceState, worktreeId: string | null): boolean =>
  worktreeId !== null && naming.worktreeIds.includes(worktreeId);

/** Whether `worktreeLabel` is about to be another: the worktree has no title yet, and it or its branch gets one. */
export const isWorktreeBeingNamed = (workspace: WorkspaceState, entry: WorktreeEntry): boolean =>
  entry.worktreeId !== null &&
  entry.title === null &&
  (isBranchBeingNamed(workspace, entry.worktreeId) ||
    threadsForWorktree(workspace, entry).some((thread) => isThreadBeingNamed(workspace, thread)));

const isIn = (thread: ThreadState, { repositoryId, worktreeId }: WorktreeEntry): boolean =>
  thread.repositoryId === repositoryId && thread.worktreeId === worktreeId;

export const threadsForWorktree = (workspace: WorkspaceState, entry: WorktreeEntry): ReadonlyArray<ThreadState> =>
  orderedThreads(workspace).filter((thread) => isIn(thread, entry));

/** Whether an agent works in the worktree right now, so that its files are not to be changed under its hands. */
export const isTurnRunningIn = (workspace: WorkspaceState, path: string): boolean => {
  const entry = findWorktree(workspace, path);
  return entry !== undefined && threadsForWorktree(workspace, entry).some(({ activeTurnId }) => activeTurnId !== null);
};

/** The threads that work or have worked for the thread's agent, and are only shown in it, oldest first. */
export const delegatesOf = (workspace: WorkspaceState, { threadId }: ThreadState): ReadonlyArray<ThreadState> =>
  orderedThreads(workspace)
    .filter(({ delegatedBy }) => delegatedBy === threadId)
    .reverse();

/** How many approvals the thread shows, with those that its delegates wait for. */
export const pendingApprovalCount = (workspace: WorkspaceState, thread: ThreadState): number =>
  repositoryPendingApprovalCount([thread, ...delegatesOf(workspace, thread)]);

/** The entry a thread runs in, unless its repository or worktree was removed. The lead of a project runs in none. */
export const worktreeOf = (workspace: WorkspaceState, thread: ThreadState): WorktreeEntry | undefined => {
  const repository = thread.repositoryId === null ? undefined : workspace.repositories.get(thread.repositoryId);
  if (repository === undefined || repository.removed) return undefined;
  if (thread.worktreeId === null) return rootEntry(repository);
  const worktree = workspace.worktrees.get(thread.worktreeId);
  return worktree === undefined || worktree.removed ? undefined : worktreeEntry(repository, worktree);
};

/** Where a thread is shown: in its worktree, or for the lead of a project in that. */
export const placeOf = (workspace: WorkspaceState, thread: ThreadState): Place | undefined => {
  const project = thread.project?.role === "lead" ? projectOf(workspace, thread) : undefined;
  return project === undefined ? worktreeOf(workspace, thread) : projectPlace(project);
};

/** The removed worktree a thread was kept from, if its repository is still added. */
export const archivedWorktreeOf = (workspace: WorkspaceState, thread: ThreadState): WorktreeState | undefined => {
  const worktree = thread.worktreeId === null ? undefined : workspace.worktrees.get(thread.worktreeId);
  return worktree?.removed === true && workspace.repositories.get(worktree.repositoryId)?.removed === false
    ? worktree
    : undefined;
};

export const isThreadArchived = (workspace: WorkspaceState, thread: ThreadState): boolean =>
  archivedWorktreeOf(workspace, thread) !== undefined;

export const isThreadVisible = (workspace: WorkspaceState, thread: ThreadState): boolean =>
  thread.repositoryId === null
    ? projectOf(workspace, thread) !== undefined
    : workspace.repositories.get(thread.repositoryId)?.removed === false;

/** Those at work first, then the one that last was. */
const byActivity = (a: ThreadState, b: ThreadState): number =>
  Number(isAtWork(b)) - Number(isAtWork(a)) || b.lastActiveAt.localeCompare(a.lastActiveAt);

/**
 * The threads a worktree's history lists, by when they were last at work: its own, and for the repository folder
 * also those kept from the repository's removed worktrees. A delegate is only in the thread it works for.
 */
export const historyForWorktree = (workspace: WorkspaceState, entry: WorktreeEntry): ReadonlyArray<ThreadState> =>
  orderedThreads(workspace)
    .filter(
      (thread) =>
        thread.delegatedBy === null &&
        (isIn(thread, entry) ||
          (entry.worktreeId === null && archivedWorktreeOf(workspace, thread)?.repositoryId === entry.repositoryId)),
    )
    .sort(byActivity);

/** Threads in the repository folder and in every worktree of the repository that still exists. */
export const threadsForRepository = (
  workspace: WorkspaceState,
  { repositoryId }: RepositoryState,
): ReadonlyArray<ThreadState> =>
  orderedThreads(workspace).filter((thread) => worktreeOf(workspace, thread)?.repositoryId === repositoryId);

export const orderedVisibleThreads = (workspace: WorkspaceState): ReadonlyArray<ThreadState> =>
  orderedThreads(workspace).filter((thread) => isThreadVisible(workspace, thread));

/** The git action an agent is carrying out in the worktree at `path`. */
export const runningGitAction = (workspace: WorkspaceState, path: string): GitAction | null => {
  const entry = findWorktree(workspace, path);
  if (entry === undefined) return null;
  return threadsForWorktree(workspace, entry).find((thread) => thread.gitAction !== null)?.gitAction ?? null;
};

export const threadTitle = (thread: ThreadState, language: Language = currentLanguage()): string =>
  thread.title ?? t(language)("common.newThread");

export const repositoryDisambiguator = (
  repository: RepositoryState,
  allRepositories: ReadonlyArray<RepositoryState>,
): string | null => {
  const name = repositoryName(repository);
  const hasDuplicate = allRepositories.some((other) => other.cwd !== repository.cwd && repositoryName(other) === name);
  return hasDuplicate ? repository.cwd : null;
};

export const repositoryPendingApprovalCount = (threads: ReadonlyArray<ThreadState>): number =>
  threads.reduce((total, thread) => total + thread.pendingApprovals.length, 0);

/** How many of the threads have ended a turn that the user has not seen. `watched` is the one before them now. */
export const unreadThreadCount = (threads: ReadonlyArray<ThreadState>, watched: ReadonlyArray<string>): number =>
  threads.filter((thread) => isThreadUnread(thread, watched)).length;

/** How many of the unread threads have failed. */
export const failedThreadCount = (threads: ReadonlyArray<ThreadState>, watched: ReadonlyArray<string>): number =>
  threads.filter((thread) => thread.failed && isThreadUnread(thread, watched)).length;

/** How many of the threads are at work. */
export const runningThreadCount = (threads: ReadonlyArray<ThreadState>): number => threads.filter(isAtWork).length;

/** That threads were stopped before the user's plan is used up, and when the first goes on; null while none is. */
export const usageStopIn = (threads: ReadonlyArray<ThreadState>): { readonly resumesAt: string | null } | null => {
  // At the line an agent first leaves its work in order.
  const stops = threads.flatMap((thread) =>
    thread.usageStop === null || thread.usageStop.reached === null || isAtWork(thread)
      ? []
      : [{ resume: thread.usageStop.resume, resetsAt: thread.usageStop.reached.resetsAt }],
  );
  if (stops.length === 0) return null;
  const resumes = stops.flatMap(({ resume, resetsAt }) => (resume && resetsAt !== null ? [resetsAt] : []));
  return { resumesAt: resumes.toSorted()[0] ?? null };
};

/** The server hears only a moment later that the user saw a turn end, so a thread before them never counts. */
export const isThreadUnread = (thread: ThreadState, watched: ReadonlyArray<string>): boolean =>
  thread.unread && !watched.includes(thread.threadId);

export const providerLabel = (provider: ProviderKind): string => {
  switch (provider) {
    case "claude":
      return "Claude";
    case "antigravity":
      return "Antigravity";
    case "grok":
      return "Grok";
  }
};

export const effortLabel = (effort: EffortLevel): string => {
  switch (effort) {
    case "low":
      return "Low";
    case "medium":
      return "Medium";
    case "high":
      return "High";
    case "xhigh":
      return "Extra High";
    case "max":
      return "Max";
  }
};

export const catalogForProvider = (
  catalog: ReadonlyArray<ProviderCatalogEntry> | undefined,
  provider: ProviderKind,
): ProviderCatalogEntry | undefined => catalog?.find((entry) => entry.provider === provider);

export const visibleModelsForProvider = (
  catalog: ProviderCatalogEntry | null | undefined,
  agentSettings: AgentSettings,
): ReadonlyArray<ProviderModel> => {
  if (catalog !== undefined && catalog !== null && catalog.models.length > 0) {
    if (agentSettings.visibleModels === null) return catalog.models;
    const allowed = new Set(agentSettings.visibleModels);
    return catalog.models.filter((model) => allowed.has(model.id));
  }
  return (agentSettings.visibleModels ?? []).map((id) => ({ id, name: id }));
};

export const resolveNewThreadModel = (
  selected: string,
  visible: ReadonlyArray<ProviderModel>,
  catalog: ProviderCatalogEntry | null | undefined,
  agentDefaultModel?: string | null,
): string =>
  [selected, agentDefaultModel, catalog?.defaultModelId].find((id) => visible.some((model) => model.id === id)) ??
  visible[0]?.id ??
  "";

/** The model that goes by `modelId`, also as what an alias of it stands for. */
export const findModelMatch = (modelId: string, models: ReadonlyArray<ProviderModel>): ProviderModel | undefined => {
  const exact = models.find((model) => model.id === modelId);
  if (exact !== undefined) return exact;
  const nonDefaultResolved = models.find((model) => model.id !== "default" && model.resolvedModel === modelId);
  if (nonDefaultResolved !== undefined) return nonDefaultResolved;
  return models.find((model) => model.resolvedModel === modelId);
};

export const resolveThreadModelSelect = (
  threadModel: string | null,
  visible: ReadonlyArray<ProviderModel>,
  catalog: ProviderCatalogEntry | null | undefined,
  language: Language = currentLanguage(),
): { readonly value: string; readonly options: ReadonlyArray<ProviderModel> } => {
  if (threadModel === null) {
    return {
      value: "",
      options: [{ id: "", name: t(language)("common.default") }, ...visible],
    };
  }
  const match = findModelMatch(threadModel, visible);
  if (match !== undefined) {
    return { value: match.id, options: visible };
  }
  const knownName =
    catalog !== undefined && catalog !== null ? findModelMatch(threadModel, catalog.models)?.name : undefined;
  return {
    value: threadModel,
    options: [{ id: threadModel, name: knownName ?? threadModel }, ...visible],
  };
};

/** The name of the model that `model`, the agent's default, stands for now. */
export const resolvedModelName = (
  model: ProviderModel,
  catalog: ProviderCatalogEntry | null | undefined,
): string | null => {
  if (model.id !== "default" || model.resolvedModel === undefined) return null;
  return (
    catalog?.models.find(({ id, resolvedModel }) => id !== "default" && resolvedModel === model.resolvedModel)?.name ??
    null
  );
};

export const modelDisplayName = (
  modelId: string | null,
  catalog: ProviderCatalogEntry | null | undefined,
): string | null => {
  if (modelId === null) return null;
  if (catalog === undefined || catalog === null) return modelId;
  const match = findModelMatch(modelId, catalog.models);
  return match === undefined ? modelId : (resolvedModelName(match, catalog) ?? match.name);
};

export const supportedEffortsForModel = (
  modelId: string | null,
  catalog: ProviderCatalogEntry | null | undefined,
): ReadonlyArray<EffortLevel> => {
  if (catalog === undefined || catalog === null || catalog.models.length === 0) return [];
  const targetId = modelId !== null && modelId !== "" ? modelId : (catalog.defaultModelId ?? catalog.models[0]!.id);
  return findModelMatch(targetId, catalog.models)?.supportedEfforts ?? [];
};

export const resolveNewThreadEffort = (
  selected: string,
  modelId: string,
  catalog: ProviderCatalogEntry | null | undefined,
  agentDefaultEffort: EffortLevel | null,
): { readonly value: EffortLevel | ""; readonly options: ReadonlyArray<EffortLevel> } => {
  const supported = supportedEffortsForModel(modelId === "" ? null : modelId, catalog);
  const effort = isEffortLevel(selected) ? selected : (agentDefaultEffort ?? catalog?.defaultEffort ?? null);
  return { value: (effort === null ? null : clampEffort(effort, supported)) ?? "", options: supported };
};

export const resolveEffortSelect = (
  threadEffort: EffortLevel | null,
  supported: ReadonlyArray<EffortLevel>,
): { readonly value: string; readonly options: ReadonlyArray<EffortLevel> } => {
  if (threadEffort === null || supported.includes(threadEffort)) {
    return { value: threadEffort ?? "", options: supported };
  }
  return {
    value: threadEffort,
    options: EffortLevels.filter((level) => level === threadEffort || supported.includes(level)),
  };
};
