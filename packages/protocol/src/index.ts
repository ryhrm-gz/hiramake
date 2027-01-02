/**
 * hiramake wire protocol, shared by the server and every client.
 *
 *   Commands: HTTP (HttpApi, schema-validated, typed client)
 *   Events:   GET /events (Server-Sent Events). The data of each is an EventMessage as JSON
 *
 * `/events` first sends a `Snapshot`, the repositories, worktrees, projects, threads and settings as they are, and then
 * every event as it happens, with a `GitRefsUpdated` when the server has pulled a main worktree or fetched a remote, a
 * `PullRequestUpdated` when GitHub tells something new of a worktree's pull request, a `TerminalsUpdated` when a
 * terminal or a run has started or ended, and a `NamingUpdated` with the threads and branches that get a name.
 * What was said and done in one thread is at `GET /threads/:threadId/events`.
 * `/events?threadId=` has one thread's events instead: those after `after`, then each as it happens.
 *
 * Every request carries the server's token (`Authorization: Bearer`), or is a GET of a path signed with it (`signPath`).
 * Only the UI's own files and `POST /login`, where a page trades a one-time code for the token, need neither.
 */
import { Schema, Struct } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import { commonT, DEFAULT_LANGUAGE, type Language as I18nLanguage, LanguageCodes } from "@hiramake/i18n";

import {
  EffortLevel,
  EffortLevels,
  GitAction,
  MergeMethod,
  ModelChoice,
  ProviderKind,
  ProviderKinds,
  UsageLine,
  UsageWindowKind,
} from "./basics";
import { Elicitation, ElicitationContent } from "./elicitation";
import {
  applyMessageToProject,
  applyProjectEvent,
  ProjectEvents,
  ProjectMessage,
  ProjectPatch,
  ProjectRole,
  ProjectState,
} from "./projects";
import { HostFolder, MobileHost, MobilePatch, MobileState, Paired, Pairing, PushAddress } from "./mobile";
import { applyPromptSettingsUpdate, defaultPromptSettings, PromptSettings, PromptSettingsPatch } from "./prompts";

export * from "./basics";
export * from "./elicitation";
export * from "./mobile";
export * from "./projects";
export * from "./prompts";
export * from "./signedPath";

// Basics

export const Language = Schema.Literals(LanguageCodes);
export type Language = I18nLanguage;

/** The level itself if the model has it, else the nearest below it, else the model's lowest; null if it has none. */
export const clampEffort = (effort: EffortLevel, supported: ReadonlyArray<EffortLevel>): EffortLevel | null =>
  EffortLevels.slice(0, EffortLevels.indexOf(effort) + 1).findLast((level) => supported.includes(level)) ??
  supported[0] ??
  null;

export const ProviderEffortLevels: Record<ProviderKind, ReadonlyArray<EffortLevel>> = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  antigravity: ["low", "medium", "high", "xhigh"],
  grok: ["low", "medium", "high", "xhigh", "max"],
};

export const ProviderModel = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.optional(Schema.String),
  resolvedModel: Schema.optional(Schema.String),
  supportedEfforts: Schema.optional(Schema.Array(EffortLevel)),
});
export type ProviderModel = typeof ProviderModel.Type;

/** The provider's own id for one of its modes, such as `acceptEdits` of Claude's. Each has a `default`. */
export const PermissionMode = Schema.NonEmptyString;
export type PermissionMode = typeof PermissionMode.Type;

/** Antigravity has this as a flag to start with, and does not list it among its modes. */
export const SKIP_PERMISSIONS: PermissionMode = "--dangerously-skip-permissions";

/** A mode as the provider presents it. */
export const ProviderPermissionMode = Schema.Struct({
  id: PermissionMode,
  name: Schema.String,
  description: Schema.optional(Schema.String),
});
export type ProviderPermissionMode = typeof ProviderPermissionMode.Type;

export const ProviderCatalogEntry = Schema.Struct({
  provider: ProviderKind,
  permissionModes: Schema.Array(ProviderPermissionMode),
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
  /** It comes with the agent, rather than from the user, the repository or a plugin. */
  builtin: Schema.Boolean,
});
export type ProviderSkill = typeof ProviderSkill.Type;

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

/** The command of an agent, which the user installed. */
export const AgentCli = Schema.Struct({
  provider: ProviderKind,
  /** Null if it is not installed, or does not tell. */
  version: Schema.NullOr(Schema.String),
  /** Newer version available to update to, or null if up to date or unknown. */
  availableUpdate: Schema.NullOr(Schema.String),
  /** Why there is no version. */
  error: Schema.NullOr(Schema.String),
});
export type AgentCli = typeof AgentCli.Type;

/** How the update of an agent's command went. It is the command itself that finds the newest version and installs it. */
export const AgentCliUpdate = Schema.Struct({
  /** The version before, or null if it did not tell. */
  from: Schema.NullOr(Schema.String),
  cli: AgentCli,
  /** The last lines of what the command said, such as that it is the newest, or how else to update it. */
  output: Schema.String,
});
export type AgentCliUpdate = typeof AgentCliUpdate.Type;

/** The app reads it in Swift (`Usage.swift`). */
export const ProviderUsage = Schema.Struct({
  /** Empty if the agent is not installed, or if the user pays for it without such limits, as with an API key. */
  windows: Schema.Array(UsageWindow),
  /** Why it could not be read just now. `windows` are then those that were read last. */
  error: Schema.NullOr(Schema.String),
});
export type ProviderUsage = typeof ProviderUsage.Type;

/** That the user wants a thread to stop before their plan is used up, and how far that is. */
export const UsageStop = Schema.Struct({
  /** One for each window at most. The first that is reached stops the thread. Empty when the plan itself ran out. */
  lines: Schema.Array(UsageLine),
  /** The thread goes on by itself once the window that stopped it starts over. */
  resume: Schema.Boolean,
  /**
   * The line that was reached, or `remaining: 0` when the provider refused a turn because the plan was used up.
   * For a proactive line (`remaining > 0`), the agent has `USAGE_STOP_GRACE_MINUTES` to leave its work in order, and
   * the thread is stopped once no turn runs in it. Null until then.
   */
  reached: Schema.NullOr(
    Schema.Struct({
      /** Null when the provider did not name which window ran out. */
      window: Schema.NullOr(UsageWindowKind),
      /** 0 when the provider refused a turn because the plan ran out; 1..99 for a proactive stop-at line. */
      remaining: Schema.Int.check(
        Schema.makeFilter((percent) => (percent >= 0 && percent <= 99) || "Expected a percentage from 0 to 99"),
      ),
      /** When the window starts over, if the agent tells. */
      resetsAt: Schema.NullOr(Schema.String),
      at: Schema.String,
    }),
  ),
});
export type UsageStop = typeof UsageStop.Type;

/** That a turn was refused because the user's plan ran out. */
export const UsageLimitHit = Schema.Struct({
  /** Null when the provider did not name which window ran out. */
  window: Schema.NullOr(UsageWindowKind),
  /** When the window starts over, if known. */
  resetsAt: Schema.NullOr(Schema.String),
});
export type UsageLimitHit = typeof UsageLimitHit.Type;

/** How long an agent has to leave its work in order before the server ends its turn. */
export const USAGE_STOP_GRACE_MINUTES = 3;

/** Why the server wrote to an agent in the user's place, on account of the thread's `UsageStop`. */
export const UsageNote = Schema.Union([
  /** The agent is to leave its work in order and end its turn. */
  Schema.TaggedStruct("Reached", { ...UsageLine.fields, resetsAt: Schema.NullOr(Schema.String) }),
  /** The window started over, and the agent is to go on. */
  Schema.TaggedStruct("Reset", { window: Schema.NullOr(UsageWindowKind) }),
  /** The user has the agent go on all the same. */
  Schema.TaggedStruct("Continued", {}),
]);
export type UsageNote = typeof UsageNote.Type;

/**
 * What is used of a window by the model of a thread. A plan can have limits for some models only, which it names by a
 * part of their names (`Opus`, `Claude and GPT`); of those that count for the model, it is the one with the least left.
 * Without one that is known to count, it is so of all. Undefined if the plan has no such window.
 */
export const usageWindowFor = (
  windows: ReadonlyArray<UsageWindow>,
  kind: UsageWindowKind,
  model: string | null,
): UsageWindow | undefined => {
  const ofKind = windows.filter((window) => window.kind === kind);
  const name = model?.toLowerCase() ?? "";
  const counting = ofKind.filter(
    ({ models }) =>
      models === null ||
      models
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .some((word) => word !== "" && word !== "and" && name.includes(word)),
  );
  return (counting.length > 0 ? counting : ofKind).toSorted((a, b) => b.usedPercent - a.usedPercent)[0];
};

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

/** The path without a slash at its end, or "" for a blank one. A folder's name can end in a space or a backslash. */
export const normalizeCwd = (cwd: string): string => {
  if (cwd.trim() === "") return "";
  return cwd.replace(/\/+$/, "") || "/";
};

// Skills

/**
 * The skill a message starts with, and the text after it, or null without one. Agents run a skill only at the start.
 * A second slash makes it a path. The composer reads the same form (`PromptText.swift`).
 */
export const parseSkill = (text: string): { readonly name: string; readonly rest: string } | null => {
  const match = /^\s*\/([^\s/／]+)(?=\s|$)/.exec(text);
  return match === null ? null : { name: match[1]!, rest: text.slice(match[0].length) };
};

// Mentions

/** The text with what `mention` finds in it as a part of its own, in order. */
const splitMentions = <A>(
  text: string,
  mention: RegExp,
  toPart: (match: RegExpExecArray) => A,
): ReadonlyArray<string | A> => {
  const parts: Array<string | A> = [];
  let end = 0;
  for (const match of text.matchAll(mention)) {
    if (match.index > end) parts.push(text.slice(end, match.index));
    parts.push(toPart(match));
    end = match.index + match[0].length;
  }
  if (end < text.length) parts.push(text.slice(end));
  return parts;
};

// Model mentions

/** A model that a message names, for the agent to have it do a part of the work. */
export const ModelMention = Schema.Struct({ provider: ProviderKind, model: Schema.String });
export type ModelMention = typeof ModelMention.Type;

/** How a message names a model. The composer writes and reads the same form (`PromptText.swift`). */
export const formatModelMention = ({ provider, model }: ModelMention): string => `@model:${provider}/${model}`;

/** What is written right after one, such as a comma, is not of it. */
const MODEL_MENTION = new RegExp(String.raw`(?<=^|\s)@model:(${ProviderKinds.join("|")})/([\w.:/\[\]-]*[\w\]])`, "g");

/** A message's text with the models it names, in order. */
export const splitModelMentions = (text: string): ReadonlyArray<string | ModelMention> =>
  splitMentions(text, MODEL_MENTION, (match) => ({ provider: match[1] as ProviderKind, model: match[2]! }));

/** Whether a message can name the model: its id has only what a mention can have. */
export const isMentionable = (model: ModelMention): boolean => {
  const [part] = splitModelMentions(formatModelMention(model));
  return typeof part === "object" && part.model === model.model;
};

/** The models a message names, once each. */
export const parseModelMentions = (text: string): ReadonlyArray<ModelMention> => {
  const mentions = splitModelMentions(text).filter((part) => typeof part !== "string");
  return [...new Map(mentions.map((mention) => [formatModelMention(mention), mention])).values()];
};

// Thread mentions

/** How a message names a thread. The composer writes and reads the same form (`PromptText.swift`). */
export const formatThreadMention = (threadId: string): string => `@thread:${threadId}`;

/** What is written right after one, such as a comma, is not of it. */
const THREAD_MENTION = /(?<=^|\s)@thread:([\w-]*\w)/g;

/** A message's text with the threads it names (`threadId`), in order. */
export const splitThreadMentions = (text: string): ReadonlyArray<string | { readonly threadId: string }> =>
  splitMentions(text, THREAD_MENTION, (match) => ({ threadId: match[1]! }));

/** The ids of the threads a text names, also as the source of a quote, once each. */
export const parseThreadMentions = (text: string): ReadonlyArray<string> => [
  ...new Set(splitThreadMentions(text).flatMap((part) => (typeof part === "string" ? [] : [part.threadId]))),
];

/** A reply that is forwarded to another thread, as the passage to quote there: the thread it is from, then the reply. */
export const formatForwardedReply = (threadId: string, reply: string): string =>
  `${formatThreadMention(threadId)}\n${reply.trim()}`;

/** The thread that a quoted passage is a reply of, and the reply; null for any other passage. */
export const parseForwardedReply = (passage: string): { readonly threadId: string; readonly reply: string } | null => {
  const [, threadId, reply] = /^@thread:([\w-]*\w)\n([^]*)$/.exec(passage) ?? [];
  return threadId === undefined || reply === undefined ? null : { threadId, reply };
};

// Terminal mentions

/**
 * What a message calls a terminal: by its id, or a run command by its own, as each start of it has another terminal.
 * Those are one of a kind in a worktree.
 */
export const terminalNameOf = ({
  terminalId,
  run,
}: {
  readonly terminalId: string;
  readonly run: { readonly runId: string } | null;
}): string => (run === null ? terminalId : `run-${run.runId}`);

/** How a message names a terminal. The composer writes and reads the same form (`PromptText.swift`). */
export const formatTerminalMention = (name: string): string => `@terminal:${name}`;

/** What is written right after one, such as a comma, is not of it. */
const TERMINAL_MENTION = /(?<=^|\s)@terminal:([\w-]*\w)/g;

/** A message's text with the terminals it names (`terminal`), in order. */
export const splitTerminalMentions = (text: string): ReadonlyArray<string | { readonly terminal: string }> =>
  splitMentions(text, TERMINAL_MENTION, (match) => ({ terminal: match[1]! }));

/** The names of the terminals in a text, also of those that a quote is from, once each. */
export const parseTerminalMentions = (text: string): ReadonlyArray<string> => [
  ...new Set(splitTerminalMentions(text).flatMap((part) => (typeof part === "string" ? [] : [part.terminal]))),
];

/** What was selected in a terminal, as the passage to quote: the terminal, then the text without the blank lines around it. */
export const formatTerminalPassage = (terminal: string, text: string): string =>
  `${formatTerminalMention(terminal)}\n${text.replace(/^(?:[^\S\n]*\n)+|\s+$/g, "")}`;

/** The terminal that a quoted passage was selected in, and its text; null for any other passage. */
export const parseTerminalPassage = (passage: string): { readonly terminal: string; readonly text: string } | null => {
  const [, terminal, text] = /^@terminal:([\w-]*\w)\n([^]*)$/.exec(passage) ?? [];
  return terminal === undefined || text === undefined ? null : { terminal, text };
};

const mentionLabels = commonT(DEFAULT_LANGUAGE);

/**
 * The text where it is only shown in a line: a model by its id, and a thread or a terminal without its own, which says
 * nothing. The source of a forwarded reply, or of what was selected in a terminal, is left out.
 */
export const shortenMentions = (
  text: string,
  labels: { readonly thread: string; readonly terminal: string } = {
    thread: mentionLabels("common.thread"),
    terminal: mentionLabels("common.toolTerminal"),
  },
): string =>
  splitModelMentions(
    text
      .replace(/^> @(?:thread|terminal):[\w-]*\w\n/gm, "")
      .replace(THREAD_MENTION, labels.thread)
      .replace(TERMINAL_MENTION, labels.terminal),
  )
    .map((part) => (typeof part === "string" ? part : `@${part.model}`))
    .join("");

