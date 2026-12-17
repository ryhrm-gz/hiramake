import { Schema } from "effect"
import {
  type AgentSettings,
  applySettingsUpdate,
  ApprovalOption,
  defaultSettings,
  EffortLevel,
  EffortLevels,
  GitAction,
  hasInitialBranch,
  normalizeCwd,
  PermissionMode,
  type ProviderCatalogEntry,
  ProviderEffortLevels,
  ProviderKind,
  type ProviderModel,
  ProviderPermissionModes,
  Settings,
  type StoredEvent,
  type TurnStarted,
} from "@ade/protocol"
import { formatJson } from "./Timeline"

export const PendingApproval = Schema.Struct({
  requestId: Schema.String,
  toolName: Schema.String,
  inputJson: Schema.String,
  reason: Schema.NullOr(Schema.String),
  options: Schema.optional(Schema.Array(ApprovalOption)),
  at: Schema.String,
})
export type PendingApproval = typeof PendingApproval.Type

export const ThreadStatus = Schema.Literals(["idle", "running"])
export type ThreadStatus = typeof ThreadStatus.Type

export const ThreadState = Schema.Struct({
  threadId: Schema.String,
  /** What its first message says, or the names of the files sent with it; null until there is one. */
  title: Schema.NullOr(Schema.String),
  provider: ProviderKind,
  cwd: Schema.String,
  model: Schema.NullOr(Schema.String),
  effort: Schema.NullOr(EffortLevel),
  permissionMode: PermissionMode,
  /** The git action the thread was started for, until its first turn is over. */
  gitAction: Schema.NullOr(GitAction),
  providerSessionId: Schema.NullOr(Schema.String),
  status: ThreadStatus,
  activeTurnId: Schema.NullOr(Schema.String),
  createdSeq: Schema.Int,
  startedAt: Schema.String,
  updatedAt: Schema.String,
  lastSeq: Schema.Int,
  pendingApprovals: Schema.Array(PendingApproval),
})
export type ThreadState = typeof ThreadState.Type

export const ProjectState = Schema.Struct({
  cwd: Schema.String,
  /** Branch checked out in the project folder when it was added; null for older projects. */
  branch: Schema.NullOr(Schema.String),
  addedSeq: Schema.Int,
  addedAt: Schema.String,
})
export type ProjectState = typeof ProjectState.Type

/** A git worktree created for a project, keyed by its normalized path. */
export const WorktreeState = Schema.Struct({
  path: Schema.String,
  projectCwd: Schema.String,
  branch: Schema.String,
  createdSeq: Schema.Int,
  createdAt: Schema.String,
  /** The folder was removed; threads kept from it are read-only. */
  removed: Schema.Boolean,
})
export type WorktreeState = typeof WorktreeState.Type

export const WorkspaceState = Schema.Struct({
  lastSeq: Schema.Int,
  projects: Schema.ReadonlyMap(Schema.String, ProjectState),
  worktrees: Schema.ReadonlyMap(Schema.String, WorktreeState),
  threads: Schema.ReadonlyMap(Schema.String, ThreadState),
  settings: Settings,
})
export type WorkspaceState = typeof WorkspaceState.Type

export const emptyWorkspace: WorkspaceState = {
  lastSeq: 0,
  projects: new Map(),
  worktrees: new Map(),
  threads: new Map(),
  settings: defaultSettings,
}

/**
 * One row under a project in the sidebar: the project folder itself (`isRoot`)
 * or a worktree created for it. Threads belong to the entry whose path is their cwd.
 */
export interface WorktreeEntry {
  readonly path: string
  readonly projectCwd: string
  readonly branch: string | null
  readonly isRoot: boolean
}

export const basenameOf = (cwd: string): string => {
  const trimmed = cwd.replace(/[\\/]+$/, "")
  if (trimmed === "") return cwd.startsWith("/") ? "/" : cwd
  const parts = trimmed.split(/[\\/]/)
  return parts[parts.length - 1] ?? trimmed
}

/** `path` as it is shown, with the user's home folder as `~`. */
export const tildePath = (path: string, homeDir: string | null): string => {
  const home = homeDir === null ? "" : normalizeCwd(homeDir)
  if (home === "" || !path.startsWith(home)) return path
  const rest = path.slice(home.length)
  return rest === "" || /^[\\/]/.test(rest) ? `~${rest}` : path
}

