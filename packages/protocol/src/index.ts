/**
 * hiramake wire protocol, shared by the server and every client.
 *
 *   Commands: HTTP (HttpApi, schema-validated, typed client + OpenAPI)
 *   Events:   GET /events (Server-Sent Events). The data of each is an EventMessage as JSON
 *
 * `/events` first sends a `Snapshot`, the projects, worktrees, threads and settings as they are, and then every
 * event as it happens, with a `GitRefsUpdated` when the server has pulled a primary branch or fetched a remote.
 * What was said and done in one thread is at `GET /threads/:threadId/events`.
 * `/events?threadId=` has one thread's events instead: those after `after`, then each as it happens.
 *
 * Every request carries the server's token (`Authorization: Bearer`), or is a GET of a path signed with it (`signPath`).
 * Only the UI's own files and `POST /login`, where a page trades a one-time code for the token, need neither.
 */
import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

export * from "./signedPath";

// ---------------------------------------------------------------------------
// Basics
// ---------------------------------------------------------------------------

export const ProviderKinds = ["claude", "antigravity"] as const;
export const ProviderKind = Schema.Literals(ProviderKinds);
export type ProviderKind = typeof ProviderKind.Type;

export const EffortLevels = ["low", "medium", "high", "xhigh", "max"] as const;
export const EffortLevel = Schema.Literals(EffortLevels);
export type EffortLevel = typeof EffortLevel.Type;

export const ProviderEffortLevels: Record<ProviderKind, ReadonlyArray<EffortLevel>> = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  antigravity: ["low", "medium", "high", "xhigh"],
};

export const ProviderModel = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.optional(Schema.String),
  resolvedModel: Schema.optional(Schema.String),
  supportedEfforts: Schema.optional(Schema.Array(EffortLevel)),
});
export type ProviderModel = typeof ProviderModel.Type;

export const ProviderCatalogEntry = Schema.Struct({
  provider: ProviderKind,
  models: Schema.Array(ProviderModel),
  defaultModelId: Schema.NullOr(Schema.String),
  defaultEffort: Schema.NullOr(EffortLevel),
  error: Schema.NullOr(Schema.String),
});
export type ProviderCatalogEntry = typeof ProviderCatalogEntry.Type;

export const ProviderModelsResponse = Schema.Struct({
  providers: Schema.Array(ProviderCatalogEntry),
});
export type ProviderModelsResponse = typeof ProviderModelsResponse.Type;

/** A skill the agent runs when a message starts with `/name`. */
export const ProviderSkill = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  /** It comes with the agent, rather than from the user, the project or a plugin. */
  builtin: Schema.Boolean,
});
export type ProviderSkill = typeof ProviderSkill.Type;

export const UsageWindowKinds = ["fiveHour", "weekly"] as const;
export const UsageWindowKind = Schema.Literals(UsageWindowKinds);
export type UsageWindowKind = typeof UsageWindowKind.Type;

/** How much is used of what the user's plan with an agent allows in a span of time. */
export const UsageWindow = Schema.Struct({
  kind: UsageWindowKind,
  /** The models it is for, by the agent's name for them, where they have limits of their own. */
  models: Schema.NullOr(Schema.String),
  /** 100 only when nothing is left. */
  usedPercent: Schema.Int,
  /** An ISO timestamp; null while nothing is used, as the span starts with the first use. */
  resetsAt: Schema.NullOr(Schema.String),
});
export type UsageWindow = typeof UsageWindow.Type;

/** The app reads it in Swift (`Usage.swift`). */
export const ProviderUsage = Schema.Struct({
  /** Empty if the agent is not installed, or if the user pays for it without such limits, as with an API key. */
  windows: Schema.Array(UsageWindow),
  /** Why it could not be read just now. `windows` are then those that were read last. */
  error: Schema.NullOr(Schema.String),
});
export type ProviderUsage = typeof ProviderUsage.Type;

export const Decision = Schema.Literals(["allow", "deny"]);
export type Decision = typeof Decision.Type;

export const ApprovalOptionKind = Schema.Literals(["allow_once", "allow_always", "reject_once", "reject_always"]);
export type ApprovalOptionKind = typeof ApprovalOptionKind.Type;

export const ApprovalOption = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  kind: ApprovalOptionKind,
  description: Schema.optional(Schema.String),
});
export type ApprovalOption = typeof ApprovalOption.Type;

export const PermissionMode = Schema.Literals([
  "default",
  "acceptEdits",
  "bypassPermissions",
  "plan",
  "dontAsk",
  "auto",
]);
export type PermissionMode = typeof PermissionMode.Type;

export const ProviderPermissionModes: Record<ProviderKind, ReadonlyArray<PermissionMode>> = {
  claude: ["default", "acceptEdits", "auto", "plan", "dontAsk", "bypassPermissions"],
  antigravity: ["default", "acceptEdits", "auto", "plan", "bypassPermissions"],
};

/**
 * What the app has an agent do with git in a worktree: each is a message in one of its threads, a prompt the server has.
 * A push and a merge take no judgement, so the server runs git for them itself (`pushBranch`,
 * `mergeFromBase`, `mergeIntoBase`).
 */
export const GitActions = ["commit", "commitAndPush", "createPullRequest", "resolveConflicts"] as const;
export const GitAction = Schema.Literals(GitActions);
export type GitAction = typeof GitAction.Type;

/** The path without a slash at its end, or "" for a blank one. A folder's name can end in a space or a backslash. */
export const normalizeCwd = (cwd: string): string => {
  if (cwd.trim() === "") return "";
  return cwd.replace(/\/+$/, "") || "/";
};

// ---------------------------------------------------------------------------
// File mentions
// ---------------------------------------------------------------------------

/**
 * How a message attaches a file or folder: `@path`, relative to the thread's folder and quoted when
 * the path has whitespace. A folder ends in `/`. Claude Code reads this form itself.
 */
export const formatFileMention = (path: string): string => (/\s/.test(path) ? `@"${path}"` : `@${path}`);

/** The paths a message mentions, in order and once each. A mention starts the text or follows whitespace. */
export const parseFileMentions = (text: string): ReadonlyArray<string> => {
  const paths = new Set<string>();
  for (const match of text.matchAll(/(?<=^|\s)@(?:"([^"\n]+)"|([^\s"]+))/g)) {
    paths.add((match[1] ?? match[2])!);
  }
  return [...paths];
};

// ---------------------------------------------------------------------------
// Quotes
// ---------------------------------------------------------------------------

/** How a message quotes what it comments on: as in Markdown, with a blank line between it and what is around it. */
export const formatQuote = (passage: string): string =>
  passage
    .split(/\r\n|[\n\r]/)
    .map((line) => (line.trim() === "" ? ">" : `> ${line}`))
    .join("\n");

/** A message's text and the passages it quotes, in order and without the blank lines around each. */
export const parseQuotes = (text: string): ReadonlyArray<{ readonly quoted: boolean; readonly text: string }> => {
  const parts: Array<{ readonly quoted: boolean; readonly text: string }> = [];
  let end = 0;
  const addText = (to: number) => {
    const between = text.slice(end, to).replace(/^(?:[^\S\n]*\n)+|\s+$/g, "");
    if (between !== "") parts.push({ quoted: false, text: between });
  };
  // One that starts with an empty line is more likely code.
  for (const match of text.matchAll(/^> .*\S.*(?:\n>(?: .*)?$)*/gm)) {
    addText(match.index);
    parts.push({ quoted: true, text: match[0].replace(/^> ?/gm, "") });
    end = match.index + match[0].length;
  }
  addText(text.length);
  return parts;
};

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------

/** The largest file a message can carry. */
export const MAX_ATTACHMENT_BYTES = 30 * 1024 * 1024;

/** A file sent with a message. The server keeps a copy, so the original can change or go away. */
export const Attachment = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** Empty when the client couldn't tell. */
  mimeType: Schema.String,
  size: Schema.Int,
});
export type Attachment = typeof Attachment.Type;

const IMAGE_MIME_TYPES: ReadonlyArray<string> = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/** Whether agents see the file as an image, rather than open it as a file. */
export const isImageAttachment = (attachment: Attachment): boolean => IMAGE_MIME_TYPES.includes(attachment.mimeType);

/** What the user sends in one turn: text, files or both. */
export const MessageInput = Schema.Struct({
  text: Schema.String,
  attachmentIds: Schema.optional(Schema.Array(Schema.String)),
}).check(
  Schema.makeFilter(
    ({ text, attachmentIds }) =>
      text !== "" || (attachmentIds !== undefined && attachmentIds.length > 0) || "Expected text or an attachment",
  ),
);
export type MessageInput = typeof MessageInput.Type;

// ---------------------------------------------------------------------------
// Normalized events (provider-independent)
// ---------------------------------------------------------------------------

export const ThreadStarted = Schema.TaggedStruct("ThreadStarted", {
  threadId: Schema.String,
  projectId: Schema.String,
  /** The worktree it runs in; without one it runs in the project's own folder. */
  worktreeId: Schema.optional(Schema.String),
  provider: ProviderKind,
  cwd: Schema.String,
  model: Schema.optional(Schema.String),
  effort: Schema.optional(EffortLevel),
  permissionMode: Schema.optional(PermissionMode),
});
export const SessionReady = Schema.TaggedStruct("SessionReady", {
  threadId: Schema.String,
  model: Schema.String,
  providerSessionId: Schema.String,
  effort: Schema.optional(EffortLevel),
  permissionMode: Schema.optional(PermissionMode),
});
export const TurnStarted = Schema.TaggedStruct("TurnStarted", {
  threadId: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  attachments: Schema.optional(Schema.Array(Attachment)),
  /** The git action whose prompt the text is. */
  gitAction: Schema.optional(GitAction),
});
/** The user sent a message while the turn ran, and the agent takes it in as it goes on. */
export const TurnSteered = Schema.TaggedStruct("TurnSteered", {
  threadId: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  attachments: Schema.optional(Schema.Array(Attachment)),
  gitAction: Schema.optional(GitAction),
});

