import {
  type AgentSettings,
  type EffortLevel,
  EffortLevels,
  type GitAction,
  hasInitialBranch,
  normalizeCwd,
  placeAt,
  type PermissionMode,
  type ProjectState,
  type ProviderCatalogEntry,
  ProviderEffortLevels,
  type ProviderKind,
  type ProviderModel,
  ProviderPermissionModes,
  type ThreadState,
  type ThreadStatus,
  type WorkspaceState,
  type WorktreeSetupState,
  type WorktreeState,
} from "@hiramake/protocol";

/**
 * One row under a project in the sidebar: the project folder itself (`worktreeId` is null)
 * or a worktree created for it.
 */
export interface WorktreeEntry {
  readonly projectId: string;
  readonly worktreeId: string | null;
  readonly path: string;
  readonly projectCwd: string;
  readonly branch: string | null;
  readonly setup: WorktreeSetupState | null;
}

export const basenameOf = (cwd: string): string => {
  const trimmed = cwd.replace(/[\\/]+$/, "");
  if (trimmed === "") return cwd.startsWith("/") ? "/" : cwd;
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] ?? trimmed;
};

/** `path` as it is shown, with the user's home folder as `~`. */
export const tildePath = (path: string, homeDir: string | null): string => {
  const home = homeDir === null ? "" : normalizeCwd(homeDir);
  if (home === "" || !path.startsWith(home)) return path;
  const rest = path.slice(home.length);
  return rest === "" || /^[\\/]/.test(rest) ? `~${rest}` : path;
};

export const orderedThreads = (workspace: WorkspaceState): ReadonlyArray<ThreadState> =>
  Array.from(workspace.threads.values()).sort((a, b) => b.createdSeq - a.createdSeq);

const rootEntry = ({ projectId, cwd, branch }: ProjectState): WorktreeEntry => ({
  projectId,
  worktreeId: null,
  path: cwd,
  projectCwd: cwd,
  branch,
  setup: null,
});

const worktreeEntry = (project: ProjectState, { worktreeId, path, branch, setup }: WorktreeState): WorktreeEntry => ({
  projectId: project.projectId,
  worktreeId,
  path,
  projectCwd: project.cwd,
  branch,
  setup,
});

/** The project folder first, then its worktrees that still exist, newest first. */
export const worktreesForProject = (workspace: WorkspaceState, project: ProjectState): ReadonlyArray<WorktreeEntry> => {
  const created = Array.from(workspace.worktrees.values())
    .filter((wt) => wt.projectId === project.projectId && !wt.removed)
    .sort((a, b) => b.createdSeq - a.createdSeq)
    .map((wt) => worktreeEntry(project, wt));
  return [rootEntry(project), ...created];
};

/** The entry at `path`, if it is a project folder or a worktree of a project that is still added. */
export const findWorktree = (workspace: WorkspaceState, path: string): WorktreeEntry | undefined => {
  const place = placeAt(workspace, path);
  if (place === undefined) return undefined;
  return place.worktree === null ? rootEntry(place.project) : worktreeEntry(place.project, place.worktree);
};

/** The folder of the project that a folder of the app is or was in. */
export const projectCwdOf = (workspace: WorkspaceState, path: string): string | null => {
  const key = normalizeCwd(path);
  const worktree = Array.from(workspace.worktrees.values())
    .filter((wt) => wt.path === key)
    .at(-1);
  const project =
    worktree === undefined
      ? Array.from(workspace.projects.values()).find(({ cwd }) => cwd === key)
      : workspace.projects.get(worktree.projectId);
  return project?.cwd ?? null;
};

/** Whether a worktree's branch still has the name it was created with, so the worktree has no name of its own. */
export const isUnnamedWorktree = ({ path, branch, worktreeId }: WorktreeEntry): boolean =>
  worktreeId !== null && branch !== null && hasInitialBranch({ path, branch });

export const worktreeLabel = (entry: WorktreeEntry): string =>
  isUnnamedWorktree(entry) ? "新しいワークツリー" : (entry.branch ?? basenameOf(entry.path));

const isIn = (thread: ThreadState, { projectId, worktreeId }: WorktreeEntry): boolean =>
  thread.projectId === projectId && thread.worktreeId === worktreeId;

export const threadsForWorktree = (workspace: WorkspaceState, entry: WorktreeEntry): ReadonlyArray<ThreadState> =>
  orderedThreads(workspace).filter((thread) => isIn(thread, entry));

/** The entry a thread runs in, unless its project or worktree was removed. */
export const worktreeOf = (workspace: WorkspaceState, thread: ThreadState): WorktreeEntry | undefined => {
  const project = workspace.projects.get(thread.projectId);
  if (project === undefined || project.removed) return undefined;
  if (thread.worktreeId === null) return rootEntry(project);
  const worktree = workspace.worktrees.get(thread.worktreeId);
  return worktree === undefined || worktree.removed ? undefined : worktreeEntry(project, worktree);
};