export const orderedThreads = (workspace: WorkspaceState): ReadonlyArray<ThreadState> =>
  Array.from(workspace.threads.values()).sort((a, b) => b.createdSeq - a.createdSeq)

const rootEntry = (project: ProjectState): WorktreeEntry => ({
  path: project.cwd,
  projectCwd: project.cwd,
  branch: project.branch,
  isRoot: true,
})

/** The project folder first, then its worktrees that still exist, newest first. */
export const worktreesForProject = (
  workspace: WorkspaceState,
  projectCwd: string,
): ReadonlyArray<WorktreeEntry> => {
  const project = workspace.projects.get(normalizeCwd(projectCwd))
  if (project === undefined) return []
  const created = Array.from(workspace.worktrees.values())
    .filter((wt) => wt.projectCwd === project.cwd && !wt.removed)
    .sort((a, b) => b.createdSeq - a.createdSeq)
    .map((wt): WorktreeEntry => ({ path: wt.path, projectCwd: wt.projectCwd, branch: wt.branch, isRoot: false }))
  return [rootEntry(project), ...created]
}

/** The entry at `path`, if it is a project folder or a worktree of a project that is still added. */
export const findWorktree = (workspace: WorkspaceState, path: string): WorktreeEntry | undefined => {
  const key = normalizeCwd(path)
  const project = workspace.projects.get(key)
  if (project !== undefined) return rootEntry(project)
  const worktree = workspace.worktrees.get(key)
  if (worktree === undefined || worktree.removed || !workspace.projects.has(worktree.projectCwd)) return undefined
  return { path: worktree.path, projectCwd: worktree.projectCwd, branch: worktree.branch, isRoot: false }
}

/** Whether a worktree's branch still has the name it was created with, so the worktree has no name of its own. */
export const isUnnamedWorktree = ({ path, branch, isRoot }: WorktreeEntry): boolean =>
  !isRoot && branch !== null && hasInitialBranch({ path, branch })

export const worktreeLabel = (entry: WorktreeEntry): string =>
  isUnnamedWorktree(entry) ? "新しいワークツリー" : (entry.branch ?? basenameOf(entry.path))

export const threadsForWorktree = (
  workspace: WorkspaceState,
  path: string,
): ReadonlyArray<ThreadState> => {
  const key = normalizeCwd(path)
  return orderedThreads(workspace).filter((thread) => normalizeCwd(thread.cwd) === key)
}

/** The removed worktree a thread was kept from, if its project is still added. */
export const archivedWorktreeOf = (workspace: WorkspaceState, thread: ThreadState): WorktreeState | undefined => {
  const worktree = workspace.worktrees.get(normalizeCwd(thread.cwd))
  return worktree !== undefined && worktree.removed && workspace.projects.has(worktree.projectCwd)
    ? worktree
    : undefined
}

export const isThreadArchived = (workspace: WorkspaceState, thread: ThreadState): boolean =>
  archivedWorktreeOf(workspace, thread) !== undefined

export const isThreadVisible = (workspace: WorkspaceState, thread: ThreadState): boolean =>
  findWorktree(workspace, thread.cwd) !== undefined || isThreadArchived(workspace, thread)

/**
 * The threads a worktree's history lists: its own, and for the project folder
 * also those kept from the project's removed worktrees.
 */
export const historyForWorktree = (
  workspace: WorkspaceState,
  entry: WorktreeEntry,
): ReadonlyArray<ThreadState> => {
  const key = normalizeCwd(entry.path)
  return orderedThreads(workspace).filter((thread) => {
    if (normalizeCwd(thread.cwd) === key) return true
    return entry.isRoot && archivedWorktreeOf(workspace, thread)?.projectCwd === entry.projectCwd
  })
}

export const orderedProjects = (workspace: WorkspaceState): ReadonlyArray<ProjectState> =>
  Array.from(workspace.projects.values()).sort((a, b) => a.addedSeq - b.addedSeq)

/** Threads in the project folder and in every worktree of the project. */
export const threadsForProject = (
  workspace: WorkspaceState,
  projectCwd: string,
): ReadonlyArray<ThreadState> => {
  const paths = new Set(worktreesForProject(workspace, projectCwd).map((entry) => entry.path))
  return orderedThreads(workspace).filter((thread) => paths.has(normalizeCwd(thread.cwd)))
}