/** A message that waits for the running turn to be over, and then starts one of its own. */
export const QueuedMessage = Schema.Struct({
  messageId: Schema.String,
  text: Schema.String,
  attachments: Schema.Array(Attachment),
  gitAction: Schema.optional(GitAction),
});
export type QueuedMessage = typeof QueuedMessage.Type;

export const MessageQueued = Schema.TaggedStruct("MessageQueued", {
  threadId: Schema.String,
  message: QueuedMessage,
});
/** The message was sent, or the user removed it. */
export const MessageUnqueued = Schema.TaggedStruct("MessageUnqueued", {
  threadId: Schema.String,
  messageId: Schema.String,
});
export const ThinkingDelta = Schema.TaggedStruct("ThinkingDelta", {
  threadId: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  parentToolUseId: Schema.optional(Schema.String),
});
export const ThinkingCompleted = Schema.TaggedStruct("ThinkingCompleted", {
  threadId: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  parentToolUseId: Schema.optional(Schema.String),
});
export const MessageDelta = Schema.TaggedStruct("MessageDelta", {
  threadId: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  parentToolUseId: Schema.optional(Schema.String),
});
export const MessageCompleted = Schema.TaggedStruct("MessageCompleted", {
  threadId: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  parentToolUseId: Schema.optional(Schema.String),
});
export const ToolStarted = Schema.TaggedStruct("ToolStarted", {
  threadId: Schema.String,
  turnId: Schema.String,
  toolUseId: Schema.String,
  name: Schema.String,
  input: Schema.Unknown,
  parentToolUseId: Schema.optional(Schema.String),
});
/** What comes after the start of a text whose middle was left out. */
export const OutputCut = Schema.Struct({ tail: Schema.String, omittedChars: Schema.Int });
export type OutputCut = typeof OutputCut.Type;

/** What a tool gave back; only the start of it when there is a `cut`. */
export const ToolOutput = Schema.Struct({
  output: Schema.String,
  cut: Schema.optional(OutputCut),
});
export type ToolOutput = typeof ToolOutput.Type;

/** An agent's adapter reports the whole output. The log has a preview of a long one; the rest is at `getToolOutput`. */
export const ToolCompleted = Schema.TaggedStruct("ToolCompleted", {
  threadId: Schema.String,
  turnId: Schema.String,
  toolUseId: Schema.String,
  isError: Schema.Boolean,
  ...ToolOutput.fields,
  parentToolUseId: Schema.optional(Schema.String),
});
export const ApprovalRequested = Schema.TaggedStruct("ApprovalRequested", {
  threadId: Schema.String,
  requestId: Schema.String,
  toolName: Schema.String,
  input: Schema.Unknown,
  reason: Schema.optional(Schema.String),
  options: Schema.optional(Schema.Array(ApprovalOption)),
});
export const ApprovalResolved = Schema.TaggedStruct("ApprovalResolved", {
  threadId: Schema.String,
  requestId: Schema.String,
  decision: Decision,
  optionId: Schema.optional(Schema.String),
});
export const TurnCompleted = Schema.TaggedStruct("TurnCompleted", {
  threadId: Schema.String,
  turnId: Schema.String,
  status: Schema.Literals(["completed", "interrupted", "error"]),
  error: Schema.optional(Schema.String),
  costUsd: Schema.optional(Schema.Number),
  durationMs: Schema.optional(Schema.Number),
});
export const ProviderError = Schema.TaggedStruct("ProviderError", {
  threadId: Schema.String,
  message: Schema.String,
});
export const ThreadStopped = Schema.TaggedStruct("ThreadStopped", {
  threadId: Schema.String,
});
export const ThreadResumed = Schema.TaggedStruct("ThreadResumed", {
  threadId: Schema.String,
});
export const PermissionModeChanged = Schema.TaggedStruct("PermissionModeChanged", {
  threadId: Schema.String,
  permissionMode: PermissionMode,
});
/**
 * The agent no longer had the thread's session, so it goes on in a new one that was given what the log
 * has of the conversation.
 */
export const SessionRebuilt = Schema.TaggedStruct("SessionRebuilt", {
  threadId: Schema.String,
});
export const ModelChanged = Schema.TaggedStruct("ModelChanged", {
  threadId: Schema.String,
  model: Schema.String,
});
export const EffortChanged = Schema.TaggedStruct("EffortChanged", {
  threadId: Schema.String,
  effort: EffortLevel,
});
/** What the server runs for a project right after it creates a worktree for it. */
export const WorktreeSetup = Schema.Struct({
  /** Shell command (may be multi-line) run in the new worktree. Empty for none. */
  setupCommand: Schema.String,
});
export type WorktreeSetup = typeof WorktreeSetup.Type;

export const defaultWorktreeSetup: WorktreeSetup = {
  setupCommand: "",
};

export const hasWorktreeSetup = ({ setupCommand }: WorktreeSetup): boolean => setupCommand.trim() !== "";

export const WorktreeSetupStatus = Schema.Literals(["running", "completed", "failed"]);
export type WorktreeSetupStatus = typeof WorktreeSetupStatus.Type;

/** The last setup run of a worktree: what ran, and how it ended. */
export const WorktreeSetupState = Schema.Struct({
  status: WorktreeSetupStatus,
  command: Schema.String,
  output: Schema.String,
  error: Schema.NullOr(Schema.String),
});
export type WorktreeSetupState = typeof WorktreeSetupState.Type;

/** A folder was added as a project. One that was removed before comes back under the id it had, with all it had. */
export const ProjectAdded = Schema.TaggedStruct("ProjectAdded", {
  projectId: Schema.String,
  cwd: Schema.String,
  /** Branch checked out in the project folder when it was added. */
  branch: Schema.optional(Schema.String),
});
/** The project is no longer listed, and neither are its worktrees and threads. Nothing of them is deleted. */
export const ProjectRemoved = Schema.TaggedStruct("ProjectRemoved", {
  projectId: Schema.String,
});
/** The project's automatic worktree setup was changed. */
export const ProjectWorktreeSetupUpdated = Schema.TaggedStruct("ProjectWorktreeSetupUpdated", {
  projectId: Schema.String,
  worktreeSetup: WorktreeSetup,
});

/** A git worktree created for a project. */
export const WorktreeCreated = Schema.TaggedStruct("WorktreeCreated", {
  worktreeId: Schema.String,
  projectId: Schema.String,
  path: Schema.String,
  branch: Schema.String,
});
/** The server began running the project's worktree setup in this worktree. */
export const WorktreeSetupStarted = Schema.TaggedStruct("WorktreeSetupStarted", {
  worktreeId: Schema.String,
  command: Schema.String,
});
/** The worktree's setup finished or failed. */
export const WorktreeSetupCompleted = Schema.TaggedStruct("WorktreeSetupCompleted", {
  worktreeId: Schema.String,
  status: Schema.Literals(["completed", "failed"]),
  command: Schema.String,
  output: Schema.String,
  error: Schema.NullOr(Schema.String),
});
/** A worktree's branch got another name. Its folder keeps the name it was created with. */
export const WorktreeBranchRenamed = Schema.TaggedStruct("WorktreeBranchRenamed", {
  worktreeId: Schema.String,
  branch: Schema.String,
});
/** Whether a worktree's branch is still the one it was created with, which has its folder's name. */
export const hasInitialBranch = ({ path, branch }: { readonly path: string; readonly branch: string }): boolean =>
  path.split(/[\\/]/).at(-1) === branch;
/**
 * A worktree's folder was removed. Its threads are removed too (ThreadDeleted)
 * unless the `deleteThreadsWithWorktree` setting is off; kept threads are read-only.
 */
export const WorktreeRemoved = Schema.TaggedStruct("WorktreeRemoved", {
  worktreeId: Schema.String,
});
/** The thread is gone; the server also drops its earlier events from the log. */
export const ThreadDeleted = Schema.TaggedStruct("ThreadDeleted", {
  threadId: Schema.String,
});
export const AgentSettings = Schema.Struct({
  permissionMode: PermissionMode,
  defaultModel: Schema.NullOr(Schema.String),
  defaultEffort: Schema.NullOr(EffortLevel),
  visibleModels: Schema.NullOr(Schema.Array(Schema.String)),
});
export type AgentSettings = typeof AgentSettings.Type;

export const defaultAgentSettings: AgentSettings = {
  permissionMode: "default",
  defaultModel: null,
  defaultEffort: null,
  visibleModels: null,
};

export const AgentSettingsMap = Schema.Struct({
  claude: AgentSettings,
  antigravity: AgentSettings,
});
export type AgentSettingsMap = typeof AgentSettingsMap.Type;

export const AgentSettingsPatch = Schema.Struct({
  permissionMode: Schema.optional(PermissionMode),
  defaultModel: Schema.optional(Schema.NullOr(Schema.String)),
  defaultEffort: Schema.optional(Schema.NullOr(EffortLevel)),
  visibleModels: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
});
export type AgentSettingsPatch = typeof AgentSettingsPatch.Type;

export const AgentsSettingsPatch = Schema.Struct({
  claude: Schema.optional(AgentSettingsPatch),
  antigravity: Schema.optional(AgentSettingsPatch),
});
export type AgentsSettingsPatch = typeof AgentsSettingsPatch.Type;

/**
 * The model that does a job the app has for one, such as naming a branch. `model` and `effort` are null for the
 * provider's defaults, as for a new thread.
 */