/** The removed worktree a thread was kept from, if its project is still added. */
export const archivedWorktreeOf = (workspace: WorkspaceState, thread: ThreadState): WorktreeState | undefined => {
  const worktree = thread.worktreeId === null ? undefined : workspace.worktrees.get(thread.worktreeId);
  return worktree?.removed === true && workspace.projects.get(worktree.projectId)?.removed === false
    ? worktree
    : undefined;
};

export const isThreadArchived = (workspace: WorkspaceState, thread: ThreadState): boolean =>
  archivedWorktreeOf(workspace, thread) !== undefined;

export const isThreadVisible = (workspace: WorkspaceState, thread: ThreadState): boolean =>
  workspace.projects.get(thread.projectId)?.removed === false;

/**
 * The threads a worktree's history lists: its own, and for the project folder
 * also those kept from the project's removed worktrees.
 */
export const historyForWorktree = (workspace: WorkspaceState, entry: WorktreeEntry): ReadonlyArray<ThreadState> =>
  orderedThreads(workspace).filter(
    (thread) =>
      isIn(thread, entry) ||
      (entry.worktreeId === null && archivedWorktreeOf(workspace, thread)?.projectId === entry.projectId),
  );

export const orderedProjects = (workspace: WorkspaceState): ReadonlyArray<ProjectState> =>
  Array.from(workspace.projects.values())
    .filter((project) => !project.removed)
    .sort((a, b) => a.addedSeq - b.addedSeq);

/** Threads in the project folder and in every worktree of the project that still exists. */
export const threadsForProject = (workspace: WorkspaceState, { projectId }: ProjectState): ReadonlyArray<ThreadState> =>
  orderedThreads(workspace).filter((thread) => worktreeOf(workspace, thread)?.projectId === projectId);

export const orderedVisibleThreads = (workspace: WorkspaceState): ReadonlyArray<ThreadState> =>
  orderedThreads(workspace).filter((thread) => isThreadVisible(workspace, thread));

/** The git action an agent is carrying out in the worktree at `path`. */
export const runningGitAction = (workspace: WorkspaceState, path: string): GitAction | null => {
  const entry = findWorktree(workspace, path);
  if (entry === undefined) return null;
  return threadsForWorktree(workspace, entry).find((thread) => thread.gitAction !== null)?.gitAction ?? null;
};

export const threadTitle = (thread: ThreadState): string => thread.title ?? "新しいスレッド";

export const threadStatusLabel = (status: ThreadStatus): string => {
  switch (status) {
    case "running":
      return "実行中";
    case "idle":
      return "待機中";
  }
};

export const projectDisambiguator = (
  project: ProjectState,
  allProjects: ReadonlyArray<ProjectState>,
): string | null => {
  const name = basenameOf(project.cwd);
  const hasDuplicate = allProjects.some((other) => other.cwd !== project.cwd && basenameOf(other.cwd) === name);
  return hasDuplicate ? project.cwd : null;
};

export const projectPendingApprovalCount = (threads: ReadonlyArray<ThreadState>): number =>
  threads.reduce((total, thread) => total + thread.pendingApprovals.length, 0);

export const providerOptions: ReadonlyArray<{ readonly value: ProviderKind; readonly label: string }> = [
  { value: "claude", label: "Claude" },
  { value: "antigravity", label: "Antigravity" },
];

export const parseProviderKind = (value: string): ProviderKind => (value === "antigravity" ? "antigravity" : "claude");

export const providerLabel = (provider: ProviderKind): string => {
  switch (provider) {
    case "claude":
      return "Claude";
    case "antigravity":
      return "Antigravity";
  }
};

export const permissionModeOptions: ReadonlyArray<{ readonly value: PermissionMode; readonly label: string }> = [
  { value: "default", label: "default — ツール実行前に確認" },
  { value: "acceptEdits", label: "acceptEdits — 編集を自動許可" },
  { value: "auto", label: "auto — モデルが自動判定" },
  { value: "plan", label: "plan — プランのみ" },
  { value: "dontAsk", label: "dontAsk — 未許可ツールを拒否" },
  { value: "bypassPermissions", label: "bypassPermissions — すべての確認をスキップ" },
];

export const permissionModeOptionsFor = (
  provider: ProviderKind,
): ReadonlyArray<{ readonly value: PermissionMode; readonly label: string }> => {
  const allowed = ProviderPermissionModes[provider];
  return permissionModeOptions.filter((opt) => allowed.includes(opt.value));
};