export const orderedVisibleThreads = (workspace: WorkspaceState): ReadonlyArray<ThreadState> =>
  orderedThreads(workspace).filter((thread) => isThreadVisible(workspace, thread))

/** The git action an agent is carrying out in the worktree at `path`. */
export const runningGitAction = (workspace: WorkspaceState, path: string): GitAction | null =>
  threadsForWorktree(workspace, path).find((thread) => thread.gitAction !== null)?.gitAction ?? null

export const threadTitle = (thread: ThreadState): string => thread.title ?? "新しいスレッド"

export const threadStatusLabel = (status: ThreadStatus): string => {
  switch (status) {
    case "running":
      return "実行中"
    case "idle":
      return "待機中"
  }
}

export const projectDisambiguator = (
  project: ProjectState,
  allProjects: ReadonlyArray<ProjectState>,
): string | null => {
  const name = basenameOf(project.cwd)
  const hasDuplicate = allProjects.some((other) => other.cwd !== project.cwd && basenameOf(other.cwd) === name)
  return hasDuplicate ? project.cwd : null
}

export const projectPendingApprovalCount = (threads: ReadonlyArray<ThreadState>): number =>
  threads.reduce((total, thread) => total + thread.pendingApprovals.length, 0)

export const providerOptions: ReadonlyArray<{ readonly value: ProviderKind; readonly label: string }> = [
  { value: "claude", label: "Claude" },
  { value: "antigravity", label: "Antigravity" },
]

export const parseProviderKind = (value: string): ProviderKind =>
  value === "antigravity" ? "antigravity" : "claude"

export const providerLabel = (provider: ProviderKind): string => {
  switch (provider) {
    case "claude":
      return "Claude"
    case "antigravity":
      return "Antigravity"
  }
}

export const permissionModeOptions: ReadonlyArray<{ readonly value: PermissionMode; readonly label: string }> = [
  { value: "default", label: "default — ツール実行前に確認" },
  { value: "acceptEdits", label: "acceptEdits — 編集を自動許可" },
  { value: "auto", label: "auto — モデルが自動判定" },
  { value: "plan", label: "plan — プランのみ" },
  { value: "dontAsk", label: "dontAsk — 未許可ツールを拒否" },
  { value: "bypassPermissions", label: "bypassPermissions — すべての確認をスキップ" },
]

export const permissionModeOptionsFor = (
  provider: ProviderKind,
): ReadonlyArray<{ readonly value: PermissionMode; readonly label: string }> => {
  const allowed = ProviderPermissionModes[provider]
  return permissionModeOptions.filter((opt) => allowed.includes(opt.value))
}

export const parsePermissionMode = (value: string): PermissionMode => {
  switch (value) {
    case "acceptEdits":
    case "bypassPermissions":
    case "plan":
    case "dontAsk":
    case "auto":
      return value
    default:
      return "default"
  }
}

export const effortLabel = (effort: EffortLevel): string => {
  switch (effort) {
    case "low":
      return "Low"
    case "medium":
      return "Medium"
    case "high":
      return "High"
    case "xhigh":
      return "Extra High"
    case "max":
      return "Max"
  }
}

export const effortOptionsForProvider = (
  provider: ProviderKind,
): ReadonlyArray<{ readonly value: EffortLevel; readonly label: string }> =>
  ProviderEffortLevels[provider].map((value) => ({ value, label: effortLabel(value) }))

export const parseEffortLevel = (value: string): EffortLevel | null => {
  switch (value) {
    case "low":
    case "medium":
    case "high":
    case "xhigh":
    case "max":
      return value
    default:
      return null
  }
}

export const catalogForProvider = (
  catalog: ReadonlyArray<ProviderCatalogEntry> | undefined,
  provider: ProviderKind,
): ProviderCatalogEntry | undefined => catalog?.find((entry) => entry.provider === provider)

export const visibleModelsForProvider = (
  catalog: ProviderCatalogEntry | null | undefined,
  agentSettings: AgentSettings,
): ReadonlyArray<ProviderModel> => {
  if (catalog !== undefined && catalog !== null && catalog.models.length > 0) {
    if (agentSettings.visibleModels === null) return catalog.models
    const allowed = new Set(agentSettings.visibleModels)
    return catalog.models.filter((model) => allowed.has(model.id))
  }
  if (agentSettings.visibleModels !== null && agentSettings.visibleModels.length > 0) {
    return agentSettings.visibleModels.map((id) => ({ id, name: id }))
  }
  return []
}