// File mentions

/**
 * The paths a message mentions, in order and once each. A mention is `@path`, relative to the thread's folder and
 * quoted when the path has whitespace. A folder ends in `/`. It starts the text or follows whitespace, and Claude Code
 * reads this form itself.
 */
export const parseFileMentions = (text: string): ReadonlyArray<string> => {
  const paths = new Set<string>();
  const others = [MODEL_MENTION, THREAD_MENTION, TERMINAL_MENTION];
  const rest = others.reduce((left, mention) => left.replace(mention, ""), text);
  for (const match of rest.matchAll(/(?<=^|\s)@(?:"([^"\n]+)"|([^\s"]+))/g)) {
    paths.add((match[1] ?? match[2])!);
  }
  return [...paths];
};

// Quotes

/** How a message quotes what it comments on: as in Markdown, with a blank line between it and what is around it. */
export const formatQuote = (passage: string): string =>
  passage
    // All that a regular expression takes for the end of a line, or what comes after it would not be in the quote.
    .split(/\r\n|[\n\r\u2028\u2029]/)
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

/** What the writer of a message says themself, without what they quote: an agent or a program may have written that. */
export const unquotedText = (text: string): string =>
  parseQuotes(text)
    .flatMap(({ quoted, text }) => (quoted ? [] : [text]))
    .join("\n");

// Attachments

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

// Normalized events (provider-independent)

/** What a thread is to the project it works for. */
export const ThreadProject = Schema.Struct({
  projectId: Schema.String,
  role: ProjectRole,
  /** The version of the project's goal, instructions and repositories that the agent was told last (`briefVersion`). */
  brief: Schema.Int,
});
export type ThreadProject = typeof ThreadProject.Type;

export const ThreadStarted = Schema.TaggedStruct("ThreadStarted", {
  threadId: Schema.String,
  /** Null for the lead of a project, which runs in the project's folder. */
  repositoryId: Schema.NullOr(Schema.String),
  /** The worktree it runs in; without one it runs in the repository's own folder. */
  worktreeId: Schema.optional(Schema.String),
  provider: ProviderKind,
  cwd: Schema.String,
  model: Schema.optional(Schema.String),
  effort: Schema.optional(EffortLevel),
  permissionMode: Schema.optional(PermissionMode),
  /** The thread whose agent handed a part of its work to this one. */
  delegatedBy: Schema.optional(Schema.String),
  /** The project it is started for, with the version of what its agent is told of that at the start. */
  project: Schema.optional(ThreadProject),
});
export const SessionReady = Schema.TaggedStruct("SessionReady", {
  threadId: Schema.String,
  model: Schema.String,
  providerSessionId: Schema.String,
  effort: Schema.optional(EffortLevel),
  permissionMode: Schema.optional(PermissionMode),
});
/** The thread whose agent sent a message with `hrmk`, in the user's place. */
const FromThread = Schema.String;
/** The name of the app whose agent sent a message for the user, over MCP. */
const FromApp = Schema.String;

/** A thread that an agent has do a part of its work, with a model that the user named (`ModelMention`). */
export const Delegate = Schema.Struct({
  threadId: Schema.String,
  /** What it is to do, in a few words. */
  title: Schema.String,
  provider: ProviderKind,
  /** As it was asked for; null for the provider's default. */
  model: Schema.NullOr(Schema.String),
});
export type Delegate = typeof Delegate.Type;

/** The message that is the last word of a delegate, or why it failed. The server sends it, and nobody wrote it to the agent. */
export const DelegateReport = Schema.Struct({
  ...Delegate.fields,
  status: Schema.Literals(["completed", "error"]),
});
export type DelegateReport = typeof DelegateReport.Type;

/** `delegate` went to work for the thread's agent, for the first time or once more. */
export const DelegateStarted = Schema.TaggedStruct("DelegateStarted", {
  threadId: Schema.String,
  delegate: Delegate,
});
/** The delegate is done. Unless it was interrupted, its report follows. */
export const DelegateEnded = Schema.TaggedStruct("DelegateEnded", {
  threadId: Schema.String,
  delegateId: Schema.String,
  status: Schema.Literals(["completed", "error", "interrupted"]),
});

export const TurnStarted = Schema.TaggedStruct("TurnStarted", {
  threadId: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  attachments: Schema.optional(Schema.Array(Attachment)),
  /** The git action whose prompt the text is. */
  gitAction: Schema.optional(GitAction),
  fromThread: Schema.optional(FromThread),
  fromApp: Schema.optional(FromApp),
  /** The text is what this delegate reports. */
  report: Schema.optional(DelegateReport),
  /** There is no text: the server tells the agent this. */
  usage: Schema.optional(UsageNote),
  /** The server writes this to an agent of a project. */
  project: Schema.optional(ProjectMessage),
  /** The agent was also told what changed in its project's goal, instructions or repositories, up to this version. */
  brief: Schema.optional(Schema.Int),
});
/** The user sent a message while the turn ran, and the agent takes it in as it goes on. */
export const TurnSteered = Schema.TaggedStruct("TurnSteered", {
  threadId: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  attachments: Schema.optional(Schema.Array(Attachment)),
  gitAction: Schema.optional(GitAction),
  fromThread: Schema.optional(FromThread),
  fromApp: Schema.optional(FromApp),
  report: Schema.optional(DelegateReport),
  usage: Schema.optional(UsageNote),
  project: Schema.optional(ProjectMessage),
  brief: Schema.optional(Schema.Int),
});

/** The thread is to stop at other lines than before, or at none, or is to go on by itself or not. */
export const UsageStopChanged = Schema.TaggedStruct("UsageStopChanged", {
  threadId: Schema.String,
  stop: Schema.NullOr(UsageStop),
});

/** A message that waits for the running turn to be over, and then starts one of its own. */
export const QueuedMessage = Schema.Struct({
  messageId: Schema.String,
  text: Schema.String,
  attachments: Schema.Array(Attachment),
  gitAction: Schema.optional(GitAction),
  fromThread: Schema.optional(FromThread),
  fromApp: Schema.optional(FromApp),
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
/** The agent had a subagent go on that was done. `toolUseId` is the call it was started with, which completes again. */
export const SubagentResumed = Schema.TaggedStruct("SubagentResumed", {
  threadId: Schema.String,
  turnId: Schema.String,
  toolUseId: Schema.String,
});
export const ApprovalRequested = Schema.TaggedStruct("ApprovalRequested", {
  threadId: Schema.String,
  requestId: Schema.String,
  toolName: Schema.String,
  input: Schema.Unknown,
  reason: Schema.optional(Schema.String),
  options: Schema.optional(Schema.Array(ApprovalOption)),
  /** An MCP server asks this, and not the agent whether it may use a tool. `toolName` is then the MCP server's. */
  elicitation: Schema.optional(Elicitation),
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
  /** Present when the turn failed because the user's plan ran out. */
  usageLimit: Schema.optional(UsageLimitHit),
});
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

/** A file that differs between two moments, such as since the branch left its base branch, or during a turn. */
export const GitBranchFile = Schema.Struct({
  path: Schema.String,
  origPath: Schema.NullOr(Schema.String),
  kind: GitFileChangeKind,
  additions: Schema.NullOr(Schema.Int),
  deletions: Schema.NullOr(Schema.Int),
  binary: Schema.Boolean,
});
export type GitBranchFile = typeof GitBranchFile.Type;

/** The most files that a `TurnFilesChanged` names. */
export const MAX_TURN_FILES = 100;

/**
 * What a turn that is over changed in its thread's folder, by anyone meanwhile: the files that differ between the
 * checkpoints of its start and its end. There is none for a turn that changed nothing, or outside a repository.
 */
export const TurnFilesChanged = Schema.TaggedStruct("TurnFilesChanged", {
  threadId: Schema.String,
  turnId: Schema.String,
  files: Schema.Int,
  additions: Schema.Int,
  deletions: Schema.Int,
  /** The files by their paths, or the first `MAX_TURN_FILES` of them. Turns from before the log had them have none. */
  list: Schema.optional(Schema.Array(GitBranchFile)),
});
export const UnavailableMcpServer = Schema.Struct({
  name: Schema.String,
  /** It only waits for the user to sign in. */
  needsSignIn: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});
export type UnavailableMcpServer = typeof UnavailableMcpServer.Type;

export const ProviderError = Schema.TaggedStruct("ProviderError", {
  threadId: Schema.String,
  message: Schema.String,
  /** It kept the next message in the queue from being sent, which stays there. */
  unsent: Schema.optional(Schema.Literal(true)),
});
/** The agent has to do without these MCP servers of the user's. A thread is told once of each. */
export const McpServersUnavailable = Schema.TaggedStruct("McpServersUnavailable", {
  threadId: Schema.String,
  servers: Schema.NonEmptyArray(UnavailableMcpServer),
});
/**
 * The thread is back at before the turn `turnId`: that turn's first message and all that came after it in the thread are
 * no longer in the log. Its agent goes on in a new session, with what the log still has of the conversation.
 */
export const ThreadRewound = Schema.TaggedStruct("ThreadRewound", {
  threadId: Schema.String,
  turnId: Schema.String,
});
export const ThreadStopped = Schema.TaggedStruct("ThreadStopped", {
  threadId: Schema.String,
});
export const ThreadResumed = Schema.TaggedStruct("ThreadResumed", {
  threadId: Schema.String,
});
/** The user has seen how the thread's last turn ended. */
export const ThreadRead = Schema.TaggedStruct("ThreadRead", {
  threadId: Schema.String,
});
/** The thread got a title of its own, in place of its first message. */
export const ThreadRenamed = Schema.TaggedStruct("ThreadRenamed", {
  threadId: Schema.String,
  title: Schema.String,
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

/** How much of what an agent can keep in mind of a thread is taken, in tokens. */
export const ContextUsage = Schema.Struct({
  usedTokens: Schema.Int,
  /** Where the agent compacts the conversation, if it says so, and else all that the model takes. */
  maxTokens: Schema.Int,
  /** Whether the conversation is compacted by itself at `maxTokens`. Null for an agent that does not say when it does. */
  autoCompact: Schema.NullOr(Schema.Boolean),
  /** What `usedTokens` is made up of; null for an agent that only tells the total. */
  parts: Schema.NullOr(
    Schema.Struct({
      /** The calls of tools and what they gave back. */
      tools: Schema.Int,
      conversation: Schema.Int,
      /** The system prompt, and what tells the agent of its tools and subagents. */
      system: Schema.Int,
      /** Memory files, such as CLAUDE.md, and the list of skills. */
      memory: Schema.Int,
    }),
  ),
});
export type ContextUsage = typeof ContextUsage.Type;

/** Takes the place of the one before, which is then no longer in the log. */
export const ContextUpdated = Schema.TaggedStruct("ContextUpdated", {
  threadId: Schema.String,
  context: ContextUsage,
});
/** The agent goes on with a summary in place of the conversation so far. */
export const ContextCompacted = Schema.TaggedStruct("ContextCompacted", {
  threadId: Schema.String,
  beforeTokens: Schema.Int,
  /** Null if the agent does not say. */
  afterTokens: Schema.NullOr(Schema.Int),
});
/** The message that has an agent compact the conversation. Each takes it as a command. */
export const COMPACT_COMMAND = "/compact";

/** One of a repository's run commands, which the user starts and stops, as a development server. */
export const RunCommand = Schema.Struct({
  /** Stays the same when the rest is changed. */
  runId: Schema.NonEmptyString,
  /** Empty for one that goes by its command. */
  name: Schema.String,
  /** Empty while there is none yet, which can't be started. */
  command: Schema.String,
});
export type RunCommand = typeof RunCommand.Type;

/** What the user calls a run command. */
export const RunName = Schema.Struct({ runId: Schema.String, name: Schema.String });
export type RunName = typeof RunName.Type;

export const runNameOf = ({ runId, name, command }: RunCommand): RunName => ({
  runId,
  name: name.trim() || (command.trim().split("\n")[0] ?? ""),
});

/** The shell commands of a repository, each of which may have many lines. Empty for none. */
export const RepositoryCommands = Schema.Struct({
  /** Run in a worktree right after it is created. */
  setup: Schema.String,
  /** Each run in a worktree or the repository's folder when the user starts it, in the order they are shown. */
  runs: Schema.Array(RunCommand),
  /** Run in a worktree right before it is removed. */
  teardown: Schema.String,
});
export type RepositoryCommands = typeof RepositoryCommands.Type;

export const defaultRepositoryCommands: RepositoryCommands = { setup: "", runs: [], teardown: "" };

export const WorktreeSetupStatus = Schema.Literals(["running", "completed", "failed"]);

/** The last setup run of a worktree: what ran, and how it ended. */
export const WorktreeSetupState = Schema.Struct({
  status: WorktreeSetupStatus,
  command: Schema.String,
  output: Schema.String,
  error: Schema.NullOr(Schema.String),
});
export type WorktreeSetupState = typeof WorktreeSetupState.Type;

/** A folder was added as a repository. One that was removed before comes back under the id it had, with all it had. */
export const RepositoryAdded = Schema.TaggedStruct("RepositoryAdded", {
  repositoryId: Schema.String,
  cwd: Schema.String,
  /** Branch checked out in the repository folder when it was added. */
  branch: Schema.optional(Schema.String),
});
/** The repository is no longer listed, and neither are its worktrees and threads. Nothing of them is deleted. */
export const RepositoryRemoved = Schema.TaggedStruct("RepositoryRemoved", {
  repositoryId: Schema.String,
});
/** Another branch was checked out in the repository's folder; null for a detached HEAD. */
export const RepositoryBranchChanged = Schema.TaggedStruct("RepositoryBranchChanged", {
  repositoryId: Schema.String,
  branch: Schema.NullOr(Schema.String),
});
/** The user gave the repository a name, or with null took it back. */
export const RepositoryRenamed = Schema.TaggedStruct("RepositoryRenamed", {
  repositoryId: Schema.String,
  name: Schema.NullOr(Schema.String),
});
/** The commands of the repository were changed. */
export const RepositoryCommandsUpdated = Schema.TaggedStruct("RepositoryCommandsUpdated", {
  repositoryId: Schema.String,
  commands: RepositoryCommands,
});
/**
 * What stands for the repository in the sidebar: one character, which is mostly an emoji, or a small PNG as a data URL.
 * Null is the folder that a repository has by itself.
 */
export const RepositoryIcon = Schema.NullOr(Schema.String);
export type RepositoryIcon = typeof RepositoryIcon.Type;

/** The user picked another icon for the repository. */
export const RepositoryIconChanged = Schema.TaggedStruct("RepositoryIconChanged", {
  repositoryId: Schema.String,
  icon: RepositoryIcon,
});

/** A git worktree created for a repository. */
export const WorktreeCreated = Schema.TaggedStruct("WorktreeCreated", {
  worktreeId: Schema.String,
  repositoryId: Schema.String,
  path: Schema.String,
  branch: Schema.String,
  /** What it is for, if whoever created it said so. */
  title: Schema.optional(Schema.String),
});
/** The server began running the repository's worktree setup in this worktree. */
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
  path.split("/").at(-1) === branch;
/**
 * A worktree's folder was removed. Its threads stay, read-only, unless the
 * `deleteThreadsWithWorktree` setting is on, which removes them too (ThreadDeleted).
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

const defaultAgentSettings: Omit<AgentSettings, "permissionMode"> = {
  defaultModel: null,
  defaultEffort: null,
  visibleModels: null,
};

export const AgentSettingsMap = Schema.Struct({
  claude: AgentSettings,
  antigravity: AgentSettings,
  grok: AgentSettings,
});

const AgentSettingsPatch = Schema.Struct({
  permissionMode: Schema.optional(PermissionMode),
  defaultModel: Schema.optional(Schema.NullOr(Schema.String)),
  defaultEffort: Schema.optional(Schema.NullOr(EffortLevel)),
  visibleModels: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
});
export type AgentSettingsPatch = typeof AgentSettingsPatch.Type;

const AgentsSettingsPatch = Schema.Struct({
  claude: Schema.optional(AgentSettingsPatch),
  antigravity: Schema.optional(AgentSettingsPatch),
  grok: Schema.optional(AgentSettingsPatch),
});

/** How much a thread that another app starts may do without asking. Each agent has a mode for it. */
export const McpPermissionMode = Schema.Literals(["auto", "acceptEdits", "bypassPermissions"]);
export type McpPermissionMode = typeof McpPermissionMode.Type;

/** When a worktree whose pull request is merged is removed by itself. */
export const AutoDeleteWorktree = Schema.Literals(["off", "onLeave", "after24Hours", "after7Days"]);
export type AutoDeleteWorktree = typeof AutoDeleteWorktree.Type;

/**
 * A change to app settings: only the fields present change.
 * `worktreeRoot: null` means the server default.
 */
export const SettingsUpdated = Schema.TaggedStruct("SettingsUpdated", {
  worktreeRoot: Schema.optional(Schema.NullOr(Schema.String)),
  autoDeleteWorktree: Schema.optional(AutoDeleteWorktree),
  deleteThreadsWithWorktree: Schema.optional(Schema.Boolean),
  deleteBranchWithWorktree: Schema.optional(Schema.Boolean),
  pullMainWorktree: Schema.optional(Schema.Boolean),
  coAuthor: Schema.optional(Schema.Boolean),
  branchPrefix: Schema.optional(Schema.String),
  naming: Schema.optional(Schema.NullOr(ModelChoice)),
  prompts: Schema.optional(PromptSettingsPatch),
  agents: Schema.optional(AgentsSettingsPatch),
  mcpPermissionMode: Schema.optional(McpPermissionMode),
  autoResumeOnUsageReset: Schema.optional(Schema.Boolean),
});

export const Settings = Schema.Struct({
  worktreeRoot: Schema.NullOr(Schema.String),
  autoDeleteWorktree: AutoDeleteWorktree,
  deleteThreadsWithWorktree: Schema.Boolean,
  /** Force-deletes the worktree's local branch, unmerged commits included. */
  deleteBranchWithWorktree: Schema.Boolean,
  /**
   * Fast-forwards the branch checked out in each repository's main worktree to the remote's now and then, unless it has
   * changes of its own.
   */
  pullMainWorktree: Schema.Boolean,
  /** Whether the commits an agent makes in a new thread name hiramake as their co-author. Without it they name none. */
  coAuthor: Schema.Boolean,
  /** Put before the name that a worktree's branch gets after the first prompt. It ends with a slash, or is empty for none. */
  branchPrefix: Schema.String,
  /**
   * Names threads, worktrees and their branches after the first prompt sent in them; null leaves it to the thread's own
   * model.
   */
  naming: Schema.NullOr(ModelChoice),
  /** What agents are asked for the git actions, and for titles and branch names. */
  prompts: PromptSettings,
  agents: AgentSettingsMap,
  /** The mode of the threads that other apps start over MCP, in place of the agent's own. */
  mcpPermissionMode: McpPermissionMode,
  /** Automatically resumes threads and projects paused by a provider usage limit once the limit resets. */
  autoResumeOnUsageReset: Schema.Boolean,
});
export type Settings = typeof Settings.Type;

export const defaultSettings: Settings = {
  worktreeRoot: null,
  autoDeleteWorktree: "off",
  deleteThreadsWithWorktree: false,
  deleteBranchWithWorktree: true,
  pullMainWorktree: true,
  coAuthor: false,
  branchPrefix: "hiramake/",
  naming: null,
  prompts: defaultPromptSettings,
  agents: {
    // Each agent goes on without asking.
    claude: { permissionMode: "bypassPermissions", ...defaultAgentSettings },
    antigravity: { permissionMode: SKIP_PERMISSIONS, ...defaultAgentSettings },
    grok: { permissionMode: "bypassPermissions", ...defaultAgentSettings },
  },
  mcpPermissionMode: "auto",
  autoResumeOnUsageReset: false,
};

export type SettingsPatch = Omit<typeof SettingsUpdated.Type, "_tag">;

const applyAgentSettingsUpdate = (settings: AgentSettings, update: AgentSettingsPatch | undefined): AgentSettings =>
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
  autoDeleteWorktree: update.autoDeleteWorktree ?? settings.autoDeleteWorktree,
  deleteThreadsWithWorktree: update.deleteThreadsWithWorktree ?? settings.deleteThreadsWithWorktree,
  deleteBranchWithWorktree: update.deleteBranchWithWorktree ?? settings.deleteBranchWithWorktree,
  pullMainWorktree: update.pullMainWorktree ?? settings.pullMainWorktree,
  coAuthor: update.coAuthor ?? settings.coAuthor,
  branchPrefix: update.branchPrefix ?? settings.branchPrefix,
  naming: update.naming !== undefined ? update.naming : settings.naming,
  prompts: applyPromptSettingsUpdate(settings.prompts, update.prompts),
  agents: {
    claude: applyAgentSettingsUpdate(settings.agents.claude, update.agents?.claude),
    antigravity: applyAgentSettingsUpdate(settings.agents.antigravity, update.agents?.antigravity),
    grok: applyAgentSettingsUpdate(settings.agents.grok, update.agents?.grok),
  },
  mcpPermissionMode: update.mcpPermissionMode ?? settings.mcpPermissionMode,
  autoResumeOnUsageReset: update.autoResumeOnUsageReset ?? settings.autoResumeOnUsageReset,
});

// Git status & diff

/**
 * What a file of the working tree is compared with: the last commit, whatever is staged of it, nothing, for a file that
 * git does not know yet, or the commit where its branch left the base branch.
 */
export const GitDiffScope = Schema.Literals(["uncommitted", "untracked", "branch"]);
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
  /** The branch a worktree was created from; null when unknown or gone, and for a repository's own folder. */
  baseBranch: Schema.NullOr(Schema.String),
  commitsAheadOfBase: Schema.Int,
  /** Commits the base branch got since the worktree's branch left it, or last took it in. */
  commitsBehindBase: Schema.Int,
  /** Whether merging the local or remote base branch with `HEAD` would conflict. */
  conflictsWithBase: Schema.Boolean,
  /** Null without a remote, a branch or a commit. */
  push: Schema.NullOr(GitPushTarget),
  files: Schema.Array(GitFileStatus),
  totalFiles: Schema.Int,
  filesTruncated: Schema.Boolean,
});
export type GitStatus = typeof GitStatus.Type;

