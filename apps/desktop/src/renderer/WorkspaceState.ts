import { Schema } from "effect"
import {
  normalizeCwd,
  PermissionMode,
  ProjectAdded,
  ProjectRemoved,
  ProviderKind,
  ProviderPermissionModes,
  type AppEvent,
  type StoredEvent,
} from "@ade/protocol"

export const UserMessageItem = Schema.TaggedStruct("UserMessage", {
  id: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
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
  addedSeq: Schema.Int,
  addedAt: Schema.String,
})
export type ProjectState = typeof ProjectState.Type

export const WorkspaceState = Schema.Struct({
  lastSeq: Schema.Int,
  projects: Schema.ReadonlyMap(Schema.String, ProjectState),
  threads: Schema.ReadonlyMap(Schema.String, ThreadState),
})
export type WorkspaceState = typeof WorkspaceState.Type

export const emptyWorkspace: WorkspaceState = {
  lastSeq: 0,
  projects: new Map(),
  threads: new Map(),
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

export const orderedProjects = (workspace: WorkspaceState): ReadonlyArray<ProjectState> =>
  Array.from(workspace.projects.values()).sort((a, b) => a.addedSeq - b.addedSeq)

export const threadsForProject = (
  workspace: WorkspaceState,
  projectCwd: string,
): ReadonlyArray<ThreadState> => {
  const key = normalizeCwd(projectCwd)
  return orderedThreads(workspace).filter((thread) => normalizeCwd(thread.cwd) === key)
}

export const orderedVisibleThreads = (workspace: WorkspaceState): ReadonlyArray<ThreadState> =>
  orderedThreads(workspace).filter((thread) => workspace.projects.has(normalizeCwd(thread.cwd)))

export const threadTitle = (thread: ThreadState): string => {
  const firstUser = thread.items.find((item) => item._tag === "UserMessage")
  if (!firstUser || firstUser._tag !== "UserMessage") return "New thread"
  const compact = firstUser.text.trim().replace(/\s+/g, " ")
  return compact === "" ? "New thread" : compact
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
  { value: "default", label: "default — Ask before tools" },
  { value: "acceptEdits", label: "acceptEdits — Auto-accept edits" },
  { value: "auto", label: "auto — Model classifier" },
  { value: "plan", label: "plan — Plan only" },
  { value: "dontAsk", label: "dontAsk — Deny unapproved" },
  { value: "bypassPermissions", label: "bypassPermissions — Bypass all" },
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

type ThreadEvent = Exclude<AppEvent, typeof ProjectAdded.Type | typeof ProjectRemoved.Type>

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
    case "TurnStarted":
      return {
        ...thread,
        status: "running",
        activeTurnId: event.turnId,
        updatedAt: at,
        lastSeq: seq,
        items: [
          ...thread.items,
          { _tag: "UserMessage", id: `seq-${seq}`, turnId: event.turnId, text: event.text, at },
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
    projects.set(cwd, { cwd, addedSeq: seq, addedAt: at })
    return { lastSeq: seq, projects, threads: state.threads }
  }

  if (event._tag === "ProjectRemoved") {
    const cwd = normalizeCwd(event.cwd)
    if (!state.projects.has(cwd)) {
      return { ...state, lastSeq: seq }
    }
    const projects = new Map(state.projects)
    projects.delete(cwd)
    return { lastSeq: seq, projects, threads: state.threads }
  }

  if (event._tag === "ThreadStarted") {
    const cwd = normalizeCwd(event.cwd) || event.cwd
    const nextThread: ThreadState = {
      threadId: event.threadId,
      provider: event.provider,
      cwd,
      model: event.model ?? null,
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
    const projectKey = normalizeCwd(cwd)
    if (projectKey !== "" && !state.projects.has(projectKey)) {
      const projects = new Map(state.projects)
      projects.set(projectKey, { cwd: projectKey, addedSeq: seq, addedAt: at })
      return { lastSeq: seq, projects, threads }
    }
    return { lastSeq: seq, projects: state.projects, threads }
  }

  const existing = state.threads.get(event.threadId)
  if (!existing) {
    return { ...state, lastSeq: seq }
  }

  const nextThread = applyToThread(existing, { seq, at, event })
  const threads = new Map(state.threads)
  threads.set(event.threadId, nextThread)
  return { lastSeq: seq, projects: state.projects, threads }
}
