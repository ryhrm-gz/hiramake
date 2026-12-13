/**
 * ADE wire protocol, shared by the server and every client.
 *
 *   Commands: HTTP (HttpApi, schema-validated, typed client + OpenAPI)
 *   Events:   GET /events (SSE). id = seq, data = StoredEvent JSON
 */
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"

// ---------------------------------------------------------------------------
// Basics
// ---------------------------------------------------------------------------

export const ProviderKind = Schema.Literals(["claude", "antigravity"])
export type ProviderKind = typeof ProviderKind.Type

export const Decision = Schema.Literals(["allow", "deny"])
export type Decision = typeof Decision.Type

export const PermissionMode = Schema.Literals([
  "default",
  "acceptEdits",
  "bypassPermissions",
  "plan",
  "dontAsk",
  "auto",
])
export type PermissionMode = typeof PermissionMode.Type

export const ProviderPermissionModes: Record<ProviderKind, ReadonlyArray<PermissionMode>> = {
  claude: ["default", "acceptEdits", "auto", "plan", "dontAsk", "bypassPermissions"],
  antigravity: ["default", "acceptEdits", "auto", "plan", "bypassPermissions"],
}

export const normalizeCwd = (cwd: string): string => {
  const trimmed = cwd.trim()
  if (trimmed === "") return ""
  if (/^[A-Za-z]:[\\/]+$/.test(trimmed)) {
    return `${trimmed.slice(0, 2)}${trimmed[2]}`
  }
  const stripped = trimmed.replace(/[\\/]+$/, "")
  if (stripped === "" && trimmed.startsWith("/")) return "/"
  return stripped
}

// ---------------------------------------------------------------------------
// Normalized events (provider-independent)
// ---------------------------------------------------------------------------

export const ThreadStarted = Schema.TaggedStruct("ThreadStarted", {
  threadId: Schema.String,
  provider: ProviderKind,
  cwd: Schema.String,
  model: Schema.optional(Schema.String),
  permissionMode: Schema.optional(PermissionMode),
})
export const SessionReady = Schema.TaggedStruct("SessionReady", {
  threadId: Schema.String,
  model: Schema.String,
  providerSessionId: Schema.String,
  permissionMode: Schema.optional(PermissionMode),
})
export const TurnStarted = Schema.TaggedStruct("TurnStarted", {
  threadId: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
})
export const ThinkingDelta = Schema.TaggedStruct("ThinkingDelta", {
  threadId: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  parentToolUseId: Schema.optional(Schema.String),
})
export const ThinkingCompleted = Schema.TaggedStruct("ThinkingCompleted", {
  threadId: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  parentToolUseId: Schema.optional(Schema.String),
})
export const MessageDelta = Schema.TaggedStruct("MessageDelta", {
  threadId: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  parentToolUseId: Schema.optional(Schema.String),
})
export const MessageCompleted = Schema.TaggedStruct("MessageCompleted", {
  threadId: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  parentToolUseId: Schema.optional(Schema.String),
})
export const ToolStarted = Schema.TaggedStruct("ToolStarted", {
  threadId: Schema.String,
  turnId: Schema.String,
  toolUseId: Schema.String,
  name: Schema.String,
  input: Schema.Unknown,
  parentToolUseId: Schema.optional(Schema.String),
})
export const ToolCompleted = Schema.TaggedStruct("ToolCompleted", {
  threadId: Schema.String,
  turnId: Schema.String,
  toolUseId: Schema.String,
  isError: Schema.Boolean,
  output: Schema.String,
  parentToolUseId: Schema.optional(Schema.String),
})
export const ApprovalRequested = Schema.TaggedStruct("ApprovalRequested", {
  threadId: Schema.String,
  requestId: Schema.String,
  toolName: Schema.String,
  input: Schema.Unknown,
  reason: Schema.optional(Schema.String),
})
export const ApprovalResolved = Schema.TaggedStruct("ApprovalResolved", {
  threadId: Schema.String,
  requestId: Schema.String,
  decision: Decision,
})
export const TurnCompleted = Schema.TaggedStruct("TurnCompleted", {
  threadId: Schema.String,
  turnId: Schema.String,
  status: Schema.Literals(["completed", "interrupted", "error"]),
  error: Schema.optional(Schema.String),
  costUsd: Schema.optional(Schema.Number),
  durationMs: Schema.optional(Schema.Number),
})
export const ProviderError = Schema.TaggedStruct("ProviderError", {
  threadId: Schema.String,
  message: Schema.String,
})
export const ThreadStopped = Schema.TaggedStruct("ThreadStopped", {
  threadId: Schema.String,
})
export const ThreadResumed = Schema.TaggedStruct("ThreadResumed", {
  threadId: Schema.String,
})
export const PermissionModeChanged = Schema.TaggedStruct("PermissionModeChanged", {
  threadId: Schema.String,
  permissionMode: PermissionMode,
})
export const ProjectAdded = Schema.TaggedStruct("ProjectAdded", {
  cwd: Schema.String,
})
export const ProjectRemoved = Schema.TaggedStruct("ProjectRemoved", {
  cwd: Schema.String,
})