export const hasConflicts = (status: GitStatus): boolean => status.files.some((file) => file.unstaged === "conflicted");

// Pull requests, which the server reads from GitHub with the user's `gh`

/** `skipped` is also one that ended without a verdict. */
export const PullRequestCheckStatus = Schema.Literals(["pending", "passed", "failed", "skipped"]);
export type PullRequestCheckStatus = typeof PullRequestCheckStatus.Type;

/** A job of GitHub Actions, or what another service says of the pull request's last commit. */
export const PullRequestCheck = Schema.Struct({
  name: Schema.String,
  /** The workflow a job is of. */
  workflow: Schema.NullOr(Schema.String),
  status: PullRequestCheckStatus,
  /** The page with its log. */
  url: Schema.NullOr(Schema.String),
  /** How long it took, once it has passed or failed. */
  seconds: Schema.NullOr(Schema.Int),
});
export type PullRequestCheck = typeof PullRequestCheck.Type;

/** What a reviewer said last. */
export const PullRequestReview = Schema.Struct({
  author: Schema.String,
  verdict: Schema.Literals(["approved", "changesRequested", "commented"]),
  /** The start of it, as plain text on one line. It may be empty. */
  text: Schema.String,
});
export type PullRequestReview = typeof PullRequestReview.Type;

/**
 * Whether GitHub would merge it now. `ready` says nothing of checks that the base branch does not require. `behind`:
 * the base branch requires that what is new in it is taken in first. `blocked`: a required check or review is missing.
 * `unknown`: GitHub still works it out.
 */
export const PullRequestMergeState = Schema.Literals(["ready", "conflicts", "behind", "blocked", "unknown"]);
export type PullRequestMergeState = typeof PullRequestMergeState.Type;

/** The open pull request of the branch checked out in a worktree, or the merged one that has its last commit. */
export const PullRequest = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  url: Schema.String,
  state: Schema.Literals(["open", "merged"]),
  /** When the pull request was merged on GitHub; null while open. */
  mergedAt: Schema.NullOr(Schema.String),
  isDraft: Schema.Boolean,
  branch: Schema.String,
  baseBranch: Schema.String,
  /** Its last commit on GitHub. */
  headOid: Schema.String,
  /** The commit the worktree was at when this was read. One made since is not in a merged pull request. */
  localOid: Schema.String,
  /** Whether it is of the worktree's own branch, which goes with the worktree. False for a repository's own folder. */
  ofWorktree: Schema.Boolean,
  additions: Schema.Int,
  deletions: Schema.Int,
  changedFiles: Schema.Int,
  /** Those of its last commit. */
  checks: Schema.Array(PullRequestCheck),
  /** What GitHub makes of all reviews; null where none is required. */
  review: Schema.NullOr(Schema.Literals(["approved", "changesRequested", "required"])),
  reviews: Schema.Array(PullRequestReview),
  mergeState: PullRequestMergeState,
  /** Those the repository allows, the one the user used last first. */
  mergeMethods: Schema.Array(MergeMethod),
  /** Whether the repository lets GitHub merge it by itself, once nothing blocks it. */
  canAutoMerge: Schema.Boolean,
  /** Whether GitHub will do so. */
  autoMerge: Schema.Boolean,
});
export type PullRequest = typeof PullRequest.Type;

/**
 * Why nothing, or nothing new, is known: `gh` is missing or logged out, no remote is on GitHub, or it did not answer.
 * `rateLimited`: the user's account has asked it for so much that it refuses, or that the rest is left to the user.
 */
export const PullRequestProblem = Schema.Literals([
  "notInstalled",
  "loggedOut",
  "noRemote",
  "unreachable",
  "rateLimited",
]);
export type PullRequestProblem = typeof PullRequestProblem.Type;

/** What is known of a worktree's pull request. While GitHub can't be reached, that is what it told last. */
export const WorktreePullRequest = Schema.Struct({
  pullRequest: Schema.NullOr(PullRequest),
  problem: Schema.NullOr(PullRequestProblem),
  /** When the server asks GitHub again by itself, in milliseconds since 1970. Only while `rateLimited`. */
  retryAt: Schema.optional(Schema.Number),
});
export type WorktreePullRequest = typeof WorktreePullRequest.Type;

/** All the checks as one: failed as soon as one is, and passed only once none runs. `none` also if all were skipped. */
export type ChecksState = "none" | "pending" | "passed" | "failed";
export const checksState = ({ checks }: Pick<PullRequest, "checks">): ChecksState => {
  const has = (status: PullRequestCheckStatus) => checks.some((check) => check.status === status);
  return has("failed") ? "failed" : has("pending") ? "pending" : has("passed") ? "passed" : "none";
};

/** The run of GitHub Actions that the check is a job of, which can be run again. Null for one of another service. */
export const actionsRunOf = ({ url }: PullRequestCheck): string | null =>
  /\/actions\/runs\/(\d+)(\/|$)/.exec(url ?? "")?.[1] ?? null;

/** Whether the merged pull request has all there is in a worktree with this status, so that nothing is lost with it. */
export const mergedByPullRequest = (status: GitStatus, pullRequest: PullRequest | null): boolean =>
  pullRequest?.state === "merged" &&
  pullRequest.ofWorktree &&
  pullRequest.localOid === status.headOid &&
  status.totalFiles === 0;

/** Whether there is something to do for `action` in a worktree with this status and pull request. */
export const canRunGitAction = (status: GitStatus, pullRequest: PullRequest | null, action: GitAction): boolean => {
  const { branch, baseBranch, commitsAheadOfBase, conflictsWithBase, push, totalFiles } = status;
  const conflicted = hasConflicts(status);
  const canCommit = totalFiles > 0 && !conflicted;
  // The remote would refuse a push while it has commits to take in first.
  const acceptsPush = branch !== null && push !== null && push.behind === 0;
  // One read before another branch was checked out is not of this one.
  const isOpen = pullRequest?.state === "open" && pullRequest.branch === status.branch;
  switch (action) {
    case "commit":
      return canCommit;
    case "commitAndPush":
      return canCommit && acceptsPush;
    case "createPullRequest":
      // What is uncommitted is committed on the way.
      return !isOpen && acceptsPush && baseBranch !== null && !conflicted && (commitsAheadOfBase > 0 || totalFiles > 0);
    case "resolveConflicts":
      return (
        conflicted ||
        (branch !== null &&
          ((baseBranch !== null && conflictsWithBase) || (isOpen && pullRequest.mergeState === "conflicts")))
      );
    case "fixChecks":
      return isOpen && acceptsPush && !conflicted && checksState(pullRequest) === "failed";
    case "addressReview":
      return (
        isOpen &&
        acceptsPush &&
        !conflicted &&
        (pullRequest.review === "changesRequested" || pullRequest.reviews.some(({ verdict }) => verdict !== "approved"))
      );
  }
};

/** Everything done in a worktree since its branch left `baseBranch`: committed, uncommitted and untracked. */
export const GitBranchChanges = Schema.Struct({
  baseBranch: Schema.String,
  files: Schema.Array(GitBranchFile),
  totalFiles: Schema.Int,
  filesTruncated: Schema.Boolean,
});
export type GitBranchChanges = typeof GitBranchChanges.Type;

/** The name git has for an object of its own, which never changes: here always a commit, or the tree of all its files. */
export const GitOid = Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/));

/** Two moments of a worktree's folder. What differs between them never changes, as neither of them does. */
export const GitSpan = Schema.Struct({ from: GitOid, to: GitOid });
export type GitSpan = typeof GitSpan.Type;

/** How much differs between the two. */
export const GitSpanTotals = Schema.Struct({
  ...GitSpan.fields,
  files: Schema.Int,
  additions: Schema.Int,
  deletions: Schema.Int,
});
export type GitSpanTotals = typeof GitSpanTotals.Type;