export const ModelChoice = Schema.Struct({
  provider: ProviderKind,
  model: Schema.NullOr(Schema.String),
  effort: Schema.NullOr(EffortLevel),
});
export type ModelChoice = typeof ModelChoice.Type;

/**
 * A change to app settings: only the fields present change.
 * `worktreeRoot: null` means the server default.
 */
export const SettingsUpdated = Schema.TaggedStruct("SettingsUpdated", {
  worktreeRoot: Schema.optional(Schema.NullOr(Schema.String)),
  deleteThreadsWithWorktree: Schema.optional(Schema.Boolean),
  deleteBranchWithWorktree: Schema.optional(Schema.Boolean),
  pullPrimaryBranch: Schema.optional(Schema.Boolean),
  branchNaming: Schema.optional(Schema.NullOr(ModelChoice)),
  agents: Schema.optional(AgentsSettingsPatch),
});

export const Settings = Schema.Struct({
  worktreeRoot: Schema.NullOr(Schema.String),
  deleteThreadsWithWorktree: Schema.Boolean,
  /** Force-deletes the worktree's local branch, unmerged commits included. */
  deleteBranchWithWorktree: Schema.Boolean,
  /** Fast-forwards each project's primary branch to the remote's now and then, unless it has changes of its own. */
  pullPrimaryBranch: Schema.Boolean,
  /** Names a worktree's branch after the first prompt sent in it; null leaves it to that prompt's own model. */
  branchNaming: Schema.NullOr(ModelChoice),
  agents: AgentSettingsMap,
});
export type Settings = typeof Settings.Type;

export const defaultSettings: Settings = {
  worktreeRoot: null,
  deleteThreadsWithWorktree: true,
  deleteBranchWithWorktree: true,
  pullPrimaryBranch: true,
  branchNaming: null,
  agents: {
    claude: defaultAgentSettings,
    antigravity: defaultAgentSettings,
  },
};

export interface AgentSettingsPatchInput {
  readonly permissionMode?: PermissionMode | undefined;
  readonly defaultModel?: string | null | undefined;
  readonly defaultEffort?: EffortLevel | null | undefined;
  readonly visibleModels?: ReadonlyArray<string> | null | undefined;
}

export interface SettingsPatch {
  readonly worktreeRoot?: string | null | undefined;
  readonly deleteThreadsWithWorktree?: boolean | undefined;
  readonly deleteBranchWithWorktree?: boolean | undefined;
  readonly pullPrimaryBranch?: boolean | undefined;
  readonly branchNaming?: ModelChoice | null | undefined;
  readonly agents?:
    | {
        readonly claude?: AgentSettingsPatchInput | undefined;
        readonly antigravity?: AgentSettingsPatchInput | undefined;
      }
    | undefined;
}

const applyAgentSettingsUpdate = (
  settings: AgentSettings,
  update: AgentSettingsPatchInput | undefined,
): AgentSettings =>
  update === undefined
    ? settings
    : {
        permissionMode: update.permissionMode ?? settings.permissionMode,
        defaultModel: update.defaultModel !== undefined ? update.defaultModel : settings.defaultModel,
        defaultEffort: update.defaultEffort !== undefined ? update.defaultEffort : settings.defaultEffort,
        visibleModels: update.visibleModels !== undefined ? update.visibleModels : settings.visibleModels,
      };

export const applySettingsUpdate = (settings: Settings, update: SettingsPatch): Settings => ({
  worktreeRoot: update.worktreeRoot !== undefined ? update.worktreeRoot : settings.worktreeRoot,
  deleteThreadsWithWorktree: update.deleteThreadsWithWorktree ?? settings.deleteThreadsWithWorktree,
  deleteBranchWithWorktree: update.deleteBranchWithWorktree ?? settings.deleteBranchWithWorktree,
  pullPrimaryBranch: update.pullPrimaryBranch ?? settings.pullPrimaryBranch,
  branchNaming: update.branchNaming !== undefined ? update.branchNaming : settings.branchNaming,
  agents: {
    claude: applyAgentSettingsUpdate(settings.agents.claude, update.agents?.claude),
    antigravity: applyAgentSettingsUpdate(settings.agents.antigravity, update.agents?.antigravity),
  },
});

// ---------------------------------------------------------------------------
// Git status & diff
// ---------------------------------------------------------------------------

export const GitFileChangeKind = Schema.Literals([
  "modified",
  "added",
  "deleted",
  "renamed",
  "copied",
  "typechange",
  "untracked",
  "conflicted",
]);
export type GitFileChangeKind = typeof GitFileChangeKind.Type;

/** `branch` compares the working tree with the commit where its branch left the base branch. */
export const GitDiffScope = Schema.Literals(["unstaged", "staged", "untracked", "branch"]);
export type GitDiffScope = typeof GitDiffScope.Type;

export const GitFileStatus = Schema.Struct({
  path: Schema.String,
  origPath: Schema.NullOr(Schema.String),
  staged: Schema.NullOr(GitFileChangeKind),
  unstaged: Schema.NullOr(GitFileChangeKind),
  stagedAdditions: Schema.NullOr(Schema.Int),
  stagedDeletions: Schema.NullOr(Schema.Int),
  unstagedAdditions: Schema.NullOr(Schema.Int),
  unstagedDeletions: Schema.NullOr(Schema.Int),
  binary: Schema.Boolean,
});
export type GitFileStatus = typeof GitFileStatus.Type;

/** Where the checked-out branch is pushed: the branch of the same name on `remote`, as it was when last fetched. */
export const GitPushTarget = Schema.Struct({
  remote: Schema.String,
  /** Commits the push would send. For a branch the remote doesn't have yet, those on none of its branches. */
  ahead: Schema.Int,
  /** Commits of the remote's branch that have to be taken in before a push. */
  behind: Schema.Int,
});
export type GitPushTarget = typeof GitPushTarget.Type;

export const GitStatus = Schema.Struct({
  path: Schema.String,
  branch: Schema.NullOr(Schema.String),
  headOid: Schema.NullOr(Schema.String),
  detached: Schema.Boolean,
  upstream: Schema.NullOr(Schema.String),
  ahead: Schema.Int,
  behind: Schema.Int,
  /** The repository's primary branch, as the remote names it (`origin/HEAD`); null without a remote that has it. */
  primaryBranch: Schema.NullOr(Schema.String),
  /** The branch a worktree was created from; null when unknown or gone, and for a project's own folder. */
  baseBranch: Schema.NullOr(Schema.String),
  commitsAheadOfBase: Schema.Int,
  /** Commits the base branch got since the worktree's branch left it, or last took it in. */
  commitsBehindBase: Schema.Int,
  /** Null without a remote, a branch or a commit. */
  push: Schema.NullOr(GitPushTarget),
  files: Schema.Array(GitFileStatus),
  totalFiles: Schema.Int,
  filesTruncated: Schema.Boolean,
});
export type GitStatus = typeof GitStatus.Type;

export const hasConflicts = (status: GitStatus): boolean => status.files.some((file) => file.unstaged === "conflicted");

/** Whether there is something to do for `action` in a worktree with this status. */
export const canRunGitAction = (status: GitStatus, action: GitAction): boolean => {
  const { branch, baseBranch, commitsAheadOfBase, push, totalFiles } = status;
  const conflicted = hasConflicts(status);
  const canCommit = totalFiles > 0 && !conflicted;
  // The remote would refuse a push while it has commits to take in first.
  const acceptsPush = branch !== null && push !== null && push.behind === 0;
  switch (action) {
    case "commit":
      return canCommit;
    case "commitAndPush":
      return canCommit && acceptsPush;
    case "createPullRequest":
      // What is uncommitted is committed on the way.
      return acceptsPush && baseBranch !== null && !conflicted && (commitsAheadOfBase > 0 || totalFiles > 0);
    case "resolveConflicts":
      // Without conflicts so far, the base branch is taken in, which brings out those a merge into it would meet.
      return conflicted || (branch !== null && baseBranch !== null && commitsAheadOfBase > 0);
  }
};

/** A merged pull request that has every commit of a worktree's branch. */
export const MergedPullRequest = Schema.Struct({
  number: Schema.Int,
  /** The commit the branch was at when this was read. One made since is not in the pull request. */
  headOid: Schema.String,
});
export type MergedPullRequest = typeof MergedPullRequest.Type;

/** A file that differs from the commit where the branch left its base branch. */
export const GitBranchFile = Schema.Struct({
  path: Schema.String,
  origPath: Schema.NullOr(Schema.String),
  kind: GitFileChangeKind,
  additions: Schema.NullOr(Schema.Int),
  deletions: Schema.NullOr(Schema.Int),
  binary: Schema.Boolean,
});
export type GitBranchFile = typeof GitBranchFile.Type;

/** Everything done in a worktree since its branch left `baseBranch`: committed, uncommitted and untracked. */
export const GitBranchChanges = Schema.Struct({
  path: Schema.String,
  baseBranch: Schema.String,
  files: Schema.Array(GitBranchFile),
  totalFiles: Schema.Int,
  filesTruncated: Schema.Boolean,
});
export type GitBranchChanges = typeof GitBranchChanges.Type;

export const GitFileDiff = Schema.Struct({
  path: Schema.String,
  file: Schema.String,
  scope: GitDiffScope,
  patch: Schema.String,
  binary: Schema.Boolean,
  truncated: Schema.Boolean,
});
export type GitFileDiff = typeof GitFileDiff.Type;

/** What was pushed, and where. */
export const GitPush = Schema.Struct({
  remote: Schema.String,
  branch: Schema.String,
});
export type GitPush = typeof GitPush.Type;