export const defaultModelForVisible = (
  visible: ReadonlyArray<ProviderModel>,
  catalog: ProviderCatalogEntry | null | undefined,
  agentDefaultModel?: string | null,
): string => {
  if (agentDefaultModel != null && visible.some((model) => model.id === agentDefaultModel)) {
    return agentDefaultModel
  }
  const defaultId = catalog?.defaultModelId
  if (defaultId != null && visible.some((model) => model.id === defaultId)) {
    return defaultId
  }
  return visible[0]?.id ?? ""
}

export const resolveNewThreadModel = (
  selected: string,
  visible: ReadonlyArray<ProviderModel>,
  catalog: ProviderCatalogEntry | null | undefined,
  agentDefaultModel?: string | null,
): string => {
  if (selected !== "" && visible.some((model) => model.id === selected)) {
    return selected
  }
  return defaultModelForVisible(visible, catalog, agentDefaultModel)
}

const findModelMatch = (
  modelId: string,
  models: ReadonlyArray<ProviderModel>,
): ProviderModel | undefined => {
  const exact = models.find((model) => model.id === modelId)
  if (exact !== undefined) return exact
  const nonDefaultResolved = models.find((model) => model.id !== "default" && model.resolvedModel === modelId)
  if (nonDefaultResolved !== undefined) return nonDefaultResolved
  return models.find((model) => model.resolvedModel === modelId)
}

export const resolveThreadModelSelect = (
  threadModel: string | null,
  visible: ReadonlyArray<ProviderModel>,
  catalog: ProviderCatalogEntry | null | undefined,
): { readonly value: string; readonly options: ReadonlyArray<ProviderModel> } => {
  if (threadModel === null) {
    return {
      value: "",
      options: [{ id: "", name: "デフォルト" }, ...visible],
    }
  }
  const match = findModelMatch(threadModel, visible)
  if (match !== undefined) {
    return { value: match.id, options: visible }
  }
  const knownName = catalog !== undefined && catalog !== null
    ? findModelMatch(threadModel, catalog.models)?.name
    : undefined
  return {
    value: threadModel,
    options: [{ id: threadModel, name: knownName ?? threadModel }, ...visible],
  }
}

export const modelDisplayName = (
  modelId: string | null,
  catalog: ProviderCatalogEntry | null | undefined,
): string | null => {
  if (modelId === null) return null
  if (catalog === undefined || catalog === null) return modelId
  return findModelMatch(modelId, catalog.models)?.name ?? modelId
}

export const supportedEffortsForModel = (
  modelId: string | null,
  catalog: ProviderCatalogEntry | null | undefined,
): ReadonlyArray<EffortLevel> => {
  if (catalog === undefined || catalog === null || catalog.models.length === 0) return []
  const targetId = modelId !== null && modelId !== ""
    ? modelId
    : (catalog.defaultModelId ?? catalog.models[0]?.id ?? null)
  if (targetId === null) return []
  return findModelMatch(targetId, catalog.models)?.supportedEfforts ?? []
}

export const clampEffortToSupported = (
  effort: EffortLevel,
  supported: ReadonlyArray<EffortLevel>,
): EffortLevel | null => {
  if (supported.length === 0) return null
  if (supported.includes(effort)) return effort
  const idx = EffortLevels.indexOf(effort)
  for (let i = idx - 1; i >= 0; i--) {
    const candidate = EffortLevels[i]!
    if (supported.includes(candidate)) return candidate
  }
  return supported[0] ?? null
}

export const resolveNewThreadEffort = (
  selected: string,
  modelId: string,
  catalog: ProviderCatalogEntry | null | undefined,
  agentDefaultEffort: EffortLevel | null,
): { readonly value: EffortLevel | ""; readonly options: ReadonlyArray<EffortLevel> } => {
  const supported = supportedEffortsForModel(modelId === "" ? null : modelId, catalog)
  if (supported.length === 0) {
    return { value: "", options: [] }
  }
  const parsed = parseEffortLevel(selected)
  if (parsed !== null) {
    const clamped = clampEffortToSupported(parsed, supported)
    if (clamped !== null) {
      return { value: clamped, options: supported }
    }
  }
  if (agentDefaultEffort !== null) {
    const clampedDefault = clampEffortToSupported(agentDefaultEffort, supported)
    if (clampedDefault !== null) {
      return { value: clampedDefault, options: supported }
    }
  }
  if (catalog?.defaultEffort != null) {
    const clampedCatalog = clampEffortToSupported(catalog.defaultEffort, supported)
    if (clampedCatalog !== null) {
      return { value: clampedCatalog, options: supported }
    }
  }
  return { value: "", options: supported }
}