/** Lines of a file that follow each other. Where `count` is 0, they would begin at `start`. */
const LineSpan = Schema.Struct({
  start: Schema.Int.check(Schema.isGreaterThan(0)),
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

/** One change in a file: the lines that are in place of others, by their numbers on each side. */
export const GitLineChange = Schema.Struct({ from: LineSpan, to: LineSpan });
export type GitLineChange = typeof GitLineChange.Type;

/** What of a changed file is put back to what it was. Each file is named once. */
export const GitFileToPutBack = Schema.Struct({
  path: Schema.NonEmptyString,
  /** Where a moved file goes back to. */
  origPath: Schema.NullOr(Schema.NonEmptyString),
  /** Null for all of the file. */
  lines: Schema.NullOr(GitLineChange),
});
export type GitFileToPutBack = typeof GitFileToPutBack.Type;

/** A file that the user has looked through. */
export const GitReview = Schema.Struct({
  path: Schema.String,
  /** Whether it is another now than the one they saw. */
  changed: Schema.Boolean,
});
export type GitReview = typeof GitReview.Type;

/**
 * Everything done in a worktree since its branch left `baseBranch`, committed or not, up to now. Without a base branch,
 * what is not committed yet.
 */
export const GitChanges = Schema.Struct({
  ...GitSpan.fields,
  baseBranch: Schema.NullOr(Schema.String),
  reviews: Schema.Array(GitReview),
  /** Has the reviewed files as the user saw them, and no others. */
  reviewed: GitOid,
});
export type GitChanges = typeof GitChanges.Type;

/** A file that differs between two moments, and how. */
export const GitComparedFile = Schema.Struct({
  ...GitBranchFile.fields,
  /** Null where the comparison has too much for this one too: it is there when the file is asked for alone. */
  patch: Schema.NullOr(Schema.String),
  /** Whether the patch ends before the file's changes do. */
  truncated: Schema.Boolean,
});
export type GitComparedFile = typeof GitComparedFile.Type;

export const GitComparison = Schema.Struct({
  ...GitSpan.fields,
  files: Schema.Array(GitComparedFile),
  totalFiles: Schema.Int,
  filesTruncated: Schema.Boolean,
});
export type GitComparison = typeof GitComparison.Type;

/**
 * What changed in a worktree during a turn of one of its threads, whoever did it: the agent, another thread there, or the
 * user. Of a turn that still runs it is what has changed until now.
 */
export const GitTurn = Schema.TaggedStruct("Turn", {
  ...GitSpanTotals.fields,
  threadId: Schema.String,
  turnId: Schema.String,
  startedAt: Schema.String,
  running: Schema.Boolean,
  /** The message that started it, on one line. Null where the server had the agent go on, or it had only files. */
  title: Schema.NullOr(Schema.String),
  /** The git action whose prompt the message is. */
  gitAction: Schema.NullOr(GitAction),
});
export type GitTurn = typeof GitTurn.Type;

/** What changed while no turn ran. */
export const GitBetweenTurns = Schema.TaggedStruct("Between", GitSpanTotals.fields);
export type GitBetweenTurns = typeof GitBetweenTurns.Type;

/** The turns in a worktree that changed something, and what changed between them, the newest first. */
export const GitTurns = Schema.Struct({
  turns: Schema.Array(Schema.Union([GitTurn, GitBetweenTurns])),
  /** Whether there are older ones. */
  truncated: Schema.Boolean,
});
export type GitTurns = typeof GitTurns.Type;

/** A commit. What it changed is that since its parent, and of a merge what it did beyond merging. */
export const GitCommit = Schema.Struct({
  ...GitSpanTotals.fields,
  oid: GitOid,
  subject: Schema.String,
  at: Schema.String,
});
export type GitCommit = typeof GitCommit.Type;

/**
 * What is not committed yet, and the commits of a worktree's branch that its base branch does not have, the newest
 * first. Without a base branch, those that were not pushed yet.
 */
export const GitCommits = Schema.Struct({
  baseBranch: Schema.NullOr(Schema.String),
  /** Without a base branch, where the commits are pushed; null without a remote. */
  remote: Schema.NullOr(Schema.String),
  uncommitted: GitSpanTotals,
  commits: Schema.Array(GitCommit),
  /** Whether there are older ones. */
  truncated: Schema.Boolean,
});
export type GitCommits = typeof GitCommits.Type;

/** What going back to before a turn does to the thread's folder. */
export const RewindOutlook = Schema.Struct({
  /**
   * How many files are put back to what they were when the turn began. Null where the folder stays as it is: nothing
   * was kept of it then, as it was no repository.
   */
  changedFiles: Schema.NullOr(Schema.Int),
});
export type RewindOutlook = typeof RewindOutlook.Type;

export const GitFileDiff = Schema.Struct({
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

// Files

export const FileEntry = Schema.Struct({
  /** Relative to the worktree, with `/` between its parts. */
  path: Schema.String,
  kind: Schema.Literals(["file", "directory"]),
});
export type FileEntry = typeof FileEntry.Type;

/** What is in a worktree. */
export const FileList = Schema.Struct({
  /** Every file, tracked or not, except ignored ones other than `.env` and `.dev.vars`. */
  files: Schema.Array(Schema.String),
  /**
   * What git leaves out of that: ignored files and folders, and other repositories in the worktree. A folder has a slash
   * at its end, and what is in it is mostly not named (see `listFolder`).
   */
  outside: Schema.Array(Schema.String),
});
export type FileList = typeof FileList.Type;

/** A worktree file as text. `content` is empty for a binary file, and cut at a line end when `truncated`. */
export const FileContent = Schema.Struct({
  file: Schema.String,
  content: Schema.String,
  binary: Schema.Boolean,
  truncated: Schema.Boolean,
  /** The file as a data URL for tiny/inline images; larger images are served from `/git/file-raw` with `imageSize`. */
  image: Schema.NullOr(Schema.String),
  /** Byte size of a raster image served via `/git/file-raw` rather than inlined as a base64 data URL. */
  imageSize: Schema.optional(Schema.Int),
  /** Cache-busting version token (size + mtime) so modified worktree images reload cleanly. */
  imageVersion: Schema.optional(Schema.String),
});
export type FileContent = typeof FileContent.Type;

export const AppEvent = Schema.Union([
  ThreadStarted,
  SessionReady,
  TurnStarted,
  TurnSteered,
  UsageStopChanged,
  MessageQueued,
  MessageUnqueued,
  ThinkingDelta,
  ThinkingCompleted,
  MessageDelta,
  MessageCompleted,
  ToolStarted,
  ToolCompleted,
  SubagentResumed,
  DelegateStarted,
  DelegateEnded,
  ApprovalRequested,
  ApprovalResolved,
  TurnCompleted,
  TurnFilesChanged,
  ProviderError,
  McpServersUnavailable,
  ThreadRewound,
  ThreadStopped,
  ThreadResumed,
  ThreadRead,
  ThreadRenamed,
  SessionRebuilt,
  PermissionModeChanged,
  ModelChanged,
  EffortChanged,
  ContextUpdated,
  ContextCompacted,
  RepositoryAdded,
  RepositoryRemoved,
  RepositoryBranchChanged,
  RepositoryRenamed,
  RepositoryCommandsUpdated,
  RepositoryIconChanged,
  WorktreeCreated,
  WorktreeSetupStarted,
  WorktreeSetupCompleted,
  WorktreeBranchRenamed,
  WorktreeRemoved,
  ...ProjectEvents,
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

// Workspace: what the events add up to

export const formatJson = (value: unknown): string => JSON.stringify(value, null, 2) ?? String(value);

export const PendingApproval = Schema.Struct({
  requestId: Schema.String,
  toolName: Schema.String,
  inputJson: Schema.String,
  reason: Schema.NullOr(Schema.String),
  options: Schema.optional(Schema.Array(ApprovalOption)),
  elicitation: Schema.optional(Elicitation),
  at: Schema.String,
});
export type PendingApproval = typeof PendingApproval.Type;

export const ThreadStatus = Schema.Literals(["idle", "running"]);
export type ThreadStatus = typeof ThreadStatus.Type;

export const ThreadState = Schema.Struct({
  threadId: Schema.String,
  /** Null for the lead of a project, which runs in the project's folder. */
  repositoryId: Schema.NullOr(Schema.String),
  /** The worktree it runs in, which may have been removed since; null for the repository's own folder. */
  worktreeId: Schema.NullOr(Schema.String),
  /**
   * What its first message says, or the names of the files sent with it, until it gets one of its own (`ThreadRenamed`);
   * null until there is a message.
   */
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
  /** Its last turn completed or failed, and the user has not seen that yet. */
  unread: Schema.Boolean,
  /** Its last turn failed. */
  failed: Schema.Boolean,
  /** When it was started, was last written to, or last ended a turn, whichever came last. */
  lastActiveAt: Schema.String,
  createdSeq: Schema.Int,
  pendingApprovals: Schema.Array(PendingApproval),
  /** The thread that this one works for, in which it is shown; null for a thread of its own. */
  delegatedBy: Schema.NullOr(Schema.String),
  /** The threads that work for this one now. Its agent goes on once one of them is done. */
  delegates: Schema.Array(Schema.String),
  /** Null until the agent has told. */
  context: Schema.NullOr(ContextUsage),
  /** Null unless the user wants it to stop before their plan is used up. */
  usageStop: Schema.NullOr(UsageStop),
  /** The project it works for; null for one of the user's own. */
  project: Schema.NullOr(ThreadProject),
});
export type ThreadState = typeof ThreadState.Type;

export const RepositoryState = Schema.Struct({
  repositoryId: Schema.String,
  /** Normalized, and no other repository's. */
  cwd: Schema.String,
  /** The one the user gave it; null while it goes by its folder's (`repositoryName`). */
  name: Schema.NullOr(Schema.String),
  /** Branch checked out in the repository folder; null for a detached HEAD, and until it is known. */
  branch: Schema.NullOr(Schema.String),
  commands: RepositoryCommands,
  icon: RepositoryIcon,
  addedSeq: Schema.Int,
  /** Not listed, but kept for its threads and worktrees, which come back with it. */
  removed: Schema.Boolean,
});
export type RepositoryState = typeof RepositoryState.Type;

const folderName = (cwd: string): string => cwd.split("/").at(-1) || "/";

/** What the repository is called wherever it is shown. */
export const repositoryName = ({ cwd, name }: Pick<RepositoryState, "cwd" | "name">): string => name ?? folderName(cwd);

/** The name to keep for the repository at `cwd` when the user types `typed`: none for a blank one or its folder's. */
export const typedRepositoryName = (cwd: string, typed: string): string | null => {
  const name = typed.trim().replace(/\s+/g, " ");
  return name === "" || name === folderName(cwd) ? null : name;
};

/** A git worktree created for a repository. */
export const WorktreeState = Schema.Struct({
  worktreeId: Schema.String,
  repositoryId: Schema.String,
  /** Normalized. Only one that was removed can share it with another. */
  path: Schema.String,
  branch: Schema.String,
  /**
   * What it is for, by which it is listed: the title it was created with, or else the first that a thread in it got
   * (`ThreadRenamed`), which stays when the thread is deleted. Null until then.
   */
  title: Schema.NullOr(Schema.String),
  /** The last automatic setup run for this worktree; null when none has run, and once the worktree was removed. */
  setup: Schema.NullOr(WorktreeSetupState),
  createdSeq: Schema.Int,
  /** The folder was removed; threads kept from it are read-only. */
  removed: Schema.Boolean,
});
export type WorktreeState = typeof WorktreeState.Type;

/** The threads that get a title right now, and the worktrees whose branch gets a name. */
const Naming = { threadIds: Schema.Array(Schema.String), worktreeIds: Schema.Array(Schema.String) };

/** When each provider's permission mode setting was last changed. */
export const AgentPermissionModeSeq = Schema.Struct({
  claude: Schema.Int,
  antigravity: Schema.Int,
  grok: Schema.Int,
});

/**
 * The repositories, worktrees, projects, threads and settings as they are now. The server keeps it and saves what each event
 * changes, and a client gets it as a `Snapshot`; both bring it up to date with `applyStoredEvent`. Each map is by id.
 */
export const WorkspaceState = Schema.Struct({
  lastSeq: Schema.Int,
  repositories: Schema.ReadonlyMap(Schema.String, RepositoryState),
  worktrees: Schema.ReadonlyMap(Schema.String, WorktreeState),
  projects: Schema.ReadonlyMap(Schema.String, ProjectState),
  threads: Schema.ReadonlyMap(Schema.String, ThreadState),
  settings: Settings,
  agentPermissionModeSeq: AgentPermissionModeSeq,
  /** Not in the log, so only a client has it, from `NamingUpdated`. */
  naming: Schema.Struct(Naming),
});
export type WorkspaceState = typeof WorkspaceState.Type;

export const emptyWorkspace: WorkspaceState = {
  lastSeq: 0,
  repositories: new Map(),
  worktrees: new Map(),
  projects: new Map(),
  threads: new Map(),
  settings: defaultSettings,
  agentPermissionModeSeq: { claude: 0, antigravity: 0, grok: 0 },
  naming: { threadIds: [], worktreeIds: [] },
};

/** The repositories that are listed, in the order they were added. */
export const orderedRepositories = (workspace: WorkspaceState): ReadonlyArray<RepositoryState> =>
  Array.from(workspace.repositories.values())
    .filter((repository) => !repository.removed)
    .sort((a, b) => a.addedSeq - b.addedSeq);

/** The worktree whose folder is at `path`. */
export const worktreeAt = (workspace: WorkspaceState, path: string): WorktreeState | undefined => {
  const key = normalizeCwd(path);
  return [...workspace.worktrees.values()].find((worktree) => !worktree.removed && worktree.path === key);
};

/** The repository whose own folder `path` is, or which has a worktree there (`worktree`); only of those listed. */
export const placeAt = (
  workspace: WorkspaceState,
  path: string,
): { readonly repository: RepositoryState; readonly worktree: WorktreeState | null } | undefined => {
  const key = normalizeCwd(path);
  const listed = [...workspace.repositories.values()].filter((repository) => !repository.removed);
  const own = listed.find((repository) => repository.cwd === key);
  if (own !== undefined) return { repository: own, worktree: null };
  const worktree = worktreeAt(workspace, path);
  const repository = listed.find(({ repositoryId }) => repositoryId === worktree?.repositoryId);
  return worktree !== undefined && repository !== undefined ? { repository, worktree } : undefined;
};

/** Enough to fill a tab or a row of the history: a first message can be a whole pasted file. */
const MAX_TITLE_CHARS = 200;

/** What a message says, on one line, or the names of its files. */
export const messageTitle = ({ text, attachments }: typeof TurnStarted.Type): string | null =>
  shortenMentions(text)
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, MAX_TITLE_CHARS)
    // The first half of a character cut in two: with it, the app can't read the JSON the title is in.
    .replace(/[\uD800-\uDBFF]$/, "") ||
  attachments?.map(({ name }) => name).join(", ") ||
  null;

/** The heading that a git action's prompt, written in Markdown, begins with. */
const promptTitle = ({ text }: typeof TurnStarted.Type): string => text.split("\n", 1)[0]!.replace(/^#+\s*/, "");

const without = (ids: ReadonlyArray<string>, id: string): ReadonlyArray<string> => ids.filter((other) => other !== id);

/** The stop of a thread that goes on by the user's word. Their lines stay if it was the plan itself that ran out. */
const usageStopContinued = (usageStop: UsageStop): UsageStop | null =>
  usageStop.reached?.remaining === 0 && usageStop.lines.length > 0 ? { ...usageStop, reached: null } : null;

/** The stop of a thread after a message to its agent, which starts a turn or is given to the running one. */
const usageStopAfter = (
  { usageStop }: ThreadState,
  { _tag, usage, fromThread, report, project }: typeof TurnStarted.Type | typeof TurnSteered.Type,
  at: string,
): UsageStop | null => {
  if (usageStop === null) return null;
  switch (usage?._tag) {
    case "Reached": {
      const { window, remaining, resetsAt } = usage;
      return { ...usageStop, reached: { window, remaining, resetsAt, at } };
    }
    case "Reset":
      // Keep `resume` across the resumed turn so an immediate repeat rejection preserves the user's intent.
      // When `lines` is empty, `TurnCompleted` clears `usageStop` once the turn ends without another limit hit.
      return { ...usageStop, reached: null };
    case "Continued":
      return usageStopContinued(usageStop);
    case undefined: {
      // Whoever writes to a thread that was stopped wants it to go on, but an agent does not decide that.
      const byUser =
        _tag === "TurnStarted" && fromThread === undefined && report === undefined && project === undefined;
      return byUser && usageStop.reached !== null ? usageStopContinued(usageStop) : usageStop;
    }
  }
};

/** The stop of a thread once a turn in it is over. */
const usageStopAfterTurn = (
  { usageStop }: ThreadState,
  limitHit: UsageLimitHit | undefined,
  at: string,
  { autoResumeOnUsageReset }: Settings,
): UsageStop | null => {
  if (limitHit !== undefined) {
    return {
      lines: usageStop?.lines ?? [],
      resume: usageStop?.resume === true || autoResumeOnUsageReset,
      reached: { ...limitHit, remaining: 0, at },
    };
  }
  return usageStop?.lines.length === 0 && usageStop.reached === null ? null : usageStop;
};

/** The thread's part in its project after a message that may have told its agent what changed there. */
const briefed = (
  { project }: ThreadState,
  { brief }: typeof TurnStarted.Type | typeof TurnSteered.Type,
): ThreadState["project"] => (project === null || brief === undefined ? project : { ...project, brief });

/** What was said and done in a thread leaves it as it is. */
const applyToThread = (thread: ThreadState, stored: StoredEvent, settings: Settings): ThreadState => {
  const { event, seq, at } = stored;
  switch (event._tag) {
    case "SessionReady":
      return {
        ...thread,
        model: event.model,
        effort: event.effort ?? thread.effort,
        permissionMode: event.permissionMode ?? thread.permissionMode,
        providerSessionId: event.providerSessionId,
      };
    case "PermissionModeChanged":
      return {
        ...thread,
        permissionMode: event.permissionMode,
        permissionModeSeq: seq,
      };
    case "ModelChanged":
      return {
        ...thread,
        model: event.model,
      };
    case "EffortChanged":
      return {
        ...thread,
        effort: event.effort,
      };
    case "ContextUpdated":
      return { ...thread, context: event.context };
    case "TurnStarted":
      return {
        ...thread,
        status: "running",
        activeTurnId: event.turnId,
        turnStartedAt: at,
        lastActiveAt: at,
        gitAction: event.gitAction ?? null,
        unread: false,
        failed: false,
        title: thread.title ?? (event.gitAction !== undefined ? promptTitle(event) : messageTitle(event)),
        usageStop: usageStopAfter(thread, event, at),
        project: briefed(thread, event),
      };
    case "TurnSteered":
      return {
        ...thread,
        lastActiveAt: at,
        gitAction: event.gitAction ?? thread.gitAction,
        usageStop: usageStopAfter(thread, event, at),
        project: briefed(thread, event),
      };
    case "UsageStopChanged":
      return { ...thread, usageStop: event.stop };
    case "MessageQueued":
      return {
        ...thread,
        queuedMessages: [...thread.queuedMessages, event.message],
      };
    case "MessageUnqueued":
      return {
        ...thread,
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
              ...(event.elicitation !== undefined ? { elicitation: event.elicitation } : {}),
              at,
            },
          ];
      return {
        ...thread,
        pendingApprovals: nextApprovals,
      };
    }
    case "ApprovalResolved":
      return {
        ...thread,
        pendingApprovals: thread.pendingApprovals.filter((a) => a.requestId !== event.requestId),
      };
    case "TurnCompleted": {
      // Ignore a stale completion if a newer turn has already started on this thread.
      if (thread.activeTurnId !== null && thread.activeTurnId !== event.turnId) return thread;
      // Delegates report failure to their parent thread rather than auto-resuming orphaned.
      const limitHit = thread.delegatedBy === null ? event.usageLimit : undefined;
      const usageStop = usageStopAfterTurn(thread, limitHit, at, settings);
      return {
        ...thread,
        status: "idle",
        activeTurnId: null,
        turnStartedAt: null,
        gitAction: null,
        pendingApprovals: [],
        lastActiveAt: at,
        usageStop,
        // One that was interrupted is no news to the user, who did it, unless it was to stop at a line of the user's
        // plan. Nor is what an agent does for another, or for the lead of a project, or that it only waits for one.
        unread:
          thread.delegatedBy === null &&
          thread.project?.role !== "member" &&
          (event.status === "error" ||
            usageStop?.reached != null ||
            (event.status === "completed" && thread.delegates.length === 0)),
        failed: event.status === "error" && limitHit === undefined,
      };
    }
    case "DelegateStarted":
      return { ...thread, delegates: [...without(thread.delegates, event.delegate.threadId), event.delegate.threadId] };
    case "DelegateEnded":
      return { ...thread, delegates: without(thread.delegates, event.delegateId) };
    case "ThreadRead":
      return { ...thread, unread: false };
    // The agent's session has more in it than the thread now, and so has what was told of its context.
    case "ThreadRewound":
      return { ...thread, providerSessionId: null, context: null, unread: false, failed: false, usageStop: null };
    case "ThreadRenamed":
      return { ...thread, title: event.title };
    // The server stops and resumes agent sessions on its own; the thread stays usable either way.
    case "ThreadStopped":
      return {
        ...thread,
        stopped: true,
        status: "idle",
        activeTurnId: null,
        turnStartedAt: null,
        gitAction: null,
        pendingApprovals: [],
      };
    case "ThreadResumed":
      return {
        ...thread,
        stopped: false,
        status: "idle",
        activeTurnId: null,
        turnStartedAt: null,
      };
    default:
      return thread;
  }
};

/** `items` with a change to one of them; the same map when that one is missing or was removed. */
const changed = <A extends { readonly removed: boolean }>(
  items: ReadonlyMap<string, A>,
  id: string,
  change: Partial<A>,
): ReadonlyMap<string, A> => {
  const item = items.get(id);
  return item === undefined || item.removed ? items : new Map(items).set(id, { ...item, ...change });
};

/** The worktrees after a thread got a title, which is also that of its worktree if that has none yet. */
const titledWorktrees = (
  { worktrees, threads }: WorkspaceState,
  { worktreeId, delegatedBy }: ThreadState,
  title: string,
): WorkspaceState["worktrees"] => {
  if (worktreeId === null || worktrees.get(worktreeId)?.title !== null) return worktrees;
  // A delegate in the folder of the thread it works for has only a part of the work there.
  if (delegatedBy !== null && threads.get(delegatedBy)?.worktreeId === worktreeId) return worktrees;
  return changed(worktrees, worktreeId, { title });
};

/** `state` after the event; the same object when the event changes nothing in it. */
export const applyStoredEvent = (state: WorkspaceState, stored: StoredEvent): WorkspaceState => {
  if (stored.seq <= state.lastSeq) return state;

  const { event, seq, at } = stored;
  if (event._tag === "RepositoryAdded") {
    const { repositoryId, cwd, branch = null } = event;
    const previous = state.repositories.get(repositoryId);
    if (previous?.removed === false) {
      return { ...state, lastSeq: seq };
    }
    const repositories = new Map(state.repositories);
    // Listed in the order they were added, one that comes back included.
    repositories.delete(repositoryId);
    repositories.set(repositoryId, {
      repositoryId,
      cwd,
      name: previous?.name ?? null,
      branch,
      commands: previous?.commands ?? defaultRepositoryCommands,
      icon: previous?.icon ?? null,
      addedSeq: seq,
      removed: false,
    });
    return { ...state, lastSeq: seq, repositories };
  }

  if (event._tag === "RepositoryRemoved") {
    return { ...state, lastSeq: seq, repositories: changed(state.repositories, event.repositoryId, { removed: true }) };
  }

  if (event._tag === "RepositoryBranchChanged") {
    const { repositoryId, branch } = event;
    return { ...state, lastSeq: seq, repositories: changed(state.repositories, repositoryId, { branch }) };
  }

  if (event._tag === "RepositoryRenamed") {
    const { repositoryId, name } = event;
    return { ...state, lastSeq: seq, repositories: changed(state.repositories, repositoryId, { name }) };
  }

  if (event._tag === "RepositoryCommandsUpdated") {
    const { repositoryId, commands } = event;
    return { ...state, lastSeq: seq, repositories: changed(state.repositories, repositoryId, { commands }) };
  }

  if (event._tag === "RepositoryIconChanged") {
    const { repositoryId, icon } = event;
    return { ...state, lastSeq: seq, repositories: changed(state.repositories, repositoryId, { icon }) };
  }

  if (event._tag === "WorktreeCreated") {
    const { worktreeId, repositoryId, path, branch, title = null } = event;
    const worktrees = new Map(state.worktrees);
    worktrees.set(worktreeId, {
      worktreeId,
      repositoryId,
      path,
      branch,
      title,
      setup: null,
      createdSeq: seq,
      removed: false,
    });
    return { ...state, lastSeq: seq, worktrees };
  }

  if (event._tag === "WorktreeSetupStarted") {
    const setup = { status: "running", command: event.command, output: "", error: null } as const;
    return { ...state, lastSeq: seq, worktrees: changed(state.worktrees, event.worktreeId, { setup }) };
  }

  if (event._tag === "WorktreeSetupCompleted") {
    const { worktreeId, status, command, output, error } = event;
    const setup = { status, command, output, error };
    return { ...state, lastSeq: seq, worktrees: changed(state.worktrees, worktreeId, { setup }) };
  }

  if (event._tag === "WorktreeBranchRenamed") {
    const { worktreeId, branch } = event;
    return { ...state, lastSeq: seq, worktrees: changed(state.worktrees, worktreeId, { branch }) };
  }

  if (event._tag === "WorktreeRemoved") {
    // A setup's output can be long, and nobody asks for it once the folder is gone.
    const change = { removed: true, setup: null };
    return { ...state, lastSeq: seq, worktrees: changed(state.worktrees, event.worktreeId, change) };
  }

  if ("projectId" in event) {
    const projects = applyProjectEvent(state.projects, event, seq, at);
    if (event._tag !== "ProjectDeleted") return { ...state, lastSeq: seq, projects };
    const threads = new Map(state.threads);
    for (const thread of state.threads.values()) {
      if (thread.project?.projectId === event.projectId) threads.set(thread.threadId, { ...thread, project: null });
    }
    return { ...state, lastSeq: seq, projects, threads };
  }

  if (event._tag === "ThreadDeleted") {
    if (!state.threads.has(event.threadId)) {
      return { ...state, lastSeq: seq };
    }
    const threads = new Map(state.threads);
    const { delegatedBy } = threads.get(event.threadId)!;
    threads.delete(event.threadId);
    // Nothing more comes from it.
    const by = delegatedBy === null ? undefined : threads.get(delegatedBy);
    if (by?.delegates.includes(event.threadId)) {
      threads.set(by.threadId, { ...by, delegates: without(by.delegates, event.threadId) });
    }
    return { ...state, lastSeq: seq, threads };
  }

  if (event._tag === "SettingsUpdated") {
    const modeSeq = (provider: ProviderKind) =>
      event.agents?.[provider]?.permissionMode !== undefined ? seq : state.agentPermissionModeSeq[provider];
    return {
      ...state,
      lastSeq: seq,
      settings: applySettingsUpdate(state.settings, event),
      agentPermissionModeSeq: { claude: modeSeq("claude"), antigravity: modeSeq("antigravity"), grok: modeSeq("grok") },
    };
  }

  if (event._tag === "ThreadStarted") {
    const nextThread: ThreadState = {
      threadId: event.threadId,
      repositoryId: event.repositoryId,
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
      unread: false,
      failed: false,
      lastActiveAt: at,
      createdSeq: seq,
      pendingApprovals: [],
      delegatedBy: event.delegatedBy ?? null,
      delegates: [],
      context: null,
      usageStop: null,
      project: event.project ?? null,
    };
    const threads = new Map(state.threads);
    threads.set(event.threadId, nextThread);
    return { ...state, lastSeq: seq, threads };
  }

  const existing = state.threads.get(event.threadId);
  if (!existing) return state;

  const nextThread = applyToThread(existing, stored, state.settings);
  // The same state, so nothing that shows the workspace draws again for each word an agent writes.
  if (nextThread === existing) return state;
  const threads = new Map(state.threads);
  threads.set(event.threadId, nextThread);
  const worktrees = event._tag === "ThreadRenamed" ? titledWorktrees(state, existing, event.title) : state.worktrees;
  const projects =
    event._tag === "TurnStarted" || event._tag === "TurnSteered"
      ? applyMessageToProject(state.projects, existing, event)
      : state.projects;
  return { ...state, lastSeq: seq, worktrees, projects, threads };
};

/** The whole workspace as of `lastSeq`, as it goes over the wire. */
export const Snapshot = Schema.TaggedStruct("Snapshot", {
  lastSeq: Schema.Int,
  repositories: Schema.Array(RepositoryState),
  worktrees: Schema.Array(WorktreeState),
  projects: Schema.Array(ProjectState),
  threads: Schema.Array(ThreadState),
  settings: Settings,
  agentPermissionModeSeq: AgentPermissionModeSeq,
});
export type Snapshot = typeof Snapshot.Type;

export const toSnapshot = (workspace: WorkspaceState): Snapshot => ({
  _tag: "Snapshot",
  lastSeq: workspace.lastSeq,
  repositories: [...workspace.repositories.values()],
  worktrees: [...workspace.worktrees.values()],
  projects: [...workspace.projects.values()],
  threads: [...workspace.threads.values()],
  settings: workspace.settings,
  agentPermissionModeSeq: workspace.agentPermissionModeSeq,
});

export const fromSnapshot = (snapshot: Omit<Snapshot, "_tag">): WorkspaceState => ({
  lastSeq: snapshot.lastSeq,
  repositories: new Map(snapshot.repositories.map((repository) => [repository.repositoryId, repository])),
  worktrees: new Map(snapshot.worktrees.map((worktree) => [worktree.worktreeId, worktree])),
  projects: new Map(snapshot.projects.map((project) => [project.projectId, project])),
  threads: new Map(snapshot.threads.map((thread) => [thread.threadId, thread])),
  settings: snapshot.settings,
  agentPermissionModeSeq: snapshot.agentPermissionModeSeq,
  naming: emptyWorkspace.naming,
});

/**
 * What git knows of a repository's remote, or its main worktree, changed on the server's own: it fetches and pulls the
 * main worktree now and then. It goes out over `/events` as it happens and is not in the log.
 */
export const GitRefsUpdated = Schema.TaggedStruct("GitRefsUpdated", {});
export type GitRefsUpdated = typeof GitRefsUpdated.Type;

/** Something else is known of the pull request of the worktree at `path`. It is not in the log either. */
export const PullRequestUpdated = Schema.TaggedStruct("PullRequestUpdated", { path: Schema.String });
export type PullRequestUpdated = typeof PullRequestUpdated.Type;

/** A terminal or a run in the folder `cwd` has started or ended. Not in the log, as they end with the server. */
export const TerminalsUpdated = Schema.TaggedStruct("TerminalsUpdated", { cwd: Schema.String });
export type TerminalsUpdated = typeof TerminalsUpdated.Type;

/**
 * All that is being named right now, by a model in the background. It comes with each connection and after each change.
 * Not in the log, as what is under way ends with the server.
 */
export const NamingUpdated = Schema.TaggedStruct("NamingUpdated", Naming);
export type NamingUpdated = typeof NamingUpdated.Type;

/** What each message of `/events` carries. */
export const EventMessage = Schema.Union([
  StoredEvent,
  Snapshot,
  GitRefsUpdated,
  PullRequestUpdated,
  TerminalsUpdated,
  NamingUpdated,
]);
export type EventMessage = typeof EventMessage.Type;

// Notifications: what the app tells the user of while they look elsewhere

/** A thread as a notification or a menu names it. */
const NamedThread = {
  threadId: Schema.String,
  title: Schema.String,
  /** The repository and the branch it runs in. */
  place: Schema.String,
};

/** The threads that wait for an answer of the user's, those that have waited longest first. */
export const WaitingThreads = Schema.TaggedStruct("WaitingThreads", {
  threads: Schema.Array(Schema.Struct(NamedThread)),
});
export type WaitingThreads = typeof WaitingThreads.Type;

const NoticeKind = Schema.Literals(["approval", "question", "completed", "failed"]);

/** Something just happened in a thread that the user may be waiting for. */
export const ThreadNotice = Schema.TaggedStruct("ThreadNotice", {
  ...NamedThread,
  kind: NoticeKind,
  /** What the agent asks for or said last, or why it failed, as plain text on one line. */
  text: Schema.String,
});
export type ThreadNotice = typeof ThreadNotice.Type;

/** All the checks of a pull request have passed, or the first one has failed. */
export const PullRequestNotice = Schema.TaggedStruct("PullRequestNotice", {
  /** The worktree's folder. */
  path: Schema.String,
  title: Schema.String,
  /** The repository and the branch. */
  place: Schema.String,
  kind: Schema.Literals(["checksPassed", "checksFailed"]),
  text: Schema.String,
});
export type PullRequestNotice = typeof PullRequestNotice.Type;

/** What each message of `/notifications` carries. The app reads them in Swift (`Notifications.swift`). */
export const NotificationMessage = Schema.Union([WaitingThreads, ThreadNotice, PullRequestNotice]);
export type NotificationMessage = typeof NotificationMessage.Type;

// Errors (the status code travels with the error)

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
  { provider: ProviderKind, message: Schema.String },
  { httpApiStatus: 422 },
) {}

export class AgentCliUpdateFailed extends Schema.TaggedError<AgentCliUpdateFailed>()(
  "AgentCliUpdateFailed",
  { provider: ProviderKind, message: Schema.String },
  { httpApiStatus: 500 },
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

export class RepositoryNotFound extends Schema.TaggedError<RepositoryNotFound>()(
  "RepositoryNotFound",
  { cwd: Schema.String },
  { httpApiStatus: 404 },
) {}

export class InvalidRepositoryPath extends Schema.TaggedError<InvalidRepositoryPath>()(
  "InvalidRepositoryPath",
  { cwd: Schema.String },
  { httpApiStatus: 400 },
) {}

export class NotAGitRepository extends Schema.TaggedError<NotAGitRepository>()(
  "NotAGitRepository",
  { cwd: Schema.String },
  { httpApiStatus: 422 },
) {}

/** The folder has no Git repository yet. The user is asked before one is made in it. */
export class RepositoryNeedsGit extends Schema.TaggedError<RepositoryNeedsGit>()(
  "RepositoryNeedsGit",
  {
    cwd: Schema.String,
    /** The root of the repository that the folder is somewhere inside of, if it is. */
    outerRepository: Schema.NullOr(Schema.String),
  },
  { httpApiStatus: 422 },
) {}

/** There is something already where a new repository's folder was to be made. */
export class RepositoryFolderExists extends Schema.TaggedError<RepositoryFolderExists>()(
  "RepositoryFolderExists",
  { cwd: Schema.String },
  { httpApiStatus: 409 },
) {}

/** Neither one character nor a small PNG. */
export class InvalidRepositoryIcon extends Schema.TaggedError<InvalidRepositoryIcon>()(
  "InvalidRepositoryIcon",
  { message: Schema.String },
  { httpApiStatus: 400 },
) {}

/** The folder, or the Git repository in it, could not be made. */
export class RepositorySetupFailed extends Schema.TaggedError<RepositorySetupFailed>()(
  "RepositorySetupFailed",
  { cwd: Schema.String, message: Schema.String },
  { httpApiStatus: 500 },
) {}

export class WorktreeCreationFailed extends Schema.TaggedError<WorktreeCreationFailed>()(
  "WorktreeCreationFailed",
  { repositoryCwd: Schema.String, message: Schema.String },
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

/** The repository's teardown command did not end well in the worktree, which is therefore still there. */
export class WorktreeTeardownFailed extends Schema.TaggedError<WorktreeTeardownFailed>()(
  "WorktreeTeardownFailed",
  { path: Schema.String, message: Schema.String, output: Schema.String },
  { httpApiStatus: 500 },
) {}

/**
 * Why a worktree is still wanted: it has threads, or uncommitted changes or commits of its own, or one of its threads is
 * at work or was written to meanwhile.
 */
export const WorktreeUse = Schema.Literals(["threads", "changes", "atWork"]);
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

/** The thread has no turn `turnId`. */
export class TurnNotFound extends Schema.TaggedError<TurnNotFound>()(
  "TurnNotFound",
  { threadId: Schema.String, turnId: Schema.String },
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

/** What was to be put back in these files has changed in the same place since. None of the files was touched. */
export class FilesChangedSince extends Schema.TaggedError<FilesChangedSince>()(
  "FilesChangedSince",
  { path: Schema.String, files: Schema.Array(Schema.String) },
  { httpApiStatus: 409 },
) {}

/** There is nothing to do for the action in the worktree as it is now. */
export class GitActionUnavailable extends Schema.TaggedError<GitActionUnavailable>()(
  "GitActionUnavailable",
  { path: Schema.String, action: GitAction },
  { httpApiStatus: 409 },
) {}

/** The worktree's open pull request is not, or no longer, the one that was meant. */
export class PullRequestNotFound extends Schema.TaggedError<PullRequestNotFound>()(
  "PullRequestNotFound",
  { path: Schema.String, number: Schema.Int },
  { httpApiStatus: 404 },
) {}

/** GitHub, or the user's `gh`, refused; `message` is what it said. */
export class GitHubFailed extends Schema.TaggedError<GitHubFailed>()(
  "GitHubFailed",
  { message: Schema.String },
  { httpApiStatus: 502 },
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

/** What the settings of the phones were to become can't be, as a key that is none; `message` tells the user why. */
export class InvalidMobileSettings extends Schema.TaggedError<InvalidMobileSettings>()(
  "InvalidMobileSettings",
  { message: Schema.String },
  { httpApiStatus: 400 },
) {}

/** The phone is not, or no longer, one that was let in. */
export class DeviceNotFound extends Schema.TaggedError<DeviceNotFound>()(
  "DeviceNotFound",
  {},
  { httpApiStatus: 404 },
) {}

export class ProjectNotFound extends Schema.TaggedError<ProjectNotFound>()(
  "ProjectNotFound",
  { projectId: Schema.String },
  { httpApiStatus: 404 },
) {}

/** It can't be made or changed like this, as a project without a repository; `message` tells the user why. */
export class InvalidProject extends Schema.TaggedError<InvalidProject>()(
  "InvalidProject",
  { message: Schema.String },
  { httpApiStatus: 400 },
) {}

export class ProjectMemoNotFound extends Schema.TaggedError<ProjectMemoNotFound>()(
  "ProjectMemoNotFound",
  { memoId: Schema.String },
  { httpApiStatus: 404 },
) {}

/** The memo was changed since the version that the edit was made on. */
export class ProjectMemoChanged extends Schema.TaggedError<ProjectMemoChanged>()(
  "ProjectMemoChanged",
  { memoId: Schema.String },
  { httpApiStatus: 409 },
) {}

/** The machine the server runs on could not show or open something; `message` tells the user why. */
export class HostActionFailed extends Schema.TaggedError<HostActionFailed>()(
  "HostActionFailed",
  { message: Schema.String },
  { httpApiStatus: 500 },
) {}

// Terminal

export const TerminalStatus = Schema.Literals(["running", "exited"]);
export type TerminalStatus = typeof TerminalStatus.Type;

export const TerminalInfo = Schema.Struct({
  terminalId: Schema.String,
  cwd: Schema.String,
  /** The run command that runs in it, instead of a shell, as it was called then. A folder has one of each at most. */
  run: Schema.NullOr(RunName),
  status: TerminalStatus,
  /** Null while it runs, and if a signal ended it, as when it was stopped. */
  exitCode: Schema.NullOr(Schema.Int),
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

export const TerminalServerMessage = Schema.Union([
  Schema.TaggedStruct("Ready", { status: TerminalStatus }),
  Schema.TaggedStruct("Exited", {}),
]);

// Resources

/** What a process works for: a tab, else the worktree it runs in, else hiramake itself. */
export const ResourceOwner = Schema.Union([
  Schema.TaggedStruct("Thread", { threadId: Schema.String }),
  /** `run`: what the run command is called that runs in it, instead of a shell. */
  Schema.TaggedStruct("Terminal", {
    terminalId: Schema.String,
    cwd: Schema.String,
    run: Schema.NullOr(Schema.String),
  }),
  /** No tab's, as the worktree's setup, or what is left of a terminal that was closed. */
  Schema.TaggedStruct("Worktree", { path: Schema.String }),
  /** The app, its server, and what either has others do, as the system's processes that draw the page. */
  Schema.TaggedStruct("App", { part: Schema.Literals(["window", "server", "helper"]) }),
]);
export type ResourceOwner = typeof ResourceOwner.Type;

export const ResourceUsage = Schema.Struct({
  /** Of one core, so that it can be over 100, since the last time it was asked for. */
  cpuPercent: Schema.Finite,
  /** What the Activity Monitor calls memory. */
  memoryBytes: Schema.Int,
});
export type ResourceUsage = typeof ResourceUsage.Type;

export const ResourceProcess = Schema.Struct({
  pid: Schema.Int,
  /** The process that started it, if that is one of these too. */
  parentPid: Schema.NullOr(Schema.Int),
  /** With the pid it names one process, as a pid is used again. Null where the system does not tell. */
  startedAt: Schema.NullOr(Schema.String),
  name: Schema.String,
  /** What it was started with after its name; the start of it if that is long. */
  args: Schema.String,
  owner: ResourceOwner,
  /** Null where the system does not tell, as for a process of another user. */
  usage: Schema.NullOr(ResourceUsage),
});
export type ResourceProcess = typeof ResourceProcess.Type;

/** The processes, and what those that they work for are called. */
export const Resources = Schema.Struct({
  /** All that are listed, in the order of the sidebar. */
  worktrees: Schema.Array(Schema.Struct({ path: Schema.String, label: Schema.String, repository: Schema.String })),
  /** Those that have processes, the newest first. */
  threads: Schema.Array(
    Schema.Struct({
      threadId: Schema.String,
      title: Schema.String,
      provider: ProviderKind,
      /** Its worktree's folder; null once that was removed. */
      path: Schema.NullOr(Schema.String),
      /** `stopped`: its agent has ended, and what it had started goes on. */
      status: Schema.Literals(["running", "idle", "stopped"]),
    }),
  ),
  processes: Schema.Array(ResourceProcess),
});
export type Resources = typeof Resources.Type;

/** What to end: a tab with all that it has started, or processes with all that they have. */
export const ResourceTarget = Schema.Union([
  Schema.TaggedStruct("Thread", { threadId: Schema.String }),
  Schema.TaggedStruct("Terminal", { terminalId: Schema.String }),
  Schema.TaggedStruct("Processes", {
    processes: Schema.Array(Schema.Struct({ pid: Schema.Int, startedAt: Schema.String })),
  }),
]);
export type ResourceTarget = typeof ResourceTarget.Type;

// HTTP API (commands)

/** A thread to name in a message or to forward a reply to, with what tells it from others. */
export const FoundThread = Schema.Struct({
  threadId: Schema.String,
  title: Schema.String,
  provider: ProviderKind,
  /** The name of its repository. */
  repository: Schema.String,
  /** That of the worktree it runs in, or what is checked out in the repository's own folder. */
  branch: Schema.NullOr(Schema.String),
  running: Schema.Boolean,
  /** The last thing its agent said, cut short; null before it has said anything. */
  lastReply: Schema.NullOr(Schema.Struct({ text: Schema.String, at: Schema.String })),
});
export type FoundThread = typeof FoundThread.Type;

const ThreadParams = { threadId: Schema.String };
const QueuedMessageParams = { ...ThreadParams, messageId: Schema.String };
const SendErrors = [ThreadNotFound, TurnInProgress, ProviderUnavailable, ThreadArchived, AttachmentNotFound] as const;

class ThreadsApi extends HttpApiGroup.make("threads", { topLevel: true }).add(
  HttpApiEndpoint.post("startThread", "/threads", {
    payload: Schema.Struct({
      provider: ProviderKind,
      /** A folder that is neither a repository nor a worktree is added as a repository. */
      cwd: Schema.String.check(Schema.makeFilter((cwd) => normalizeCwd(cwd) !== "" || "Expected a folder")),
      model: Schema.optional(Schema.String),
      effort: Schema.optional(EffortLevel),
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
  /**
   * The threads whose title, repository or branch has `query` in it, the one that last got a reply first. A delegate is
   * none of them. `except` is the thread that asks, and `writable` leaves out those that take no more messages.
   */
  HttpApiEndpoint.get("searchThreads", "/threads/search", {
    query: {
      query: Schema.String,
      except: Schema.optional(Schema.String),
      writable: Schema.optional(Schema.Literal("true")),
    },
    success: Schema.Struct({ threads: Schema.Array(FoundThread) }),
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
  /** Has the thread no longer stop before the user's plan is used up. One that was stopped stays so. */
  HttpApiEndpoint.delete("clearUsageStop", "/threads/:threadId/usage-stop", {
    params: ThreadParams,
    success: HttpApiSchema.NoContent,
  }),
  /** Whether the thread goes on by itself once the window that stopped it starts over. */
  HttpApiEndpoint.put("setUsageResume", "/threads/:threadId/usage-stop/resume", {
    params: ThreadParams,
    payload: Schema.Struct({ resume: Schema.Boolean }),
    success: HttpApiSchema.NoContent,
  }),
  /** Has the agent go on with what it was stopped in, and the thread no longer stop. */
  HttpApiEndpoint.post("continueStoppedThread", "/threads/:threadId/usage-stop/continue", {
    params: ThreadParams,
    success: HttpApiSchema.NoContent,
    error: SendErrors,
  }),
  HttpApiEndpoint.post("respondToApproval", "/threads/:threadId/approvals/:requestId", {
    params: { threadId: Schema.String, requestId: Schema.String },
    payload: Schema.Struct({
      decision: Decision,
      message: Schema.optional(Schema.String),
      optionId: Schema.optional(Schema.String),
      answers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      /** What the user filled in for an `elicitation`. */
      content: Schema.optional(ElicitationContent),
    }),
    success: HttpApiSchema.NoContent,
    error: [ThreadNotFound, ApprovalNotFound],
  }),
  /** The user has the thread before them. Nothing happens if it has nothing new, or is gone. */
  HttpApiEndpoint.post("markThreadRead", "/threads/:threadId/read", {
    params: ThreadParams,
    success: HttpApiSchema.NoContent,
  }),
  /** What `rewindThread` would do to the thread's folder. */
  HttpApiEndpoint.get("getRewindOutlook", "/threads/:threadId/rewind", {
    params: ThreadParams,
    query: { turnId: Schema.String },
    success: RewindOutlook,
    error: [ThreadNotFound, TurnNotFound, GitCommandFailed],
  }),
  /**
   * Takes the thread back to before the turn `turnId`: the message it began with and all that came after it are
   * deleted for good, with the files sent in them and the delegates started since. The thread's folder is put back to
   * what it was when the turn began, whoever changed it since, if a checkpoint of that was kept (`RewindOutlook`).
   * Commits and branches stay as they are.
   */
  HttpApiEndpoint.post("rewindThread", "/threads/:threadId/rewind", {
    params: ThreadParams,
    payload: Schema.Struct({ turnId: Schema.String }),
    success: HttpApiSchema.NoContent,
    error: [ThreadNotFound, ThreadArchived, TurnInProgress, TurnNotFound, GitCommandFailed],
  }),
  /** Deletes the thread for good, with everything in the log about it and the files sent in it. */
  HttpApiEndpoint.delete("deleteThread", "/threads/:threadId", {
    params: ThreadParams,
    success: HttpApiSchema.NoContent,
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
) {}

/** A client uploads a file first, then names it in a message. `GET /attachments/:id` answers with its bytes. */
class AttachmentsApi extends HttpApiGroup.make("attachments", { topLevel: true }).add(
  HttpApiEndpoint.post("uploadAttachment", "/attachments", {
    query: { name: Schema.NonEmptyString, mimeType: Schema.String },
    payload: Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array()),
    success: Attachment,
    error: [AttachmentTooLarge, AttachmentSaveFailed],
  }),
) {}

export const WorktreeRemoval = Schema.Struct({
  /** Why deleting the branch failed; the worktree itself is removed either way. */
  branchError: Schema.optional(Schema.String),
});
export type WorktreeRemoval = typeof WorktreeRemoval.Type;

class RepositoriesApi extends HttpApiGroup.make("repositories", { topLevel: true }).add(
  /** Those that are listed, for the app's settings; the UI has them from `/events`. */
  HttpApiEndpoint.get("listRepositories", "/repositories", {
    success: Schema.Struct({ repositories: Schema.Array(RepositoryState) }),
  }),
  /** Adds a folder that is there. With `initGit`, a Git repository is made in it first if it has none. */
  HttpApiEndpoint.post("addRepository", "/repositories", {
    payload: Schema.Struct({ cwd: Schema.NonEmptyString, initGit: Schema.optionalKey(Schema.Boolean) }),
    success: Schema.Struct({ cwd: Schema.String, seq: Schema.Int }),
    error: [InvalidRepositoryPath, RepositoryNeedsGit, RepositorySetupFailed],
  }),
  /** Makes the folder `cwd`, with a Git repository in it, and adds it. */
  HttpApiEndpoint.post("createRepository", "/repositories/new", {
    payload: Schema.Struct({ cwd: Schema.NonEmptyString }),
    success: Schema.Struct({ cwd: Schema.String, seq: Schema.Int }),
    error: [InvalidRepositoryPath, RepositoryFolderExists, RepositorySetupFailed],
  }),
  HttpApiEndpoint.delete("removeRepository", "/repositories", {
    query: { cwd: Schema.NonEmptyString },
    success: HttpApiSchema.NoContent,
    error: [RepositoryNotFound, InvalidRepositoryPath],
  }),
  /** With a blank name the repository goes by its folder's again. The folder itself is left alone. */
  HttpApiEndpoint.put("renameRepository", "/repositories/name", {
    payload: Schema.Struct({ cwd: Schema.NonEmptyString, name: Schema.String }),
    success: HttpApiSchema.NoContent,
    error: [RepositoryNotFound, InvalidRepositoryPath],
  }),
  /** Sets the repository's commands. One of only blanks is none. */
  HttpApiEndpoint.put("updateRepositoryCommands", "/repositories/commands", {
    payload: Schema.Struct({
      cwd: Schema.NonEmptyString,
      commands: RepositoryCommands,
    }),
    success: Schema.Struct({ commands: RepositoryCommands }),
    error: [RepositoryNotFound, InvalidRepositoryPath],
  }),
  HttpApiEndpoint.put("changeRepositoryIcon", "/repositories/icon", {
    payload: Schema.Struct({ cwd: Schema.NonEmptyString, icon: RepositoryIcon }),
    success: HttpApiSchema.NoContent,
    error: [RepositoryNotFound, InvalidRepositoryPath, InvalidRepositoryIcon],
  }),
  HttpApiEndpoint.post("createWorktree", "/repositories/worktrees", {
    payload: Schema.Struct({ repositoryCwd: Schema.NonEmptyString }),
    success: Schema.Struct({ path: Schema.String, branch: Schema.String, seq: Schema.Int }),
    error: [RepositoryNotFound, InvalidRepositoryPath, NotAGitRepository, WorktreeCreationFailed],
  }),
  /** Runs the repository's worktree setup again in an existing worktree. */
  HttpApiEndpoint.post("runWorktreeSetup", "/repositories/worktrees/setup", {
    payload: Schema.Struct({ path: Schema.NonEmptyString }),
    success: HttpApiSchema.NoContent,
    error: [WorktreeNotFound],
  }),
  /** Runs the repository's teardown command first, unless told not to, and removes nothing if that fails. */
  HttpApiEndpoint.delete("removeWorktree", "/repositories/worktrees", {
    query: { path: Schema.NonEmptyString, skipTeardown: Schema.optional(Schema.Literal("true")) },
    success: WorktreeRemoval,
    error: [WorktreeNotFound, WorktreeTeardownFailed, WorktreeRemovalFailed],
  }),
  /** Removes a worktree nothing was done in, after its teardown, and refuses any other. */
  HttpApiEndpoint.post("discardWorktree", "/repositories/worktrees/discard", {
    payload: Schema.Struct({ path: Schema.NonEmptyString }),
    success: WorktreeRemoval,
    error: [WorktreeNotFound, WorktreeInUse, WorktreeTeardownFailed, WorktreeRemovalFailed],
  }),
  /** Tells which worktree the client shows now, so it is not auto-deleted while in view. */
  HttpApiEndpoint.put("reportShownWorktree", "/repositories/worktrees/shown", {
    payload: Schema.Struct({
      clientId: Schema.NonEmptyString,
      path: Schema.NullOr(Schema.NonEmptyString),
    }),
    success: HttpApiSchema.NoContent,
  }),
) {}

const ProjectParams = { projectId: Schema.String };
const ProjectThreadParams = { ...ProjectParams, itemId: Schema.String };
const MemoParams = { ...ProjectParams, memoId: Schema.String };

/** One of the versions of a memo, by the event that saved it. */
export const ProjectMemoVersion = Schema.Struct({
  version: Schema.Int,
  title: Schema.String,
  text: Schema.String,
  at: Schema.String,
  by: Schema.NullOr(Schema.String),
});
export type ProjectMemoVersion = typeof ProjectMemoVersion.Type;

/** What a thread of a project took so far. */
export const ProjectThreadUsage = Schema.Struct({
  threadId: Schema.String,
  turns: Schema.Int,
  /** How long its agent worked. */
  durationMs: Schema.Int,
  /** What it would have cost without a plan; null for an agent that does not say. */
  costUsd: Schema.NullOr(Schema.Finite),
});
export type ProjectThreadUsage = typeof ProjectThreadUsage.Type;

/** What the user does with projects. What comes of it is told over `/events`. */
class ProjectsApi extends HttpApiGroup.make("projects", { topLevel: true }).add(
  HttpApiEndpoint.post("createProject", "/projects", {
    payload: Schema.Struct({
      name: Schema.String,
      goal: Schema.String,
      repositoryIds: Schema.Array(Schema.String),
      lead: ModelChoice,
    }),
    success: Schema.Struct({ projectId: Schema.String, folder: Schema.String, seq: Schema.Int }),
    error: [InvalidProject, ProviderUnavailable],
  }),
  HttpApiEndpoint.put("updateProject", "/projects/:projectId", {
    params: ProjectParams,
    payload: ProjectPatch,
    success: HttpApiSchema.NoContent,
    error: [ProjectNotFound, InvalidProject],
  }),
  /**
   * Has the server see now whether the threads that wait for the user still have something to merge. Answers before it
   * has: what it finds comes over `/events`.
   */
  HttpApiEndpoint.post("lookAtProjects", "/projects/look", {
    success: HttpApiSchema.NoContent,
  }),
  /** Deletes the project with its lead and memos. The other threads and their worktrees stay. */
  HttpApiEndpoint.delete("deleteProject", "/projects/:projectId", {
    params: ProjectParams,
    success: HttpApiSchema.NoContent,
  }),
  /** Stops all of the project's agents, and nothing starts by itself until it goes on. */
  HttpApiEndpoint.post("pauseProject", "/projects/:projectId/pause", {
    params: ProjectParams,
    success: HttpApiSchema.NoContent,
    error: ProjectNotFound,
  }),
  /** Has the project go on, with all threads that were cut short, also by the end of the app. */
  HttpApiEndpoint.post("resumeProject", "/projects/:projectId/resume", {
    params: ProjectParams,
    success: HttpApiSchema.NoContent,
    error: ProjectNotFound,
  }),
  /** Sets whether usage-stopped threads of the project resume automatically when the usage limit resets. */
  HttpApiEndpoint.put("setProjectUsageResume", "/projects/:projectId/usage-resume", {
    params: ProjectParams,
    payload: Schema.Struct({ resume: Schema.Boolean }),
    success: HttpApiSchema.NoContent,
    error: ProjectNotFound,
  }),
  /** Starts threads that the lead proposed, as soon as there is room for them. */
  HttpApiEndpoint.post("startProjectThreads", "/projects/:projectId/threads", {
    params: ProjectParams,
    payload: Schema.Struct({ itemIds: Schema.Array(Schema.String) }),
    success: HttpApiSchema.NoContent,
    error: ProjectNotFound,
  }),
  /** Takes a thread that was not started yet off the list. */
  HttpApiEndpoint.delete("declineProjectThread", "/projects/:projectId/threads/:itemId", {
    params: ProjectThreadParams,
    success: HttpApiSchema.NoContent,
    error: ProjectNotFound,
  }),
  /** Whether the user takes the thread's work for done. */
  HttpApiEndpoint.put("completeProjectThread", "/projects/:projectId/threads/:itemId/completed", {
    params: ProjectThreadParams,
    payload: Schema.Struct({ completed: Schema.Boolean }),
    success: HttpApiSchema.NoContent,
    error: ProjectNotFound,
  }),
  /** Has the lead no longer wait for anything. What it waited for goes on. */
  HttpApiEndpoint.delete("clearProjectWaits", "/projects/:projectId/waits", {
    params: ProjectParams,
    success: HttpApiSchema.NoContent,
    error: ProjectNotFound,
  }),
  /** Approves or declines actions that the lead proposed, running each approved action on the server. */
  HttpApiEndpoint.post("settleProjectActions", "/projects/:projectId/actions", {
    params: ProjectParams,
    payload: Schema.Struct({
      actionIds: Schema.NonEmptyArray(Schema.String),
      approved: Schema.Boolean,
    }),
    success: HttpApiSchema.NoContent,
    error: ProjectNotFound,
  }),
  /** All the versions of a memo, the newest first. */
  HttpApiEndpoint.get("getProjectMemo", "/projects/:projectId/memos/:memoId", {
    params: MemoParams,
    success: Schema.Struct({ versions: Schema.NonEmptyArray(ProjectMemoVersion) }),
    error: ProjectMemoNotFound,
  }),
  /** Saves a memo of the user's. Without a `memoId` it is a new one. */
  HttpApiEndpoint.post("saveProjectMemo", "/projects/:projectId/memos", {
    params: ProjectParams,
    payload: Schema.Struct({
      memoId: Schema.optional(Schema.String),
      title: Schema.String,
      text: Schema.String,
      /** The version that was edited. It fails if there is a newer one. */
      base: Schema.optional(Schema.Int),
    }),
    success: Schema.Struct({ memoId: Schema.String }),
    error: [ProjectNotFound, InvalidProject, ProjectMemoNotFound, ProjectMemoChanged],
  }),
  HttpApiEndpoint.delete("deleteProjectMemo", "/projects/:projectId/memos/:memoId", {
    params: MemoParams,
    success: HttpApiSchema.NoContent,
    error: ProjectNotFound,
  }),
  HttpApiEndpoint.get("getProjectUsage", "/projects/:projectId/usage", {
    params: ProjectParams,
    success: Schema.Struct({ threads: Schema.Array(ProjectThreadUsage) }),
    error: ProjectNotFound,
  }),
) {}

/** What the app's settings window reads and writes (`apps/macos`). The UI gets each change from `/events`. */
class SettingsApi extends HttpApiGroup.make("settings", { topLevel: true }).add(
  HttpApiEndpoint.get("getSettings", "/settings", {
    success: Schema.Struct({ settings: Settings }),
  }),
  HttpApiEndpoint.put("updateSettings", "/settings", {
    payload: Schema.Struct(Struct.omit(SettingsUpdated.fields, ["_tag"])),
    success: Schema.Struct({ settings: Settings }),
    error: InvalidSettings,
  }),
) {}

/** The apps on this machine that hiramake can add its MCP server to. */
export const McpApps = ["claude-code", "codex", "cursor", "claude-desktop"] as const;
export const McpApp = Schema.Literals(McpApps);
export type McpApp = typeof McpApp.Type;

export const McpConnection = Schema.Struct({
  app: McpApp,
  name: Schema.String,
  /** The app's own settings have hiramake's MCP server. */
  connected: Schema.Boolean,
  /** When an agent in it last called hiramake; null if none has. */
  lastUsedAt: Schema.NullOr(Schema.String),
});
export type McpConnection = typeof McpConnection.Type;

export const McpConnections = Schema.Struct({
  /** Of the apps that are installed. */
  apps: Schema.Array(McpConnection),
  /** What any other app is to run. */
  command: Schema.String,
});
export type McpConnections = typeof McpConnections.Type;

/** The settings of the other app could not be read or changed. */
export class McpConnectionFailed extends Schema.TaggedError<McpConnectionFailed>()(
  "McpConnectionFailed",
  { message: Schema.String },
  { httpApiStatus: 500 },
) {}

/** Which other apps may use hiramake. Only the app's settings window asks. */
class McpConnectionsApi extends HttpApiGroup.make("mcpConnections", { topLevel: true }).add(
  HttpApiEndpoint.get("getMcpConnections", "/mcp-connections", { success: McpConnections }),
  /** Adds hiramake's MCP server to the app's own settings, or takes it out. */
  HttpApiEndpoint.put("setMcpConnection", "/mcp-connections/:app", {
    params: { app: McpApp },
    payload: Schema.Struct({ connected: Schema.Boolean }),
    success: McpConnections,
    error: McpConnectionFailed,
  }),
) {}

class ProvidersApi extends HttpApiGroup.make("providers", { topLevel: true }).add(
  HttpApiEndpoint.get("listProviderModels", "/providers/models", {
    success: ProviderModelsResponse,
  }),
  HttpApiEndpoint.post("refreshProviderModels", "/providers/models/refresh", {
    success: ProviderModelsResponse,
  }),
  /** Those of one agent, which wait for no other: each agent is started for them, and one may hang. */
  HttpApiEndpoint.get("getProviderModels", "/providers/:provider/models", {
    params: { provider: ProviderKind },
    success: ProviderCatalogEntry,
  }),
  HttpApiEndpoint.get("listProviderSkills", "/providers/:provider/skills", {
    params: { provider: ProviderKind },
    query: {
      /** The folder the skills are read for: a repository can bring its own. */
      cwd: Schema.NonEmptyString,
      /** Waits for the list as it is now. Without it, one read before comes at once, however old it is. */
      current: Schema.optional(Schema.Literal("true")),
    },
    success: Schema.Struct({ skills: Schema.Array(ProviderSkill) }),
    error: ProviderSkillsFailed,
  }),
  HttpApiEndpoint.get("listAgentClis", "/providers/cli", {
    success: Schema.Struct({ clis: Schema.Array(AgentCli) }),
  }),
  /** Answers once the update is over, which can take minutes. It goes on if the client does not wait for it. */
  HttpApiEndpoint.post("updateAgentCli", "/providers/:provider/cli/update", {
    params: { provider: ProviderKind },
    success: AgentCliUpdate,
    error: [ProviderUnavailable, AgentCliUpdateFailed],
  }),
  /** Can be asked often: the server asks the agent only when it may have changed. */
  HttpApiEndpoint.get("getProviderUsage", "/providers/:provider/usage", {
    params: { provider: ProviderKind },
    success: ProviderUsage,
  }),
) {}

class GitApi extends HttpApiGroup.make("git", { topLevel: true }).add(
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
  HttpApiEndpoint.get("getGitChanges", "/git/changes", {
    query: { path: Schema.NonEmptyString },
    success: GitChanges,
    error: [WorktreeNotFound, NotAGitRepository, GitCommandFailed],
  }),
  HttpApiEndpoint.get("getGitTurns", "/git/turns", {
    query: { path: Schema.NonEmptyString },
    success: GitTurns,
    error: [WorktreeNotFound, NotAGitRepository, GitCommandFailed],
  }),
  HttpApiEndpoint.get("getGitCommits", "/git/commits", {
    query: { path: Schema.NonEmptyString },
    success: GitCommits,
    error: [WorktreeNotFound, NotAGitRepository, GitCommandFailed],
  }),
  /** What differs between two moments, in all files or in those of `files`. It changes nothing. */
  HttpApiEndpoint.post("compareGit", "/git/compare", {
    payload: Schema.Struct({
      path: Schema.NonEmptyString,
      ...GitSpan.fields,
      files: Schema.optional(
        Schema.Array(Schema.Struct({ path: Schema.NonEmptyString, origPath: Schema.NullOr(Schema.NonEmptyString) })),
      ),
    }),
    success: GitComparison,
    error: [WorktreeNotFound, NotAGitRepository, GitCommandFailed],
  }),
  /** A file as it was in `at`. */
  HttpApiEndpoint.get("readPastFile", "/git/past-file", {
    query: { path: Schema.NonEmptyString, at: GitOid, file: Schema.NonEmptyString },
    success: FileContent,
    error: [WorktreeNotFound, NotAGitRepository, FileNotFound, GitCommandFailed],
  }),
  /** Keeps that the user has looked through what differs in the file, or that they are to do so again. */
  HttpApiEndpoint.post("reviewFile", "/git/review", {
    payload: Schema.Struct({
      path: Schema.NonEmptyString,
      file: Schema.NonEmptyString,
      ...GitSpan.fields,
      reviewed: Schema.Boolean,
    }),
    success: HttpApiSchema.NoContent,
    error: [WorktreeNotFound, NotAGitRepository, GitCommandFailed],
  }),
  /**
   * Takes what differs between `from` and `to` out of the folder again, in all files or in those of `files`. What has
   * changed in them since `to` stays. Gives the folder before and after: put back from one to the other, all is as it
   * was. Not while a turn runs in the folder.
   */
  HttpApiEndpoint.post("putBackFiles", "/git/put-back", {
    payload: Schema.Struct({
      path: Schema.NonEmptyString,
      ...GitSpan.fields,
      files: Schema.optional(Schema.Array(GitFileToPutBack)),
    }),
    success: GitSpan,
    error: [WorktreeNotFound, NotAGitRepository, TurnInProgress, FilesChangedSince, GitCommandFailed],
  }),
  HttpApiEndpoint.get("getGitBranchChanges", "/git/branch", {
    query: { path: Schema.NonEmptyString },
    success: GitBranchChanges,
    error: [WorktreeNotFound, NotAGitRepository, BaseBranchNotFound, GitCommandFailed],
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
   * Fetches each repository's remote and fast-forwards its main worktree to the remote's, unless that was done a moment
   * ago, is still being done or the `pullMainWorktree` setting is off. Answers before it is done: what changes is told
   * over `/events` (`GitRefsUpdated`).
   */
  HttpApiEndpoint.post("pullMainWorktrees", "/git/pull-main-worktrees", {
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
  HttpApiEndpoint.get("listFiles", "/git/tree", {
    query: { path: Schema.NonEmptyString },
    success: FileList,
    error: [WorktreeNotFound, NotAGitRepository, GitCommandFailed],
  }),
  /** What is right in a folder of the worktree, whether git knows of it or not. */
  HttpApiEndpoint.get("listFolder", "/git/folder", {
    query: { path: Schema.NonEmptyString, folder: Schema.NonEmptyString },
    success: Schema.Struct({ entries: Schema.Array(FileEntry) }),
    error: [WorktreeNotFound, NotAGitRepository, InvalidGitFilePath, FileNotFound, FileReadFailed],
  }),
  HttpApiEndpoint.get("readFile", "/git/file", {
    query: { path: Schema.NonEmptyString, file: Schema.NonEmptyString },
    success: FileContent,
    error: [WorktreeNotFound, NotAGitRepository, InvalidGitFilePath, FileNotFound, FileReadFailed],
  }),
) {}

/** Which pull request is meant, so that nothing is done to another one that the page does not know of yet. */
const PullRequestTarget = { path: Schema.NonEmptyString, number: Schema.Int };
const PullRequestErrors = [WorktreeNotFound, PullRequestNotFound, GitHubFailed] as const;

/** The pull request of a worktree's branch. What changes is told over `/events` (`PullRequestUpdated`). */
class PullRequestsApi extends HttpApiGroup.make("pullRequests", { topLevel: true }).add(
  /**
   * What is known, without waiting for GitHub, which the server asks by itself, also now if that is old. Null if
   * nothing is yet: a `PullRequestUpdated` tells when.
   */
  HttpApiEndpoint.get("getPullRequest", "/pull-request", {
    query: { path: Schema.NonEmptyString },
    success: Schema.NullOr(WorktreePullRequest),
    error: WorktreeNotFound,
  }),
  /** Asks GitHub now. */
  HttpApiEndpoint.post("refreshPullRequest", "/pull-request/refresh", {
    payload: Schema.Struct({ path: Schema.NonEmptyString }),
    success: WorktreePullRequest,
    error: WorktreeNotFound,
  }),
  HttpApiEndpoint.post("mergePullRequest", "/pull-request/merge", {
    payload: Schema.Struct({
      ...PullRequestTarget,
      /** The last commit the user knows of. GitHub refuses if there is another. */
      headOid: Schema.String,
      method: MergeMethod,
      /** Has GitHub merge it once nothing blocks it. */
      auto: Schema.Boolean,
    }),
    /** Not merged yet: as when `auto`, or where the repository has a queue for it. */
    success: Schema.Struct({ merged: Schema.Boolean }),
    error: PullRequestErrors,
  }),
  HttpApiEndpoint.post("cancelAutoMerge", "/pull-request/cancel-auto-merge", {
    payload: Schema.Struct(PullRequestTarget),
    success: HttpApiSchema.NoContent,
    error: PullRequestErrors,
  }),
  /** Takes the draft for ready to be reviewed. */
  HttpApiEndpoint.post("markPullRequestReady", "/pull-request/ready", {
    payload: Schema.Struct(PullRequestTarget),
    success: HttpApiSchema.NoContent,
    error: PullRequestErrors,
  }),
  /** Runs the failed jobs of GitHub Actions again. */
  HttpApiEndpoint.post("rerunFailedChecks", "/pull-request/rerun-checks", {
    payload: Schema.Struct(PullRequestTarget),
    success: HttpApiSchema.NoContent,
    error: PullRequestErrors,
  }),
) {}

class TerminalsApi extends HttpApiGroup.make("terminals", { topLevel: true }).add(
  HttpApiEndpoint.get("listTerminals", "/terminals", {
    query: { cwd: Schema.optional(Schema.NonEmptyString) },
    success: Schema.Struct({ terminals: Schema.Array(TerminalInfo) }),
  }),
  /** Starts the terminal, unless it already runs there. The caller names it, so it can ask again for the one it has. */
  HttpApiEndpoint.put("openTerminal", "/terminals/:terminalId", {
    params: { terminalId: Schema.NonEmptyString },
    payload: Schema.Struct({
      cwd: Schema.NonEmptyString,
    }),
    success: TerminalInfo,
    error: [WorktreeNotFound, TerminalCreationFailed],
  }),
  /** Starts one of the repository's run commands in the folder, unless it already runs there. */
  HttpApiEndpoint.post("startRun", "/terminals/run", {
    payload: Schema.Struct({ cwd: Schema.NonEmptyString, runId: Schema.NonEmptyString }),
    success: TerminalInfo,
    error: [WorktreeNotFound, TerminalCreationFailed],
  }),
  /** Ends what runs in it, as Ctrl+C does, and answers once it has. Its output stays until it is closed. */
  HttpApiEndpoint.post("stopTerminal", "/terminals/:terminalId/stop", {
    params: { terminalId: Schema.String },
    success: HttpApiSchema.NoContent,
    error: TerminalNotFound,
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
class LoginApi extends HttpApiGroup.make("login", { topLevel: true }).add(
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
class HostApi extends HttpApiGroup.make("host", { topLevel: true }).add(
  HttpApiEndpoint.get("getHost", "/host", {
    success: Schema.Struct({ homeDir: Schema.String }),
  }),
  /** Every process of hiramake and of what runs in it, with what each uses. */
  HttpApiEndpoint.get("getResources", "/host/resources", {
    success: Resources,
  }),
  /**
   * Ends them, and answers once they are gone. A thread goes on with its next message. What is of hiramake itself, or has
   * ended already, is passed over.
   */
  HttpApiEndpoint.post("stopResources", "/host/resources/stop", {
    payload: ResourceTarget,
    success: HttpApiSchema.NoContent,
  }),
  /** Shows the system's dialog to pick a folder, and answers when it is closed: null if nothing was picked. */
  HttpApiEndpoint.post("pickDirectory", "/host/pick-directory", {
    success: Schema.Struct({ path: Schema.NullOr(Schema.String) }),
    error: HostActionFailed,
  }),
  /** Shows the system's dialog to name a new folder and pick where it goes. It makes none. */
  HttpApiEndpoint.post("pickNewFolder", "/host/pick-new-folder", {
    success: Schema.Struct({ path: Schema.NullOr(Schema.String) }),
    error: HostActionFailed,
  }),
  /** The folders in `path`, or in the user's home folder. The phone has no dialog of this machine's. */
  HttpApiEndpoint.get("listFolders", "/host/folders", {
    query: { path: Schema.optional(Schema.NonEmptyString) },
    success: HostFolder,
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
  /** Sets the display language the server uses for dialogs, errors, notifications, and Git action prompts. */
  HttpApiEndpoint.put("setLanguage", "/host/language", {
    payload: Schema.Struct({ language: Language }),
    success: HttpApiSchema.NoContent,
  }),
) {}

/** Which phones may use this server. Only this machine is told, never a phone (`RequestGuard.ts`). */
class MobileApi extends HttpApiGroup.make("mobile", { topLevel: true }).add(
  HttpApiEndpoint.get("getMobile", "/mobile", { success: MobileState }),
  HttpApiEndpoint.put("updateMobile", "/mobile", {
    payload: MobilePatch,
    success: MobileState,
    error: InvalidMobileSettings,
  }),
  /** Makes a link that lets a phone in, in place of any before. */
  HttpApiEndpoint.post("startPairing", "/mobile/pairing", { success: Pairing, error: InvalidMobileSettings }),
  HttpApiEndpoint.delete("stopPairing", "/mobile/pairing", { success: HttpApiSchema.NoContent }),
  HttpApiEndpoint.put("renameDevice", "/mobile/devices/:deviceId", {
    params: { deviceId: Schema.String },
    payload: Schema.Struct({ name: Schema.String }),
    success: MobileState,
    error: DeviceNotFound,
  }),
  /** Its token is no good from then on, and what it has open ends. */
  HttpApiEndpoint.delete("removeDevice", "/mobile/devices/:deviceId", {
    params: { deviceId: Schema.String },
    success: MobileState,
  }),
) {}

/** What a phone does for itself. All but `pair` go by the token it was given. */
class DeviceApi extends HttpApiGroup.make("device", { topLevel: true }).add(
  /** Trades the code of a link, once, for a token. A phone needs none for it. */
  HttpApiEndpoint.post("pair", "/device/pair", {
    payload: Schema.Struct({ code: Schema.String, name: Schema.String }),
    success: Paired,
    error: InvalidLoginCode,
  }),
  HttpApiEndpoint.get("getMobileHost", "/device/host", { success: MobileHost }),
  HttpApiEndpoint.put("setPushAddress", "/device/push", {
    payload: PushAddress,
    success: HttpApiSchema.NoContent,
    error: DeviceNotFound,
  }),
  HttpApiEndpoint.delete("leave", "/device", { success: HttpApiSchema.NoContent, error: DeviceNotFound }),
) {}

export class Api extends HttpApi.make("hiramake").add(
  LoginApi,
  HostApi,
  ThreadsApi,
  AttachmentsApi,
  RepositoriesApi,
  ProjectsApi,
  SettingsApi,
  McpConnectionsApi,
  ProvidersApi,
  GitApi,
  PullRequestsApi,
  TerminalsApi,
  MobileApi,
  DeviceApi,
) {}