/** The two branches of a merge, whichever of them went into the other. */
export const GitMerge = Schema.Struct({
  branch: Schema.String,
  baseBranch: Schema.String,
});
export type GitMerge = typeof GitMerge.Type;

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

export const FileEntry = Schema.Struct({
  /** Relative to the worktree, with `/` between its parts. */
  path: Schema.String,
  kind: Schema.Literals(["file", "directory"]),
});
export type FileEntry = typeof FileEntry.Type;

/** A worktree file as text. `content` is empty for a binary file, and cut at a line end when `truncated`. */
export const FileContent = Schema.Struct({
  path: Schema.String,
  file: Schema.String,
  content: Schema.String,
  binary: Schema.Boolean,
  truncated: Schema.Boolean,
});
export type FileContent = typeof FileContent.Type;

export const AppEvent = Schema.Union([
  ThreadStarted,
  SessionReady,
  TurnStarted,
  TurnSteered,
  MessageQueued,
  MessageUnqueued,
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
  SessionRebuilt,
  PermissionModeChanged,
  ModelChanged,
  EffortChanged,
  ProjectAdded,
  ProjectRemoved,
  ProjectWorktreeSetupUpdated,
  WorktreeCreated,
  WorktreeSetupStarted,
  WorktreeSetupCompleted,
  WorktreeBranchRenamed,
  WorktreeRemoved,
  ThreadDeleted,
  SettingsUpdated,
]);
export type AppEvent = typeof AppEvent.Type;

/** What the event log stores. */
export const StoredEvent = Schema.Struct({
  seq: Schema.Int,
  at: Schema.String,
  event: AppEvent,
});
export type StoredEvent = typeof StoredEvent.Type;

// ---------------------------------------------------------------------------
// Workspace: what the events add up to
// ---------------------------------------------------------------------------

export const formatJson = (value: unknown): string => {
  if (value === undefined) return "undefined";
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
};

export const PendingApproval = Schema.Struct({
  requestId: Schema.String,
  toolName: Schema.String,
  inputJson: Schema.String,
  reason: Schema.NullOr(Schema.String),
  options: Schema.optional(Schema.Array(ApprovalOption)),
  at: Schema.String,
});
export type PendingApproval = typeof PendingApproval.Type;

export const ThreadStatus = Schema.Literals(["idle", "running"]);
export type ThreadStatus = typeof ThreadStatus.Type;

export const ThreadState = Schema.Struct({
  threadId: Schema.String,
  projectId: Schema.String,
  /** The worktree it runs in, which may have been removed since; null for the project's own folder. */
  worktreeId: Schema.NullOr(Schema.String),
  /** What its first message says, or the names of the files sent with it; null until there is one. */
  title: Schema.NullOr(Schema.String),
  provider: ProviderKind,
  cwd: Schema.String,
  model: Schema.NullOr(Schema.String),
  effort: Schema.NullOr(EffortLevel),
  /** Null until one is chosen or the agent says which it is in. */
  permissionMode: Schema.NullOr(PermissionMode),
  /** When the thread's own mode was last chosen: a later change of the provider's setting takes its place. */
  permissionModeSeq: Schema.Int,
  /** The git action that the running turn carries out. */
  gitAction: Schema.NullOr(GitAction),
  providerSessionId: Schema.NullOr(Schema.String),
  status: ThreadStatus,
  activeTurnId: Schema.NullOr(Schema.String),
  /** When the active turn started. */
  turnStartedAt: Schema.NullOr(Schema.String),
  /**
   * The next one is sent when a turn completes. After one that was interrupted or failed they stay, until the user
   * sends one or another turn completes.
   */
  queuedMessages: Schema.Array(QueuedMessage),
  /** No agent session is open for it. The next turn opens one again. */
  stopped: Schema.Boolean,
  createdSeq: Schema.Int,
  startedAt: Schema.String,
  updatedAt: Schema.String,
  lastSeq: Schema.Int,
  pendingApprovals: Schema.Array(PendingApproval),
});
export type ThreadState = typeof ThreadState.Type;

export const ProjectState = Schema.Struct({
  projectId: Schema.String,
  /** Normalized, and no other project's. */
  cwd: Schema.String,
  /** Branch checked out in the project folder when it was added; null for one added by a thread started in it. */
  branch: Schema.NullOr(Schema.String),
  /** Files to copy and command to run after a worktree is created for this project. */
  worktreeSetup: WorktreeSetup,
  addedSeq: Schema.Int,
  addedAt: Schema.String,
  /** Not listed, but kept for its threads and worktrees, which come back with it. */
  removed: Schema.Boolean,
});
export type ProjectState = typeof ProjectState.Type;

/** A git worktree created for a project. */
export const WorktreeState = Schema.Struct({
  worktreeId: Schema.String,
  projectId: Schema.String,
  /** Normalized. Only one that was removed can share it with another. */
  path: Schema.String,
  branch: Schema.String,
  /** The last automatic setup run for this worktree; null when none has run, and once the worktree was removed. */
  setup: Schema.NullOr(WorktreeSetupState),
  createdSeq: Schema.Int,
  createdAt: Schema.String,
  /** The folder was removed; threads kept from it are read-only. */
  removed: Schema.Boolean,
});
export type WorktreeState = typeof WorktreeState.Type;

/** When each provider's permission mode setting was last changed. */
export const AgentPermissionModeSeq = Schema.Struct({ claude: Schema.Int, antigravity: Schema.Int });
export type AgentPermissionModeSeq = typeof AgentPermissionModeSeq.Type;

/**
 * The projects, worktrees, threads and settings as they are now. The server keeps it and saves what each event
 * changes, and a client gets it as a `Snapshot`; both bring it up to date with `applyStoredEvent`. Each map is by id.
 */
export const WorkspaceState = Schema.Struct({
  lastSeq: Schema.Int,
  projects: Schema.ReadonlyMap(Schema.String, ProjectState),
  worktrees: Schema.ReadonlyMap(Schema.String, WorktreeState),
  threads: Schema.ReadonlyMap(Schema.String, ThreadState),
  settings: Settings,
  agentPermissionModeSeq: AgentPermissionModeSeq,
});
export type WorkspaceState = typeof WorkspaceState.Type;

export const emptyWorkspace: WorkspaceState = {
  lastSeq: 0,
  projects: new Map(),
  worktrees: new Map(),
  threads: new Map(),
  settings: defaultSettings,
  agentPermissionModeSeq: { claude: 0, antigravity: 0 },
};

/** The projects that are listed, in the order they were added. */
export const orderedProjects = (workspace: WorkspaceState): ReadonlyArray<ProjectState> =>
  Array.from(workspace.projects.values())
    .filter((project) => !project.removed)
    .sort((a, b) => a.addedSeq - b.addedSeq);

/** The worktree whose folder is at `path`. */
export const worktreeAt = (workspace: WorkspaceState, path: string): WorktreeState | undefined => {
  const key = normalizeCwd(path);
  return [...workspace.worktrees.values()].find((worktree) => !worktree.removed && worktree.path === key);
};

/** The project whose own folder `path` is, or which has a worktree there (`worktree`); only of those listed. */
export const placeAt = (
  workspace: WorkspaceState,
  path: string,
): { readonly project: ProjectState; readonly worktree: WorktreeState | null } | undefined => {
  const key = normalizeCwd(path);
  const listed = [...workspace.projects.values()].filter((project) => !project.removed);
  const own = listed.find((project) => project.cwd === key);
  if (own !== undefined) return { project: own, worktree: null };
  const worktree = worktreeAt(workspace, path);
  const project = listed.find(({ projectId }) => projectId === worktree?.projectId);
  return worktree !== undefined && project !== undefined ? { project, worktree } : undefined;
};

/** Enough to fill a tab or a row of the history: a first message can be a whole pasted file. */
const MAX_TITLE_CHARS = 200;

const messageTitle = ({ text, attachments }: typeof TurnStarted.Type): string | null =>
  text
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, MAX_TITLE_CHARS)
    // The first half of a character cut in two: with it, the app can't read the JSON the title is in.
    .replace(/[\uD800-\uDBFF]$/, "") ||
  attachments?.map(({ name }) => name).join(", ") ||
  null;

/** The heading that a git action's prompt, written in Markdown, begins with. */
const promptTitle = ({ text }: typeof TurnStarted.Type): string => text.split("\n", 1)[0]!.replace(/^#+\s*/, "");

/** What was said and done in a thread leaves it as it is. */
const applyToThread = (thread: ThreadState, stored: StoredEvent): ThreadState => {
  const { event, seq, at } = stored;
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
      };
    case "PermissionModeChanged":
      return {
        ...thread,
        permissionMode: event.permissionMode,
        permissionModeSeq: seq,
        updatedAt: at,
        lastSeq: seq,
      };
    case "ModelChanged":
      return {
        ...thread,
        model: event.model,
        updatedAt: at,
        lastSeq: seq,
      };
    case "EffortChanged":
      return {
        ...thread,
        effort: event.effort,
        updatedAt: at,
        lastSeq: seq,
      };
    case "TurnStarted":
      return {
        ...thread,
        status: "running",
        activeTurnId: event.turnId,
        turnStartedAt: at,
        updatedAt: at,
        lastSeq: seq,
        gitAction: event.gitAction ?? null,
        title: thread.title ?? (event.gitAction !== undefined ? promptTitle(event) : messageTitle(event)),
      };
    case "TurnSteered":
      return { ...thread, gitAction: event.gitAction ?? thread.gitAction, updatedAt: at, lastSeq: seq };
    case "MessageQueued":
      return {
        ...thread,
        updatedAt: at,
        lastSeq: seq,
        queuedMessages: [...thread.queuedMessages, event.message],
      };
    case "MessageUnqueued":
      return {
        ...thread,
        updatedAt: at,
        lastSeq: seq,
        queuedMessages: thread.queuedMessages.filter(({ messageId }) => messageId !== event.messageId),
      };
    case "ApprovalRequested": {
      const exists = thread.pendingApprovals.some((a) => a.requestId === event.requestId);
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
          ];
      return {
        ...thread,
        updatedAt: at,
        lastSeq: seq,
        pendingApprovals: nextApprovals,
      };
    }
    case "ApprovalResolved":
      return {
        ...thread,
        updatedAt: at,
        lastSeq: seq,
        pendingApprovals: thread.pendingApprovals.filter((a) => a.requestId !== event.requestId),
      };
    case "TurnCompleted":
      return {
        ...thread,
        status: "idle",
        activeTurnId: null,
        turnStartedAt: null,
        gitAction: null,
        updatedAt: at,
        lastSeq: seq,
        pendingApprovals: [],
      };
    // The server stops and resumes agent sessions on its own; the thread stays usable either way.
    case "ThreadStopped":
      return {
        ...thread,
        stopped: true,
        status: "idle",
        activeTurnId: null,
        turnStartedAt: null,
        gitAction: null,
        updatedAt: at,
        lastSeq: seq,
        pendingApprovals: [],
      };
    case "ThreadResumed":
      return {
        ...thread,
        stopped: false,
        status: "idle",
        activeTurnId: null,
        turnStartedAt: null,
        updatedAt: at,
        lastSeq: seq,
      };
    default:
      return thread;
  }
};

