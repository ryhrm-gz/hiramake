import { Schema } from "effect"
import {
  type AgentSettings,
  applySettingsUpdate,
  ApprovalOption,
  Attachment,
  defaultSettings,
  EffortLevel,
  EffortLevels,
  hasInitialBranch,
  normalizeCwd,
  PermissionMode,
  ProjectAdded,
  ProjectRemoved,
  type ProviderCatalogEntry,
  ProviderEffortLevels,
  ProviderKind,
  type ProviderModel,
  ProviderPermissionModes,
  Settings,
  SettingsUpdated,
  ThreadDeleted,
  WorktreeBranchRenamed,
  WorktreeCreated,
  WorktreeRemoved,
  type AppEvent,
  type StoredEvent,
} from "@ade/protocol"

export const UserMessageItem = Schema.TaggedStruct("UserMessage", {
  id: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  attachments: Schema.Array(Attachment),
  at: Schema.String,
})
export type UserMessageItem = typeof UserMessageItem.Type

export const ThinkingItem = Schema.TaggedStruct("Thinking", {
  id: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  streaming: Schema.Boolean,
  parentToolUseId: Schema.NullOr(Schema.String),
  at: Schema.String,
})
export type ThinkingItem = typeof ThinkingItem.Type

export const AssistantMessageItem = Schema.TaggedStruct("AssistantMessage", {
  id: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  streaming: Schema.Boolean,
  parentToolUseId: Schema.NullOr(Schema.String),
  at: Schema.String,
})
export type AssistantMessageItem = typeof AssistantMessageItem.Type

export const ToolCallItem = Schema.TaggedStruct("ToolCall", {
  id: Schema.String,
  turnId: Schema.String,
  toolUseId: Schema.String,
  name: Schema.String,
  inputJson: Schema.String,
  status: Schema.Literals(["running", "completed", "error"]),
  output: Schema.NullOr(Schema.String),
  parentToolUseId: Schema.NullOr(Schema.String),
  at: Schema.String,
})
export type ToolCallItem = typeof ToolCallItem.Type

export const TurnSummaryItem = Schema.TaggedStruct("TurnSummary", {
  id: Schema.String,
  turnId: Schema.String,
  status: Schema.Literals(["completed", "interrupted", "error"]),
  error: Schema.NullOr(Schema.String),
  costUsd: Schema.NullOr(Schema.Number),
  durationMs: Schema.NullOr(Schema.Number),
  at: Schema.String,
})
export type TurnSummaryItem = typeof TurnSummaryItem.Type

export const ErrorNoticeItem = Schema.TaggedStruct("ErrorNotice", {
  id: Schema.String,
  message: Schema.String,
  at: Schema.String,
})
export type ErrorNoticeItem = typeof ErrorNoticeItem.Type

export const TimelineItem = Schema.Union([
  UserMessageItem,
  ThinkingItem,
  AssistantMessageItem,
  ToolCallItem,
  TurnSummaryItem,
  ErrorNoticeItem,
])
export type TimelineItem = typeof TimelineItem.Type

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
  provider: ProviderKind,
  cwd: Schema.String,
  model: Schema.NullOr(Schema.String),
  effort: Schema.NullOr(EffortLevel),
  permissionMode: PermissionMode,
  providerSessionId: Schema.NullOr(Schema.String),
  status: ThreadStatus,
  activeTurnId: Schema.NullOr(Schema.String),
  createdSeq: Schema.Int,
  startedAt: Schema.String,
  updatedAt: Schema.String,
  lastSeq: Schema.Int,
  items: Schema.Array(TimelineItem),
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

export const formatJson = (value: unknown): string => {
  if (value === undefined) return "undefined"
  try {
    return JSON.stringify(value, null, 2) ?? String(value)
  } catch {
    return String(value)
  }
}