export const resolveEffortSelect = (
  threadEffort: EffortLevel | null,
  supported: ReadonlyArray<EffortLevel>,
): { readonly value: string; readonly options: ReadonlyArray<EffortLevel> } => {
  if (supported.length === 0) {
    if (threadEffort !== null) {
      return { value: threadEffort, options: [threadEffort] }
    }
    return { value: "", options: [] }
  }
  if (threadEffort === null) {
    return { value: "", options: supported }
  }
  if (supported.includes(threadEffort)) {
    return { value: threadEffort, options: supported }
  }
  return {
    value: threadEffort,
    options: EffortLevels.filter((level) => level === threadEffort || supported.includes(level)),
  }
}

const messageTitle = ({ text, attachments }: typeof TurnStarted.Type): string | null =>
  text.trim().replace(/\s+/g, " ") || attachments?.map(({ name }) => name).join(", ") || null

/** The heading that a git action's prompt, written in Markdown, begins with. */
const promptTitle = ({ text }: typeof TurnStarted.Type): string => text.split("\n", 1)[0]!.replace(/^#+\s*/, "")

/** What was said and done in a thread leaves it as it is here; `Timeline.ts` has that. */
const applyToThread = (thread: ThreadState, stored: StoredEvent): ThreadState => {
  const { event, seq, at } = stored
  switch (event._tag) {
    case "SessionReady":
      return {
        ...thread,
        model: event.model,
        effort: event.effort ?? thread.effort,
        permissionMode: event.permissionMode ?? thread.permissionMode,
        providerSessionId: event.providerSessionId,
        updatedAt: at,
        lastSeq: seq,
      }
    case "PermissionModeChanged":
      return {
        ...thread,
        permissionMode: event.permissionMode,
        updatedAt: at,
        lastSeq: seq,
      }
    case "ModelChanged":
      return {
        ...thread,
        model: event.model,
        updatedAt: at,
        lastSeq: seq,
      }
    case "EffortChanged":
      return {
        ...thread,
        effort: event.effort,
        updatedAt: at,
        lastSeq: seq,
      }
    case "TurnStarted":
      return {
        ...thread,
        status: "running",
        activeTurnId: event.turnId,
        updatedAt: at,
        lastSeq: seq,
        title: thread.title ?? (thread.gitAction !== null ? promptTitle(event) : messageTitle(event)),
      }
    case "ApprovalRequested": {
      const exists = thread.pendingApprovals.some((a) => a.requestId === event.requestId)
      const nextApprovals = exists
        ? thread.pendingApprovals
        : [
          ...thread.pendingApprovals,
          {
            requestId: event.requestId,
            toolName: event.toolName,
            inputJson: formatJson(event.input),
            reason: event.reason ?? null,
            ...(event.options !== undefined && event.options.length > 0 ? { options: event.options } : {}),
            at,
          },
        ]
      return {
        ...thread,
        updatedAt: at,
        lastSeq: seq,
        pendingApprovals: nextApprovals,
      }
    }
    case "ApprovalResolved":
      return {
        ...thread,
        updatedAt: at,
        lastSeq: seq,
        pendingApprovals: thread.pendingApprovals.filter((a) => a.requestId !== event.requestId),
      }
    case "TurnCompleted":
      return {
        ...thread,
        status: "idle",
        activeTurnId: null,
        gitAction: null,
        updatedAt: at,
        lastSeq: seq,
        pendingApprovals: [],
      }
    // The server stops and resumes agent sessions on its own; the thread stays usable either way.
    case "ThreadStopped":
      return {
        ...thread,
        status: "idle",
        activeTurnId: null,
        gitAction: null,
        updatedAt: at,
        lastSeq: seq,
        pendingApprovals: [],
      }
    case "ThreadResumed":
      return {
        ...thread,
        status: "idle",
        activeTurnId: null,
        updatedAt: at,
        lastSeq: seq,
      }
    default:
      return thread
  }
}

export const applyStoredEvent = (state: WorkspaceState, stored: StoredEvent): WorkspaceState => {
  if (stored.seq <= state.lastSeq) return state

  const { event, seq, at } = stored
  if (event._tag === "ProjectAdded") {
    const cwd = normalizeCwd(event.cwd)
    if (cwd === "" || state.projects.has(cwd)) {
      return { ...state, lastSeq: seq }
    }
    const projects = new Map(state.projects)
    projects.set(cwd, { cwd, branch: event.branch ?? null, addedSeq: seq, addedAt: at })
    return { ...state, lastSeq: seq, projects }
  }

  if (event._tag === "ProjectRemoved") {
    const cwd = normalizeCwd(event.cwd)
    if (!state.projects.has(cwd)) {
      return { ...state, lastSeq: seq }
    }
    const projects = new Map(state.projects)
    projects.delete(cwd)
    return { ...state, lastSeq: seq, projects }
  }

  if (event._tag === "WorktreeCreated") {
    const path = normalizeCwd(event.path)
    if (path === "" || state.worktrees.has(path)) {
      return { ...state, lastSeq: seq }
    }
    const worktrees = new Map(state.worktrees)
    worktrees.set(path, {
      path,
      projectCwd: normalizeCwd(event.projectCwd),
      branch: event.branch,
      createdSeq: seq,
      createdAt: at,
      removed: false,
    })
    return { ...state, lastSeq: seq, worktrees }
  }

  if (event._tag === "WorktreeBranchRenamed") {
    const path = normalizeCwd(event.path)
    const existing = state.worktrees.get(path)
    if (existing === undefined) return { ...state, lastSeq: seq }
    const worktrees = new Map(state.worktrees)
    worktrees.set(path, { ...existing, branch: event.branch })
    return { ...state, lastSeq: seq, worktrees }
  }

  if (event._tag === "WorktreeRemoved") {
    const path = normalizeCwd(event.path)
    const existing = state.worktrees.get(path)
    if (existing === undefined || existing.removed) {
      return { ...state, lastSeq: seq }
    }
    const worktrees = new Map(state.worktrees)
    worktrees.set(path, { ...existing, removed: true })
    return { ...state, lastSeq: seq, worktrees }
  }

  if (event._tag === "ThreadDeleted") {
    if (!state.threads.has(event.threadId)) {
      return { ...state, lastSeq: seq }
    }
    const threads = new Map(state.threads)
    threads.delete(event.threadId)
    return { ...state, lastSeq: seq, threads }
  }

  if (event._tag === "SettingsUpdated") {
    return { ...state, lastSeq: seq, settings: applySettingsUpdate(state.settings, event) }
  }

  if (event._tag === "ThreadStarted") {
    const cwd = normalizeCwd(event.cwd) || event.cwd
    const nextThread: ThreadState = {
      threadId: event.threadId,
      title: null,
      provider: event.provider,
      cwd,
      model: event.model ?? null,
      effort: event.effort ?? null,
      permissionMode: event.permissionMode ?? "default",
      gitAction: event.gitAction ?? null,
      providerSessionId: null,
      status: "idle",
      activeTurnId: null,
      createdSeq: seq,
      startedAt: at,
      updatedAt: at,
      lastSeq: seq,
      pendingApprovals: [],
    }
    const threads = new Map(state.threads)
    threads.set(event.threadId, nextThread)
    // Threads from before projects existed add their folder as a project; worktree threads don't.
    const projectKey = normalizeCwd(cwd)
    if (projectKey !== "" && !state.projects.has(projectKey) && !state.worktrees.has(projectKey)) {
      const projects = new Map(state.projects)
      projects.set(projectKey, { cwd: projectKey, branch: null, addedSeq: seq, addedAt: at })
      return { ...state, lastSeq: seq, projects, threads }
    }
    return { ...state, lastSeq: seq, threads }
  }

  const existing = state.threads.get(event.threadId)
  if (!existing) return state

  const nextThread = applyToThread(existing, stored)
  // The same state, so nothing that shows the workspace draws again for each word an agent writes.
  if (nextThread === existing) return state
  const threads = new Map(state.threads)
  threads.set(event.threadId, nextThread)
  return { ...state, lastSeq: seq, threads }
}