/** `state` after the event; the same object when the event changes nothing in it. */
export const applyStoredEvent = (state: WorkspaceState, stored: StoredEvent): WorkspaceState => {
  if (stored.seq <= state.lastSeq) return state;

  const { event, seq, at } = stored;
  if (event._tag === "ProjectAdded") {
    const { projectId, cwd, branch = null } = event;
    const previous = state.projects.get(projectId);
    if (previous?.removed === false) {
      return { ...state, lastSeq: seq };
    }
    const projects = new Map(state.projects);
    // Listed in the order they were added, one that comes back included.
    projects.delete(projectId);
    projects.set(projectId, {
      projectId,
      cwd,
      branch,
      worktreeSetup: previous?.worktreeSetup ?? defaultWorktreeSetup,
      addedSeq: seq,
      addedAt: at,
      removed: false,
    });
    return { ...state, lastSeq: seq, projects };
  }

  if (event._tag === "ProjectRemoved") {
    const existing = state.projects.get(event.projectId);
    if (existing === undefined || existing.removed) {
      return { ...state, lastSeq: seq };
    }
    const projects = new Map(state.projects);
    projects.set(event.projectId, { ...existing, removed: true });
    return { ...state, lastSeq: seq, projects };
  }

  if (event._tag === "ProjectWorktreeSetupUpdated") {
    const existing = state.projects.get(event.projectId);
    if (existing === undefined) return { ...state, lastSeq: seq };
    const projects = new Map(state.projects);
    projects.set(event.projectId, { ...existing, worktreeSetup: event.worktreeSetup });
    return { ...state, lastSeq: seq, projects };
  }

  if (event._tag === "WorktreeCreated") {
    const { worktreeId, projectId, path, branch } = event;
    const worktrees = new Map(state.worktrees);
    worktrees.set(worktreeId, {
      worktreeId,
      projectId,
      path,
      branch,
      setup: null,
      createdSeq: seq,
      createdAt: at,
      removed: false,
    });
    return { ...state, lastSeq: seq, worktrees };
  }

  if (event._tag === "WorktreeSetupStarted") {
    const existing = state.worktrees.get(event.worktreeId);
    if (existing === undefined || existing.removed) return { ...state, lastSeq: seq };
    const worktrees = new Map(state.worktrees);
    worktrees.set(event.worktreeId, {
      ...existing,
      setup: {
        status: "running",
        command: event.command,
        output: "",
        error: null,
      },
    });
    return { ...state, lastSeq: seq, worktrees };
  }

  if (event._tag === "WorktreeSetupCompleted") {
    const existing = state.worktrees.get(event.worktreeId);
    if (existing === undefined || existing.removed) return { ...state, lastSeq: seq };
    const worktrees = new Map(state.worktrees);
    worktrees.set(event.worktreeId, {
      ...existing,
      setup: {
        status: event.status,
        command: event.command,
        output: event.output,
        error: event.error,
      },
    });
    return { ...state, lastSeq: seq, worktrees };
  }

  if (event._tag === "WorktreeBranchRenamed" || event._tag === "WorktreeRemoved") {
    const existing = state.worktrees.get(event.worktreeId);
    if (existing === undefined) return { ...state, lastSeq: seq };
    const worktrees = new Map(state.worktrees);
    worktrees.set(event.worktreeId, {
      ...existing,
      // A setup's output can be long, and nobody asks for it once the folder is gone.
      ...(event._tag === "WorktreeRemoved" ? { removed: true, setup: null } : { branch: event.branch }),
    });
    return { ...state, lastSeq: seq, worktrees };
  }

  if (event._tag === "ThreadDeleted") {
    if (!state.threads.has(event.threadId)) {
      return { ...state, lastSeq: seq };
    }
    const threads = new Map(state.threads);
    threads.delete(event.threadId);
    return { ...state, lastSeq: seq, threads };
  }

  if (event._tag === "SettingsUpdated") {
    const changed = (provider: ProviderKind) =>
      event.agents?.[provider]?.permissionMode !== undefined ? seq : state.agentPermissionModeSeq[provider];
    return {
      ...state,
      lastSeq: seq,
      settings: applySettingsUpdate(state.settings, event),
      agentPermissionModeSeq: { claude: changed("claude"), antigravity: changed("antigravity") },
    };
  }

  if (event._tag === "ThreadStarted") {
    const nextThread: ThreadState = {
      threadId: event.threadId,
      projectId: event.projectId,
      worktreeId: event.worktreeId ?? null,
      title: null,
      provider: event.provider,
      cwd: event.cwd,
      model: event.model ?? null,
      effort: event.effort ?? null,
      permissionMode: event.permissionMode ?? null,
      permissionModeSeq: seq,
      gitAction: null,
      providerSessionId: null,
      status: "idle",
      activeTurnId: null,
      turnStartedAt: null,
      queuedMessages: [],
      stopped: false,
      createdSeq: seq,
      startedAt: at,
      updatedAt: at,
      lastSeq: seq,
      pendingApprovals: [],
    };
    const threads = new Map(state.threads);
    threads.set(event.threadId, nextThread);
    return { ...state, lastSeq: seq, threads };
  }

  const existing = state.threads.get(event.threadId);
  if (!existing) return state;

  const nextThread = applyToThread(existing, stored);
  // The same state, so nothing that shows the workspace draws again for each word an agent writes.
  if (nextThread === existing) return state;
  const threads = new Map(state.threads);
  threads.set(event.threadId, nextThread);
  return { ...state, lastSeq: seq, threads };
};

/** The whole workspace as of `lastSeq`, as it goes over the wire. */
export const Snapshot = Schema.TaggedStruct("Snapshot", {
  lastSeq: Schema.Int,
  projects: Schema.Array(ProjectState),
  worktrees: Schema.Array(WorktreeState),
  threads: Schema.Array(ThreadState),
  settings: Settings,
  agentPermissionModeSeq: AgentPermissionModeSeq,
});
export type Snapshot = typeof Snapshot.Type;

export const toSnapshot = (workspace: WorkspaceState): Snapshot => ({
  _tag: "Snapshot",
  lastSeq: workspace.lastSeq,
  projects: [...workspace.projects.values()],
  worktrees: [...workspace.worktrees.values()],
  threads: [...workspace.threads.values()],
  settings: workspace.settings,
  agentPermissionModeSeq: workspace.agentPermissionModeSeq,
});

export const fromSnapshot = (snapshot: Omit<Snapshot, "_tag">): WorkspaceState => ({
  lastSeq: snapshot.lastSeq,
  projects: new Map(snapshot.projects.map((project) => [project.projectId, project])),
  worktrees: new Map(snapshot.worktrees.map((worktree) => [worktree.worktreeId, worktree])),
  threads: new Map(snapshot.threads.map((thread) => [thread.threadId, thread])),
  settings: snapshot.settings,
  agentPermissionModeSeq: snapshot.agentPermissionModeSeq,
});

/**
 * What git knows of a project's remote, or its primary branch, changed on the server's own: it fetches and pulls the
 * primary branch now and then. It goes out over `/events` as it happens and is not in the log.
 */
export const GitRefsUpdated = Schema.TaggedStruct("GitRefsUpdated", {});
export type GitRefsUpdated = typeof GitRefsUpdated.Type;

/** What each message of `/events` carries. */
export const EventMessage = Schema.Union([StoredEvent, Snapshot, GitRefsUpdated]);
export type EventMessage = typeof EventMessage.Type;

// ---------------------------------------------------------------------------
// Notifications: what the app tells the user of while they look elsewhere
// ---------------------------------------------------------------------------

/** A thread as a notification or a menu names it. */
const NamedThread = {
  threadId: Schema.String,
  title: Schema.String,
  /** The project and the branch it runs in. */
  place: Schema.String,
};

/** The threads that wait for an answer of the user's, those that have waited longest first. */
export const WaitingThreads = Schema.TaggedStruct("WaitingThreads", {
  threads: Schema.Array(Schema.Struct(NamedThread)),
});
export type WaitingThreads = typeof WaitingThreads.Type;

export const NoticeKinds = ["approval", "question", "completed", "failed"] as const;
export const NoticeKind = Schema.Literals(NoticeKinds);
export type NoticeKind = typeof NoticeKind.Type;