export const parsePermissionMode = (value: string): PermissionMode => {
  switch (value) {
    case "acceptEdits":
    case "bypassPermissions":
    case "plan":
    case "dontAsk":
    case "auto":
      return value;
    default:
      return "default";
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

export const effortOptionsForProvider = (
  provider: ProviderKind,
): ReadonlyArray<{ readonly value: EffortLevel; readonly label: string }> =>
  ProviderEffortLevels[provider].map((value) => ({ value, label: effortLabel(value) }));

export const parseEffortLevel = (value: string): EffortLevel | null => {
  switch (value) {
    case "low":
    case "medium":
    case "high":
    case "xhigh":
    case "max":
      return value;
    default:
      return null;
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
  if (agentSettings.visibleModels !== null && agentSettings.visibleModels.length > 0) {
    return agentSettings.visibleModels.map((id) => ({ id, name: id }));
  }
  return [];
};

export const defaultModelForVisible = (
  visible: ReadonlyArray<ProviderModel>,
  catalog: ProviderCatalogEntry | null | undefined,
  agentDefaultModel?: string | null,
): string => {
  if (agentDefaultModel != null && visible.some((model) => model.id === agentDefaultModel)) {
    return agentDefaultModel;
  }
  const defaultId = catalog?.defaultModelId;
  if (defaultId != null && visible.some((model) => model.id === defaultId)) {
    return defaultId;
  }
  return visible[0]?.id ?? "";
};

export const resolveNewThreadModel = (
  selected: string,
  visible: ReadonlyArray<ProviderModel>,
  catalog: ProviderCatalogEntry | null | undefined,
  agentDefaultModel?: string | null,
): string => {
  if (selected !== "" && visible.some((model) => model.id === selected)) {
    return selected;
  }
  return defaultModelForVisible(visible, catalog, agentDefaultModel);
};

const findModelMatch = (modelId: string, models: ReadonlyArray<ProviderModel>): ProviderModel | undefined => {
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
): { readonly value: string; readonly options: ReadonlyArray<ProviderModel> } => {
  if (threadModel === null) {
    return {
      value: "",
      options: [{ id: "", name: "デフォルト" }, ...visible],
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

export const modelDisplayName = (
  modelId: string | null,
  catalog: ProviderCatalogEntry | null | undefined,
): string | null => {
  if (modelId === null) return null;
  if (catalog === undefined || catalog === null) return modelId;
  return findModelMatch(modelId, catalog.models)?.name ?? modelId;
};

export const supportedEffortsForModel = (
  modelId: string | null,
  catalog: ProviderCatalogEntry | null | undefined,
): ReadonlyArray<EffortLevel> => {
  if (catalog === undefined || catalog === null || catalog.models.length === 0) return [];
  const targetId =
    modelId !== null && modelId !== "" ? modelId : (catalog.defaultModelId ?? catalog.models[0]?.id ?? null);
  if (targetId === null) return [];
  return findModelMatch(targetId, catalog.models)?.supportedEfforts ?? [];
};

export const clampEffortToSupported = (
  effort: EffortLevel,
  supported: ReadonlyArray<EffortLevel>,
): EffortLevel | null => {
  if (supported.length === 0) return null;
  if (supported.includes(effort)) return effort;
  const idx = EffortLevels.indexOf(effort);
  for (let i = idx - 1; i >= 0; i--) {
    const candidate = EffortLevels[i]!;
    if (supported.includes(candidate)) return candidate;
  }
  return supported[0] ?? null;
};

export const resolveNewThreadEffort = (
  selected: string,
  modelId: string,
  catalog: ProviderCatalogEntry | null | undefined,
  agentDefaultEffort: EffortLevel | null,
): { readonly value: EffortLevel | ""; readonly options: ReadonlyArray<EffortLevel> } => {
  const supported = supportedEffortsForModel(modelId === "" ? null : modelId, catalog);
  if (supported.length === 0) {
    return { value: "", options: [] };
  }
  const parsed = parseEffortLevel(selected);
  if (parsed !== null) {
    const clamped = clampEffortToSupported(parsed, supported);
    if (clamped !== null) {
      return { value: clamped, options: supported };
    }
  }
  if (agentDefaultEffort !== null) {
    const clampedDefault = clampEffortToSupported(agentDefaultEffort, supported);
    if (clampedDefault !== null) {
      return { value: clampedDefault, options: supported };
    }
  }
  if (catalog?.defaultEffort != null) {
    const clampedCatalog = clampEffortToSupported(catalog.defaultEffort, supported);
    if (clampedCatalog !== null) {
      return { value: clampedCatalog, options: supported };
    }
  }
  return { value: "", options: supported };
};

export const resolveEffortSelect = (
  threadEffort: EffortLevel | null,
  supported: ReadonlyArray<EffortLevel>,
): { readonly value: string; readonly options: ReadonlyArray<EffortLevel> } => {
  if (supported.length === 0) {
    if (threadEffort !== null) {
      return { value: threadEffort, options: [threadEffort] };
    }
    return { value: "", options: [] };
  }
  if (threadEffort === null) {
    return { value: "", options: supported };
  }
  if (supported.includes(threadEffort)) {
    return { value: threadEffort, options: supported };
  }
  return {
    value: threadEffort,
    options: EffortLevels.filter((level) => level === threadEffort || supported.includes(level)),
  };
};