export const AppEvent = Schema.Union([
  ThreadStarted,
  SessionReady,
  TurnStarted,
  ThinkingDelta,
  ThinkingCompleted,
  MessageDelta,
  MessageCompleted,
  ToolStarted,
  ToolCompleted,
  ApprovalRequested,
  ApprovalResolved,
  TurnCompleted,
  ProviderError,
  ThreadStopped,
  ThreadResumed,
  PermissionModeChanged,
  ProjectAdded,
  ProjectRemoved,
])
export type AppEvent = typeof AppEvent.Type

/** What the event log stores and what each SSE message carries. */
export const StoredEvent = Schema.Struct({
  seq: Schema.Int,
  at: Schema.String,
  event: AppEvent,
})
export type StoredEvent = typeof StoredEvent.Type

// ---------------------------------------------------------------------------
// Errors (the status code travels with the error)
// ---------------------------------------------------------------------------

export class ThreadNotFound extends Schema.TaggedError<ThreadNotFound>()(
  "ThreadNotFound",
  { threadId: Schema.String },
  { httpApiStatus: 404 },
) {}

export class TurnInProgress extends Schema.TaggedError<TurnInProgress>()(
  "TurnInProgress",
  { threadId: Schema.String },
  { httpApiStatus: 409 },
) {}

export class ApprovalNotFound extends Schema.TaggedError<ApprovalNotFound>()(
  "ApprovalNotFound",
  { requestId: Schema.String },
  { httpApiStatus: 404 },
) {}

export class ProviderUnavailable extends Schema.TaggedError<ProviderUnavailable>()(
  "ProviderUnavailable",
  { provider: Schema.String },
  { httpApiStatus: 422 },
) {}

export class ThreadAlreadyActive extends Schema.TaggedError<ThreadAlreadyActive>()(
  "ThreadAlreadyActive",
  { threadId: Schema.String },
  { httpApiStatus: 409 },
) {}

export class ProjectNotFound extends Schema.TaggedError<ProjectNotFound>()(
  "ProjectNotFound",
  { cwd: Schema.String },
  { httpApiStatus: 404 },
) {}

export class InvalidProjectPath extends Schema.TaggedError<InvalidProjectPath>()(
  "InvalidProjectPath",
  { cwd: Schema.String },
  { httpApiStatus: 400 },
) {}

// ---------------------------------------------------------------------------
// HTTP API (commands)
// ---------------------------------------------------------------------------

const ThreadParams = { threadId: Schema.String }

export class ThreadsApi extends HttpApiGroup.make("threads", { topLevel: true }).add(
  HttpApiEndpoint.post("startThread", "/threads", {
    payload: Schema.Struct({
      provider: ProviderKind,
      cwd: Schema.NonEmptyString,
      model: Schema.optional(Schema.String),
      permissionMode: Schema.optional(PermissionMode),
      initialMessage: Schema.optional(Schema.NonEmptyString),
    }),
    success: Schema.Struct({ threadId: Schema.String }),
    error: ProviderUnavailable,
  }),
  HttpApiEndpoint.post("sendTurn", "/threads/:threadId/turns", {
    params: ThreadParams,
    payload: Schema.Struct({ text: Schema.NonEmptyString }),
    success: Schema.Struct({ turnId: Schema.String }),
    error: [ThreadNotFound, TurnInProgress, ProviderUnavailable],
  }),
  HttpApiEndpoint.post("interrupt", "/threads/:threadId/interrupt", {
    params: ThreadParams,
    success: HttpApiSchema.NoContent,
    error: ThreadNotFound,
  }),
  HttpApiEndpoint.post("respondToApproval", "/threads/:threadId/approvals/:requestId", {
    params: { threadId: Schema.String, requestId: Schema.String },
    payload: Schema.Struct({ decision: Decision, message: Schema.optional(Schema.String) }),
    success: HttpApiSchema.NoContent,
    error: [ThreadNotFound, ApprovalNotFound],
  }),
  HttpApiEndpoint.delete("stopThread", "/threads/:threadId", {
    params: ThreadParams,
    success: HttpApiSchema.NoContent,
    error: ThreadNotFound,
  }),
  HttpApiEndpoint.post("resumeThread", "/threads/:threadId/resume", {
    params: ThreadParams,
    success: HttpApiSchema.NoContent,
    error: [ThreadNotFound, ThreadAlreadyActive, ProviderUnavailable],
  }),
  HttpApiEndpoint.post("setPermissionMode", "/threads/:threadId/permission-mode", {
    params: ThreadParams,
    payload: Schema.Struct({ permissionMode: PermissionMode }),
    success: HttpApiSchema.NoContent,
    error: ThreadNotFound,
  }),
  HttpApiEndpoint.get("health", "/health", {
    success: HttpApiSchema.NoContent,
  }),
) {}

export class ProjectsApi extends HttpApiGroup.make("projects", { topLevel: true }).add(
  HttpApiEndpoint.post("addProject", "/projects", {
    payload: Schema.Struct({ cwd: Schema.NonEmptyString }),
    success: Schema.Struct({ cwd: Schema.String, seq: Schema.Int }),
    error: InvalidProjectPath,
  }),
  HttpApiEndpoint.delete("removeProject", "/projects", {
    query: { cwd: Schema.NonEmptyString },
    success: HttpApiSchema.NoContent,
    error: [ProjectNotFound, InvalidProjectPath],
  }),
) {}

export class Api extends HttpApi.make("ade").add(ThreadsApi, ProjectsApi) {}