export const basenameOf = (cwd: string): string => {
  const trimmed = cwd.replace(/[\\/]+$/, "")
  if (trimmed === "") return cwd.startsWith("/") ? "/" : cwd
  const parts = trimmed.split(/[\\/]/)
  return parts[parts.length - 1] ?? trimmed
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

export const threadTitle = (thread: ThreadState): string => {
  const firstUser = thread.items.find((item) => item._tag === "UserMessage")
  if (!firstUser || firstUser._tag !== "UserMessage") return "新しいスレッド"
  const compact = firstUser.text.trim().replace(/\s+/g, " ") || firstUser.attachments.map(({ name }) => name).join(", ")
  return compact === "" ? "新しいスレッド" : compact
}

export const threadStatusLabel = (status: ThreadStatus): string => {
  switch (status) {
    case "running":
      return "実行中"
    case "idle":
      return "待機中"
  }
}

export const toolCallStatusLabel = (status: ToolCallItem["status"]): string => {
  switch (status) {
    case "running":
      return "実行中"
    case "completed":
      return "完了"
    case "error":
      return "エラー"
  }
}

export const turnStatusLabel = (status: TurnSummaryItem["status"]): string => {
  switch (status) {
    case "completed":
      return "完了"
    case "interrupted":
      return "中断"
    case "error":
      return "エラー"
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

const closeStreamingItems = (
  items: ReadonlyArray<TimelineItem>,
  scope?: {
    readonly turnId: string
    readonly parentToolUseId: string | null
    readonly tag?: "AssistantMessage" | "Thinking"
  },
): ReadonlyArray<TimelineItem> => {
  let changed = false
  const next = items.map((item) => {
    if ((item._tag === "AssistantMessage" || item._tag === "Thinking") && item.streaming) {
      if (
        scope &&
        (item.turnId !== scope.turnId ||
          item.parentToolUseId !== scope.parentToolUseId ||
          (scope.tag !== undefined && item._tag !== scope.tag))
      ) {
        return item
      }
      changed = true
      return { ...item, streaming: false }
    }
    return item
  })
  return changed ? next : items
}

const replaceAt = <A>(items: ReadonlyArray<A>, index: number, value: A): ReadonlyArray<A> => [
  ...items.slice(0, index),
  value,
  ...items.slice(index + 1),
]

const findLastIndex = <A>(items: ReadonlyArray<A>, pred: (item: A) => boolean): number => {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item !== undefined && pred(item)) return i
  }
  return -1
}

type ThreadEvent = Exclude<
  AppEvent,
  | typeof ProjectAdded.Type
  | typeof ProjectRemoved.Type
  | typeof WorktreeCreated.Type
  | typeof WorktreeBranchRenamed.Type
  | typeof WorktreeRemoved.Type
  | typeof ThreadDeleted.Type
  | typeof SettingsUpdated.Type
>

const applyToThread = (
  thread: ThreadState,
  stored: { readonly seq: number; readonly at: string; readonly event: ThreadEvent },
): ThreadState => {
  const { event, seq, at } = stored
  switch (event._tag) {
    case "ThreadStarted":
      return thread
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
        items: [
          ...thread.items,
          {
            _tag: "UserMessage",
            id: `seq-${seq}`,
            turnId: event.turnId,
            text: event.text,
            attachments: event.attachments ?? [],
            at,
          },
        ],
      }
    case "ThinkingDelta": {
      const parentId = event.parentToolUseId ?? null
      const items = closeStreamingItems(thread.items, {
        turnId: event.turnId,
        parentToolUseId: parentId,
        tag: "AssistantMessage",
      })
      const lastIndex = items.length - 1
      const last = lastIndex >= 0 ? items[lastIndex] : undefined
      if (
        last &&
        last._tag === "Thinking" &&
        last.turnId === event.turnId &&
        last.parentToolUseId === parentId &&
        last.streaming
      ) {
        return {
          ...thread,
          updatedAt: at,
          lastSeq: seq,
          items: replaceAt(items, lastIndex, {
            ...last,
            text: last.text + event.text,
            at,
          }),
        }
      }
      return {
        ...thread,
        updatedAt: at,
        lastSeq: seq,
        items: [
          ...items,
          {
            _tag: "Thinking",
            id: `seq-${seq}`,
            turnId: event.turnId,
            text: event.text,
            streaming: true,
            parentToolUseId: parentId,
            at,
          },
        ],
      }
    }
    case "ThinkingCompleted": {
      const parentId = event.parentToolUseId ?? null
      const items = closeStreamingItems(thread.items, {
        turnId: event.turnId,
        parentToolUseId: parentId,
        tag: "AssistantMessage",
      })
      const idx = findLastIndex(
        items,
        (item) =>
          item._tag === "Thinking" &&
          item.turnId === event.turnId &&
          item.parentToolUseId === parentId &&
          item.streaming,
      )
      const existing = idx >= 0 ? items[idx] : undefined
      const nextItems = existing && existing._tag === "Thinking"
        ? replaceAt(items, idx, { ...existing, text: event.text, streaming: false, at })
        : [
          ...items,
          {
            _tag: "Thinking" as const,
            id: `seq-${seq}`,
            turnId: event.turnId,
            text: event.text,
            streaming: false,
            parentToolUseId: parentId,
            at,
          },
        ]
      return {
        ...thread,
        updatedAt: at,
        lastSeq: seq,
        items: nextItems,
      }
    }
    case "MessageDelta": {
      const parentId = event.parentToolUseId ?? null
      const items = closeStreamingItems(thread.items, {
        turnId: event.turnId,
        parentToolUseId: parentId,
        tag: "Thinking",
      })
      const lastIndex = items.length - 1
      const last = lastIndex >= 0 ? items[lastIndex] : undefined
      if (
        last &&
        last._tag === "AssistantMessage" &&
        last.turnId === event.turnId &&
        last.parentToolUseId === parentId &&
        last.streaming
      ) {
        return {
          ...thread,
          updatedAt: at,
          lastSeq: seq,
          items: replaceAt(items, lastIndex, {
            ...last,
            text: last.text + event.text,
            at,
          }),
        }
      }
      return {
        ...thread,
        updatedAt: at,
        lastSeq: seq,
        items: [
          ...items,
          {
            _tag: "AssistantMessage",
            id: `seq-${seq}`,
            turnId: event.turnId,
            text: event.text,
            streaming: true,
            parentToolUseId: parentId,
            at,
          },
        ],
      }
    }
    case "MessageCompleted": {
      const parentId = event.parentToolUseId ?? null
      const items = closeStreamingItems(thread.items, {
        turnId: event.turnId,
        parentToolUseId: parentId,
        tag: "Thinking",
      })
      const idx = findLastIndex(
        items,
        (item) =>
          item._tag === "AssistantMessage" &&
          item.turnId === event.turnId &&
          item.parentToolUseId === parentId &&
          item.streaming,
      )
      const existing = idx >= 0 ? items[idx] : undefined
      const nextItems = existing && existing._tag === "AssistantMessage"
        ? replaceAt(items, idx, { ...existing, text: event.text, streaming: false, at })
        : [
          ...items,
          {
            _tag: "AssistantMessage" as const,
            id: `seq-${seq}`,
            turnId: event.turnId,
            text: event.text,
            streaming: false,
            parentToolUseId: parentId,
            at,
          },
        ]
      return {
        ...thread,
        updatedAt: at,
        lastSeq: seq,
        items: nextItems,
      }
    }
    case "ToolStarted": {
      const parentId = event.parentToolUseId ?? null
      const items = closeStreamingItems(thread.items, { turnId: event.turnId, parentToolUseId: parentId })
      return {
        ...thread,
        updatedAt: at,
        lastSeq: seq,
        items: [
          ...items,
          {
            _tag: "ToolCall",
            id: `seq-${seq}`,
            turnId: event.turnId,
            toolUseId: event.toolUseId,
            name: event.name,
            inputJson: formatJson(event.input),
            status: "running",
            output: null,
            parentToolUseId: parentId,
            at,
          },
        ],
      }
    }
    case "ToolCompleted": {
      const parentId = event.parentToolUseId ?? null
      const idx = findLastIndex(
        thread.items,
        (item) => item._tag === "ToolCall" && item.toolUseId === event.toolUseId,
      )
      const existing = idx >= 0 ? thread.items[idx] : undefined
      const status = event.isError ? ("error" as const) : ("completed" as const)
      const nextItems = existing && existing._tag === "ToolCall"
        ? replaceAt(thread.items, idx, { ...existing, status, output: event.output, at })
        : [
          ...thread.items,
          {
            _tag: "ToolCall" as const,
            id: `seq-${seq}`,
            turnId: event.turnId,
            toolUseId: event.toolUseId,
            name: "Tool",
            inputJson: "{}",
            status,
            output: event.output,
            parentToolUseId: parentId,
            at,
          },
        ]
      return {
        ...thread,
        updatedAt: at,
        lastSeq: seq,
        items: nextItems,
      }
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
        updatedAt: at,
        lastSeq: seq,
        pendingApprovals: [],
        items: [
          ...closeStreamingItems(thread.items),
          {
            _tag: "TurnSummary",
            id: `seq-${seq}`,
            turnId: event.turnId,
            status: event.status,
            error: event.error ?? null,
            costUsd: event.costUsd ?? null,
            durationMs: event.durationMs ?? null,
            at,
          },
        ],
      }
    case "ProviderError":
      return {
        ...thread,
        updatedAt: at,
        lastSeq: seq,
        items: [
          ...thread.items,
          { _tag: "ErrorNotice", id: `seq-${seq}`, message: event.message, at },
        ],
      }
    // The server stops and resumes agent sessions on its own; the thread stays usable either way.
    case "ThreadStopped":
      return {
        ...thread,
        status: "idle",
        activeTurnId: null,
        updatedAt: at,
        lastSeq: seq,
        pendingApprovals: [],
        items: closeStreamingItems(thread.items),
      }
    case "ThreadResumed":
      return {
        ...thread,
        status: "idle",
        activeTurnId: null,
        updatedAt: at,
        lastSeq: seq,
      }
    default: {
      const _exhaustive: never = event
      return _exhaustive
    }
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
      provider: event.provider,
      cwd,
      model: event.model ?? null,
      effort: event.effort ?? null,
      permissionMode: event.permissionMode ?? "default",
      providerSessionId: null,
      status: "idle",
      activeTurnId: null,
      createdSeq: seq,
      startedAt: at,
      updatedAt: at,
      lastSeq: seq,
      items: [],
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
  if (!existing) {
    return { ...state, lastSeq: seq }
  }

  const nextThread = applyToThread(existing, { seq, at, event })
  const threads = new Map(state.threads)
  threads.set(event.threadId, nextThread)
  return { ...state, lastSeq: seq, threads }
}