/** Something just happened in a thread that the user may be waiting for. */
export const ThreadNotice = Schema.TaggedStruct("ThreadNotice", {
  ...NamedThread,
  kind: NoticeKind,
  /** What the agent asks for or said last, or why it failed, as plain text on one line. */
  text: Schema.String,
});
export type ThreadNotice = typeof ThreadNotice.Type;

/** What each message of `/notifications` carries. The app reads them in Swift (`Notifications.swift`). */
export const NotificationMessage = Schema.Union([WaitingThreads, ThreadNotice]);
export type NotificationMessage = typeof NotificationMessage.Type;

// ---------------------------------------------------------------------------
// Errors (the status code travels with the error)
// ---------------------------------------------------------------------------

export class ThreadNotFound extends Schema.TaggedError<ThreadNotFound>()(
  "ThreadNotFound",
  { threadId: Schema.String },
  { httpApiStatus: 404 },
) {}

/** The message was sent or removed already. */
export class QueuedMessageNotFound extends Schema.TaggedError<QueuedMessageNotFound>()(
  "QueuedMessageNotFound",
  { messageId: Schema.String },
  { httpApiStatus: 404 },
) {}

/** The event was not of a tool whose output was cut, or its thread was deleted. */
export class ToolOutputNotFound extends Schema.TaggedError<ToolOutputNotFound>()(
  "ToolOutputNotFound",
  { seq: Schema.Int },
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

/** An agent that cannot be run, most likely as it is not installed; `message` tells the user what to do. */
export class ProviderUnavailable extends Schema.TaggedError<ProviderUnavailable>()(
  "ProviderUnavailable",
  { provider: Schema.String, message: Schema.String },
  { httpApiStatus: 422 },
) {}

export class ProviderSkillsFailed extends Schema.TaggedError<ProviderSkillsFailed>()(
  "ProviderSkillsFailed",
  { provider: ProviderKind, message: Schema.String },
  { httpApiStatus: 500 },
) {}

export class AttachmentNotFound extends Schema.TaggedError<AttachmentNotFound>()(
  "AttachmentNotFound",
  { id: Schema.String },
  { httpApiStatus: 404 },
) {}

export class AttachmentTooLarge extends Schema.TaggedError<AttachmentTooLarge>()(
  "AttachmentTooLarge",
  { name: Schema.String },
  { httpApiStatus: 413 },
) {}

export class AttachmentSaveFailed extends Schema.TaggedError<AttachmentSaveFailed>()(
  "AttachmentSaveFailed",
  { name: Schema.String, message: Schema.String },
  { httpApiStatus: 500 },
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

export class NotAGitRepository extends Schema.TaggedError<NotAGitRepository>()(
  "NotAGitRepository",
  { cwd: Schema.String },
  { httpApiStatus: 422 },
) {}

export class WorktreeCreationFailed extends Schema.TaggedError<WorktreeCreationFailed>()(
  "WorktreeCreationFailed",
  { projectCwd: Schema.String, message: Schema.String },
  { httpApiStatus: 500 },
) {}

export class WorktreeNotFound extends Schema.TaggedError<WorktreeNotFound>()(
  "WorktreeNotFound",
  { path: Schema.String },
  { httpApiStatus: 404 },
) {}

export class WorktreeRemovalFailed extends Schema.TaggedError<WorktreeRemovalFailed>()(
  "WorktreeRemovalFailed",
  { path: Schema.String, message: Schema.String },
  { httpApiStatus: 500 },
) {}

/** Why a worktree is not an unused one: it has threads, or uncommitted changes or commits of its own. */
export const WorktreeUse = Schema.Literals(["threads", "changes"]);
export type WorktreeUse = typeof WorktreeUse.Type;

export class WorktreeInUse extends Schema.TaggedError<WorktreeInUse>()(
  "WorktreeInUse",
  { path: Schema.String, use: WorktreeUse },
  { httpApiStatus: 409 },
) {}

/** The thread's worktree was removed; its history stays readable but it takes no more turns. */
export class ThreadArchived extends Schema.TaggedError<ThreadArchived>()(
  "ThreadArchived",
  { threadId: Schema.String },
  { httpApiStatus: 409 },
) {}

export class InvalidSettings extends Schema.TaggedError<InvalidSettings>()(
  "InvalidSettings",
  { message: Schema.String },
  { httpApiStatus: 400 },
) {}

/** The worktree's branch has no base branch to compare with. */
export class BaseBranchNotFound extends Schema.TaggedError<BaseBranchNotFound>()(
  "BaseBranchNotFound",
  { path: Schema.String },
  { httpApiStatus: 404 },
) {}

export class InvalidGitFilePath extends Schema.TaggedError<InvalidGitFilePath>()(
  "InvalidGitFilePath",
  { path: Schema.String, file: Schema.String },
  { httpApiStatus: 400 },
) {}

export class FileNotFound extends Schema.TaggedError<FileNotFound>()(
  "FileNotFound",
  { path: Schema.String, file: Schema.String },
  { httpApiStatus: 404 },
) {}

export class FileReadFailed extends Schema.TaggedError<FileReadFailed>()(
  "FileReadFailed",
  { path: Schema.String, file: Schema.String, message: Schema.String },
  { httpApiStatus: 500 },
) {}

export class GitCommandFailed extends Schema.TaggedError<GitCommandFailed>()(
  "GitCommandFailed",
  { path: Schema.String, message: Schema.String },
  { httpApiStatus: 500 },
) {}

/** No commit is waiting to be pushed, or there is nowhere to push to. */
export class NothingToPush extends Schema.TaggedError<NothingToPush>()(
  "NothingToPush",
  { path: Schema.String },
  { httpApiStatus: 409 },
) {}

/** The remote's branch has commits that the local one doesn't. */
export class PushRejected extends Schema.TaggedError<PushRejected>()(
  "PushRejected",
  { path: Schema.String },
  { httpApiStatus: 409 },
) {}

/** The branch to merge has no commit that the other one lacks, or the worktree has no base branch. */
export class NothingToMerge extends Schema.TaggedError<NothingToMerge>()(
  "NothingToMerge",
  { path: Schema.String },
  { httpApiStatus: 409 },
) {}

/** The worktree's branch and its base branch changed the same lines. Neither was touched. */
export class MergeConflicts extends Schema.TaggedError<MergeConflicts>()(
  "MergeConflicts",
  { path: Schema.String, baseBranch: Schema.String },
  { httpApiStatus: 409 },
) {}

/** There is nothing to do for the action in the worktree as it is now. */
export class GitActionUnavailable extends Schema.TaggedError<GitActionUnavailable>()(
  "GitActionUnavailable",
  { path: Schema.String, action: GitAction },
  { httpApiStatus: 409 },
) {}

export class TerminalNotFound extends Schema.TaggedError<TerminalNotFound>()(
  "TerminalNotFound",
  { terminalId: Schema.String },
  { httpApiStatus: 404 },
) {}

export class TerminalCreationFailed extends Schema.TaggedError<TerminalCreationFailed>()(
  "TerminalCreationFailed",
  { cwd: Schema.String, message: Schema.String },
  { httpApiStatus: 500 },
) {}

/** The code was used before, is too old, or never was one. */
export class InvalidLoginCode extends Schema.TaggedError<InvalidLoginCode>()(
  "InvalidLoginCode",
  {},
  { httpApiStatus: 403 },
) {}

/** The machine the server runs on could not show or open something; `message` tells the user why. */
export class HostActionFailed extends Schema.TaggedError<HostActionFailed>()(
  "HostActionFailed",
  { message: Schema.String },
  { httpApiStatus: 500 },
) {}

// ---------------------------------------------------------------------------
// Terminal
// ---------------------------------------------------------------------------

export const TerminalStatus = Schema.Literals(["running", "exited"]);
export type TerminalStatus = typeof TerminalStatus.Type;

export const TerminalInfo = Schema.Struct({
  terminalId: Schema.String,
  cwd: Schema.String,
  shell: Schema.String,
  title: Schema.String,
  cols: Schema.Int,
  rows: Schema.Int,
  status: TerminalStatus,
  exitCode: Schema.NullOr(Schema.Int),
  createdAt: Schema.String,
});
export type TerminalInfo = typeof TerminalInfo.Type;

/** How much output a client may have read without a `Read`. */
export const TERMINAL_READ_BYTES = 64 * 1024;

export const TerminalClientMessage = Schema.Union([
  Schema.TaggedStruct("Input", { data: Schema.String }),
  Schema.TaggedStruct("Resize", { cols: Schema.Int, rows: Schema.Int }),
  /**
   * How much more output the client is done with. The server stops sending to one that has too much left to read, and
   * goes on with the end of the output once it has caught up.
   */
  Schema.TaggedStruct("Read", { bytes: Schema.Int }),
]);
export type TerminalClientMessage = typeof TerminalClientMessage.Type;

export const TerminalServerMessage = Schema.Union([
  Schema.TaggedStruct("Ready", {
    terminalId: Schema.String,
    status: TerminalStatus,
    exitCode: Schema.NullOr(Schema.Int),
    cols: Schema.Int,
    rows: Schema.Int,
  }),
  Schema.TaggedStruct("Exited", {
    exitCode: Schema.NullOr(Schema.Int),
    signal: Schema.NullOr(Schema.String),
  }),
]);
export type TerminalServerMessage = typeof TerminalServerMessage.Type;

// ---------------------------------------------------------------------------
// HTTP API (commands)
// ---------------------------------------------------------------------------

const ThreadParams = { threadId: Schema.String };
const QueuedMessageParams = { ...ThreadParams, messageId: Schema.String };
const SendErrors = [ThreadNotFound, TurnInProgress, ProviderUnavailable, ThreadArchived, AttachmentNotFound] as const;

export class ThreadsApi extends HttpApiGroup.make("threads", { topLevel: true }).add(
  HttpApiEndpoint.post("startThread", "/threads", {
    payload: Schema.Struct({
      provider: ProviderKind,
      /** A folder that is neither a project nor a worktree is added as a project. */
      cwd: Schema.String.check(Schema.makeFilter((cwd) => normalizeCwd(cwd) !== "" || "Expected a folder")),
      model: Schema.optional(Schema.String),
      effort: Schema.optional(EffortLevel),
      permissionMode: Schema.optional(PermissionMode),
      initialMessage: Schema.optional(MessageInput),
    }),
    success: Schema.Struct({ threadId: Schema.String }),
    error: [ProviderUnavailable, AttachmentNotFound],
  }),
  HttpApiEndpoint.post("sendTurn", "/threads/:threadId/turns", {
    params: ThreadParams,
    payload: MessageInput,
    success: Schema.Struct({ turnId: Schema.String }),
    error: SendErrors,
  }),
  /** Gives the running turn a message. If it is over by now, the message starts one. */
  HttpApiEndpoint.post("steerTurn", "/threads/:threadId/steer", {
    params: ThreadParams,
    payload: MessageInput,
    success: HttpApiSchema.NoContent,
    error: SendErrors,
  }),
  /** Keeps a message for when the running turn is over. If it is by now, the message starts one. */
  HttpApiEndpoint.post("queueMessage", "/threads/:threadId/queue", {
    params: ThreadParams,
    payload: MessageInput,
    success: HttpApiSchema.NoContent,
    error: SendErrors,
  }),
  /** Sends a queued message before its turn comes, as `steerTurn` does. */
  HttpApiEndpoint.post("sendQueuedMessage", "/threads/:threadId/queue/:messageId/send", {
    params: QueuedMessageParams,
    success: HttpApiSchema.NoContent,
    error: [...SendErrors, QueuedMessageNotFound],
  }),
  HttpApiEndpoint.delete("removeQueuedMessage", "/threads/:threadId/queue/:messageId", {
    params: QueuedMessageParams,
    success: HttpApiSchema.NoContent,
  }),
  /** Everything in the log about one thread after `after`, oldest first. */
  HttpApiEndpoint.get("getThreadEvents", "/threads/:threadId/events", {
    params: ThreadParams,
    query: { after: Schema.NumberFromString },
    success: Schema.Struct({ events: Schema.Array(StoredEvent) }),
  }),
  /** All that is kept of an output of which the log has a preview. `seq` is that of its ToolCompleted. */
  HttpApiEndpoint.get("getToolOutput", "/tool-outputs/:seq", {
    params: { seq: Schema.NumberFromString },
    success: ToolOutput,
    error: ToolOutputNotFound,
  }),
  HttpApiEndpoint.post("interrupt", "/threads/:threadId/interrupt", {
    params: ThreadParams,
    success: HttpApiSchema.NoContent,
    error: ThreadNotFound,
  }),
  HttpApiEndpoint.post("respondToApproval", "/threads/:threadId/approvals/:requestId", {
    params: { threadId: Schema.String, requestId: Schema.String },
    payload: Schema.Struct({
      decision: Decision,
      message: Schema.optional(Schema.String),
      optionId: Schema.optional(Schema.String),
      answers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
    }),
    success: HttpApiSchema.NoContent,
    error: [ThreadNotFound, ApprovalNotFound],
  }),
  HttpApiEndpoint.post("stopThread", "/threads/:threadId/stop", {
    params: ThreadParams,
    success: HttpApiSchema.NoContent,
    error: ThreadNotFound,
  }),
  /** Deletes the thread for good, with everything in the log about it and the files sent in it. */
  HttpApiEndpoint.delete("deleteThread", "/threads/:threadId", {
    params: ThreadParams,
    success: HttpApiSchema.NoContent,
  }),
  HttpApiEndpoint.post("resumeThread", "/threads/:threadId/resume", {
    params: ThreadParams,
    success: HttpApiSchema.NoContent,
    error: [ThreadNotFound, ThreadAlreadyActive, ProviderUnavailable, ThreadArchived],
  }),
  HttpApiEndpoint.post("setPermissionMode", "/threads/:threadId/permission-mode", {
    params: ThreadParams,
    payload: Schema.Struct({ permissionMode: PermissionMode }),
    success: HttpApiSchema.NoContent,
    error: ThreadNotFound,
  }),
  HttpApiEndpoint.post("setModel", "/threads/:threadId/model", {
    params: ThreadParams,
    payload: Schema.Struct({ model: Schema.NonEmptyString }),
    success: HttpApiSchema.NoContent,
    error: [ThreadNotFound, TurnInProgress, ThreadArchived],
  }),
  HttpApiEndpoint.post("setEffort", "/threads/:threadId/effort", {
    params: ThreadParams,
    payload: Schema.Struct({ effort: EffortLevel }),
    success: HttpApiSchema.NoContent,
    error: [ThreadNotFound, TurnInProgress, ThreadArchived],
  }),
  /** How many threads have a turn running, for the app to ask before it quits and stops them. */
  HttpApiEndpoint.get("countRunningThreads", "/threads/running", {
    success: Schema.Struct({ count: Schema.Int }),
  }),
  HttpApiEndpoint.get("health", "/health", {
    success: HttpApiSchema.NoContent,
  }),
) {}

/** A client uploads a file first, then names it in a message. `GET /attachments/:id` answers with its bytes. */
export class AttachmentsApi extends HttpApiGroup.make("attachments", { topLevel: true }).add(
  HttpApiEndpoint.post("uploadAttachment", "/attachments", {
    query: { name: Schema.NonEmptyString, mimeType: Schema.String },
    payload: Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array()),
    success: Attachment,
    error: [AttachmentTooLarge, AttachmentSaveFailed],
  }),
) {}

export const WorktreeRemoval = Schema.Struct({
  deletedThreadIds: Schema.Array(Schema.String),
  /** Whether the local branch was deleted. */
  branchDeleted: Schema.Boolean,
  /** Why deleting the branch failed; the worktree itself is removed either way. */
  branchError: Schema.optional(Schema.String),
  seq: Schema.Int,
});
export type WorktreeRemoval = typeof WorktreeRemoval.Type;

export class ProjectsApi extends HttpApiGroup.make("projects", { topLevel: true }).add(
  /** Those that are listed, for the app's settings; the UI has them from `/events`. */
  HttpApiEndpoint.get("listProjects", "/projects", {
    success: Schema.Struct({ projects: Schema.Array(ProjectState) }),
  }),
  HttpApiEndpoint.post("addProject", "/projects", {
    payload: Schema.Struct({ cwd: Schema.NonEmptyString }),
    success: Schema.Struct({ cwd: Schema.String, seq: Schema.Int }),
    error: [InvalidProjectPath, NotAGitRepository],
  }),
  HttpApiEndpoint.delete("removeProject", "/projects", {
    query: { cwd: Schema.NonEmptyString },
    success: HttpApiSchema.NoContent,
    error: [ProjectNotFound, InvalidProjectPath],
  }),
  /** Sets the files copied and command run right after a worktree is created for the project. */
  HttpApiEndpoint.put("updateProjectWorktreeSetup", "/projects/worktree-setup", {
    payload: Schema.Struct({
      cwd: Schema.NonEmptyString,
      worktreeSetup: WorktreeSetup,
    }),
    success: Schema.Struct({ worktreeSetup: WorktreeSetup, seq: Schema.Int }),
    error: [ProjectNotFound, InvalidProjectPath],
  }),
  HttpApiEndpoint.post("createWorktree", "/projects/worktrees", {
    payload: Schema.Struct({ projectCwd: Schema.NonEmptyString }),
    success: Schema.Struct({ path: Schema.String, branch: Schema.String, seq: Schema.Int }),
    error: [ProjectNotFound, InvalidProjectPath, NotAGitRepository, WorktreeCreationFailed],
  }),
  /** Runs the project's worktree setup again in an existing worktree. */
  HttpApiEndpoint.post("runWorktreeSetup", "/projects/worktrees/setup", {
    payload: Schema.Struct({ path: Schema.NonEmptyString }),
    success: HttpApiSchema.NoContent,
    error: [WorktreeNotFound],
  }),
  HttpApiEndpoint.delete("removeWorktree", "/projects/worktrees", {
    query: { path: Schema.NonEmptyString },
    success: WorktreeRemoval,
    error: [WorktreeNotFound, WorktreeRemovalFailed],
  }),
  /** Removes a worktree nothing was done in, and refuses any other. */
  HttpApiEndpoint.post("discardWorktree", "/projects/worktrees/discard", {
    payload: Schema.Struct({ path: Schema.NonEmptyString }),
    success: WorktreeRemoval,
    error: [WorktreeNotFound, WorktreeInUse, WorktreeRemovalFailed],
  }),
) {}

/** What the app's settings window reads and writes (`apps/macos`). The UI gets each change from `/events`. */
export class SettingsApi extends HttpApiGroup.make("settings", { topLevel: true }).add(
  HttpApiEndpoint.get("getSettings", "/settings", {
    success: Schema.Struct({ settings: Settings }),
  }),
  HttpApiEndpoint.put("updateSettings", "/settings", {
    payload: Schema.Struct({
      worktreeRoot: Schema.optional(Schema.NullOr(Schema.String)),
      deleteThreadsWithWorktree: Schema.optional(Schema.Boolean),
      deleteBranchWithWorktree: Schema.optional(Schema.Boolean),
      pullPrimaryBranch: Schema.optional(Schema.Boolean),
      branchNaming: Schema.optional(Schema.NullOr(ModelChoice)),
      agents: Schema.optional(AgentsSettingsPatch),
    }),
    success: Schema.Struct({ settings: Settings, seq: Schema.Int }),
    error: InvalidSettings,
  }),
) {}

export class ProvidersApi extends HttpApiGroup.make("providers", { topLevel: true }).add(
  HttpApiEndpoint.get("listProviderModels", "/providers/models", {
    success: ProviderModelsResponse,
  }),
  HttpApiEndpoint.post("refreshProviderModels", "/providers/models/refresh", {
    success: ProviderModelsResponse,
  }),
  HttpApiEndpoint.get("listProviderSkills", "/providers/:provider/skills", {
    params: { provider: ProviderKind },
    query: {
      /** The folder the skills are read for: a project can bring its own. */
      cwd: Schema.NonEmptyString,
      /** Waits for the list as it is now. Without it, one read before comes at once, however old it is. */
      current: Schema.optional(Schema.Literal("true")),
    },
    success: Schema.Struct({ skills: Schema.Array(ProviderSkill) }),
    error: ProviderSkillsFailed,
  }),
  /** Can be asked often: the server asks the agent only when it may have changed. */
  HttpApiEndpoint.get("getProviderUsage", "/providers/:provider/usage", {
    params: { provider: ProviderKind },
    success: ProviderUsage,
  }),
) {}

export class GitApi extends HttpApiGroup.make("git", { topLevel: true }).add(
  HttpApiEndpoint.get("getGitStatus", "/git/status", {
    query: { path: Schema.NonEmptyString },
    success: GitStatus,
    error: [WorktreeNotFound, NotAGitRepository, GitCommandFailed],
  }),
  HttpApiEndpoint.get("getGitDiff", "/git/diff", {
    query: {
      path: Schema.NonEmptyString,
      file: Schema.NonEmptyString,
      /** A renamed file's earlier path, so the diff is what changed in it rather than all of it. */
      origPath: Schema.optional(Schema.NonEmptyString),
      scope: GitDiffScope,
    },
    success: GitFileDiff,
    error: [WorktreeNotFound, NotAGitRepository, BaseBranchNotFound, InvalidGitFilePath, GitCommandFailed],
  }),
  HttpApiEndpoint.get("getGitBranchChanges", "/git/branch", {
    query: { path: Schema.NonEmptyString },
    success: GitBranchChanges,
    error: [WorktreeNotFound, NotAGitRepository, BaseBranchNotFound, GitCommandFailed],
  }),
  /**
   * The merged pull request that has all of a worktree's branch, which GitHub is asked for with the user's `gh`. Null
   * also where that can't tell, as without `gh` or a remote on GitHub, and for a project's own folder.
   */
  HttpApiEndpoint.get("getMergedPullRequest", "/git/merged-pull-request", {
    query: { path: Schema.NonEmptyString },
    success: Schema.Struct({ pullRequest: Schema.NullOr(MergedPullRequest) }),
    error: [WorktreeNotFound, NotAGitRepository, GitCommandFailed],
  }),
  /** Pushes the checked-out branch to the branch of the same name on its remote, and never by force. */
  HttpApiEndpoint.post("pushBranch", "/git/push", {
    payload: Schema.Struct({ path: Schema.NonEmptyString }),
    success: GitPush,
    error: [WorktreeNotFound, NotAGitRepository, NothingToPush, PushRejected, GitCommandFailed],
  }),
  /** Merges the commits of a worktree's branch into the local branch it was created from. */
  HttpApiEndpoint.post("mergeIntoBase", "/git/merge", {
    payload: Schema.Struct({ path: Schema.NonEmptyString }),
    success: GitMerge,
    error: [WorktreeNotFound, NotAGitRepository, NothingToMerge, MergeConflicts, GitCommandFailed],
  }),
  /** Merges what the local branch a worktree was created from got since into the worktree's branch. */
  HttpApiEndpoint.post("mergeFromBase", "/git/merge-from-base", {
    payload: Schema.Struct({ path: Schema.NonEmptyString }),
    success: GitMerge,
    error: [WorktreeNotFound, NotAGitRepository, NothingToMerge, MergeConflicts, GitCommandFailed],
  }),
  /**
   * Fetches each project's remote and fast-forwards its primary branch to the remote's, unless that was done a moment
   * ago, is still being done or the `pullPrimaryBranch` setting is off. Answers before it is done: what changes is told
   * over `/events` (`GitRefsUpdated`).
   */
  HttpApiEndpoint.post("pullPrimaryBranches", "/git/pull-primary", {
    success: HttpApiSchema.NoContent,
  }),
  /** Has the thread's agent carry the action out, once the running turn is over if there is one. */
  HttpApiEndpoint.post("sendGitAction", "/threads/:threadId/git-actions", {
    params: ThreadParams,
    payload: Schema.Struct({ action: GitAction }),
    success: HttpApiSchema.NoContent,
    error: [...SendErrors, WorktreeNotFound, NotAGitRepository, GitActionUnavailable, GitCommandFailed],
  }),
  /** Starts a thread that carries the action out. */
  HttpApiEndpoint.post("startGitAction", "/git/actions", {
    payload: Schema.Struct({
      path: Schema.NonEmptyString,
      action: GitAction,
      provider: ProviderKind,
      model: Schema.optional(Schema.String),
      effort: Schema.optional(EffortLevel),
    }),
    success: Schema.Struct({ threadId: Schema.String }),
    error: [WorktreeNotFound, NotAGitRepository, GitActionUnavailable, ProviderUnavailable, GitCommandFailed],
  }),
  HttpApiEndpoint.get("searchFiles", "/git/files", {
    query: { path: Schema.NonEmptyString, query: Schema.String },
    success: Schema.Struct({ entries: Schema.Array(FileEntry) }),
    error: [WorktreeNotFound, NotAGitRepository, GitCommandFailed],
  }),
  /** Every file of the worktree, tracked or not, except ignored ones. */
  HttpApiEndpoint.get("listFiles", "/git/tree", {
    query: { path: Schema.NonEmptyString },
    success: Schema.Struct({ files: Schema.Array(Schema.String) }),
    error: [WorktreeNotFound, NotAGitRepository, GitCommandFailed],
  }),
  HttpApiEndpoint.get("readFile", "/git/file", {
    query: { path: Schema.NonEmptyString, file: Schema.NonEmptyString },
    success: FileContent,
    error: [WorktreeNotFound, NotAGitRepository, InvalidGitFilePath, FileNotFound, FileReadFailed],
  }),
) {}

export class TerminalsApi extends HttpApiGroup.make("terminals", { topLevel: true }).add(
  HttpApiEndpoint.get("listTerminals", "/terminals", {
    query: { cwd: Schema.optional(Schema.NonEmptyString) },
    success: Schema.Struct({ terminals: Schema.Array(TerminalInfo) }),
  }),
  /** Starts the terminal, unless it already runs there. The caller names it, so it can ask again for the one it has. */
  HttpApiEndpoint.put("openTerminal", "/terminals/:terminalId", {
    params: { terminalId: Schema.NonEmptyString },
    payload: Schema.Struct({
      cwd: Schema.NonEmptyString,
      cols: Schema.optional(Schema.Int),
      rows: Schema.optional(Schema.Int),
    }),
    success: TerminalInfo,
    error: [WorktreeNotFound, TerminalCreationFailed],
  }),
  HttpApiEndpoint.delete("closeTerminal", "/terminals/:terminalId", {
    params: { terminalId: Schema.String },
    success: HttpApiSchema.NoContent,
    error: TerminalNotFound,
  }),
) {}

/** Where a page of the UI finds its login code: `<the UI's URL>#code=<code>`. A fragment is sent to no server. */
export const LOGIN_CODE_FRAGMENT = "#code=";

/**
 * How a page of the UI gets the token without it ever being in a URL: whoever has the token makes a code and
 * opens the UI with it, and the page trades the code, once, for the token.
 */
export class LoginApi extends HttpApiGroup.make("login", { topLevel: true }).add(
  HttpApiEndpoint.post("createLoginCode", "/login-codes", {
    success: Schema.Struct({ code: Schema.String }),
  }),
  /** The one endpoint that takes no token. */
  HttpApiEndpoint.post("login", "/login", {
    payload: Schema.Struct({ code: Schema.String }),
    success: Schema.Struct({ token: Schema.String }),
    error: InvalidLoginCode,
  }),
) {}

/** The machine the server runs on, for what a page cannot do itself. */
export class HostApi extends HttpApiGroup.make("host", { topLevel: true }).add(
  HttpApiEndpoint.get("getHost", "/host", {
    success: Schema.Struct({ homeDir: Schema.String }),
  }),
  /** Shows the system's dialog to pick a folder, and answers when it is closed: null if nothing was picked. */
  HttpApiEndpoint.post("pickDirectory", "/host/pick-directory", {
    success: Schema.Struct({ path: Schema.NullOr(Schema.String) }),
    error: HostActionFailed,
  }),
  HttpApiEndpoint.post("openInEditor", "/host/open-in-editor", {
    payload: Schema.Struct({ path: Schema.NonEmptyString }),
    success: HttpApiSchema.NoContent,
    error: HostActionFailed,
  }),
  HttpApiEndpoint.post("openInTerminal", "/host/open-in-terminal", {
    payload: Schema.Struct({ path: Schema.NonEmptyString }),
    success: HttpApiSchema.NoContent,
    error: HostActionFailed,
  }),
) {}

export class Api extends HttpApi.make("hiramake").add(
  LoginApi,
  HostApi,
  ThreadsApi,
  AttachmentsApi,
  ProjectsApi,
  SettingsApi,
  ProvidersApi,
  GitApi,
  TerminalsApi,
) {}
