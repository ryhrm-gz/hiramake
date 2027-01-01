import { Schema } from "effect";
import { type Language } from "@hiramake/i18n";
import { currentLanguage, t } from "../services/AppLanguage";
import {
  type AppEvent,
  Attachment,
  Delegate,
  DelegateReport,
  formatJson,
  GitAction,
  GitBranchFile,
  OutputCut,
  ProjectActionsProposed,
  ProjectMessage,
  ProjectThreadsProposed,
  type StoredEvent,
  UnavailableMcpServer,
  UsageNote,
} from "@hiramake/protocol";

export const UserMessageItem = Schema.TaggedStruct("UserMessage", {
  id: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  attachments: Schema.Array(Attachment),
  /** The git action whose prompt the text is. */
  gitAction: Schema.optional(GitAction),
  /** The thread whose agent sent it, in the user's place. */
  fromThread: Schema.optional(Schema.String),
  /** The app whose agent sent it for the user. */
  fromApp: Schema.optional(Schema.String),
  /** The agent gave it to a subagent, whose thread it is the first message of. */
  delegated: Schema.optional(Schema.Boolean),
  /** It was sent while its turn ran, which another message had begun. */
  steered: Schema.optional(Schema.Boolean),
  /** The lead of the project wrote it, who has the thread do this. */
  request: Schema.optional(Schema.Struct({ doneWhen: Schema.String })),
  at: Schema.String,
});
export type UserMessageItem = typeof UserMessageItem.Type;

const streamedFields = {
  id: Schema.String,
  turnId: Schema.String,
  text: Schema.String,
  streaming: Schema.Boolean,
  parentToolUseId: Schema.NullOr(Schema.String),
  at: Schema.String,
};

export const ThinkingItem = Schema.TaggedStruct("Thinking", streamedFields);
export type ThinkingItem = typeof ThinkingItem.Type;

export const AssistantMessageItem = Schema.TaggedStruct("AssistantMessage", streamedFields);
export type AssistantMessageItem = typeof AssistantMessageItem.Type;

/** The rest of an output that is only a preview. `seq` is what the whole of it is asked for with. */
export const PreviewCut = Schema.Struct({ seq: Schema.Int, ...OutputCut.fields });
export type PreviewCut = typeof PreviewCut.Type;

export const ToolCallItem = Schema.TaggedStruct("ToolCall", {
  id: Schema.String,
  turnId: Schema.String,
  toolUseId: Schema.String,
  name: Schema.String,
  inputJson: Schema.String,
  /** `interrupted`: its turn was over before it was. */
  status: Schema.Literals(["running", "completed", "error", "interrupted"]),
  output: Schema.NullOr(Schema.String),
  cut: Schema.optional(PreviewCut),
  parentToolUseId: Schema.NullOr(Schema.String),
  startedAt: Schema.String,
  at: Schema.String,
});
export type ToolCallItem = typeof ToolCallItem.Type;

/** What changed in a thread's folder during a turn. */
export const TurnFiles = Schema.Struct({
  files: Schema.Int,
  additions: Schema.Int,
  deletions: Schema.Int,
  /** The files, or the first `MAX_TURN_FILES` of them. Null for a turn from before the log named them. */
  list: Schema.NullOr(Schema.Array(GitBranchFile)),
});
export type TurnFiles = typeof TurnFiles.Type;

export const TurnSummaryItem = Schema.TaggedStruct("TurnSummary", {
  id: Schema.String,
  turnId: Schema.String,
  status: Schema.Literals(["completed", "interrupted", "error"]),
  error: Schema.NullOr(Schema.String),
  costUsd: Schema.NullOr(Schema.Number),
  durationMs: Schema.NullOr(Schema.Number),
  /** What changed in the thread's folder during the turn; null if nothing did, and until the server has told. */
  changes: Schema.NullOr(TurnFiles),
  at: Schema.String,
});
export type TurnSummaryItem = typeof TurnSummaryItem.Type;

export const ErrorNoticeItem = Schema.TaggedStruct("ErrorNotice", {
  id: Schema.String,
  message: Schema.String,
  at: Schema.String,
});
export type ErrorNoticeItem = typeof ErrorNoticeItem.Type;

/** The agent had lost the thread's session and was given the conversation again. */
export const SessionRebuiltItem = Schema.TaggedStruct("SessionRebuilt", {
  id: Schema.String,
  at: Schema.String,
});
export type SessionRebuiltItem = typeof SessionRebuiltItem.Type;

/** The agent has to do without these MCP servers of the user's. */
export const McpServersUnavailableItem = Schema.TaggedStruct("McpServersUnavailable", {
  id: Schema.String,
  servers: Schema.Array(UnavailableMcpServer),
  at: Schema.String,
});
export type McpServersUnavailableItem = typeof McpServersUnavailableItem.Type;

/** The agent goes on with a summary of what was said before. */
export const ContextCompactedItem = Schema.TaggedStruct("ContextCompacted", {
  id: Schema.String,
  beforeTokens: Schema.Int,
  afterTokens: Schema.NullOr(Schema.Int),
  at: Schema.String,
});
export type ContextCompactedItem = typeof ContextCompactedItem.Type;

/** Another model at work for the thread's agent, in a thread of its own. */
export const DelegateItem = Schema.TaggedStruct("Delegate", {
  id: Schema.String,
  delegate: Delegate,
  status: Schema.Literals(["running", "completed", "error", "interrupted"]),
  startedAt: Schema.String,
  at: Schema.String,
});
export type DelegateItem = typeof DelegateItem.Type;

/** The agent was given what a delegate reports, and goes on with it. */
export const DelegateReportItem = Schema.TaggedStruct("DelegateReport", {
  id: Schema.String,
  turnId: Schema.String,
  report: DelegateReport,
  at: Schema.String,
});
export type DelegateReportItem = typeof DelegateReportItem.Type;

/** The server told the agent to stop on account of the user's plan, or to go on after that. */
export const UsageNoteItem = Schema.TaggedStruct("UsageNote", {
  id: Schema.String,
  turnId: Schema.String,
  note: UsageNote,
  at: Schema.String,
});
export type UsageNoteItem = typeof UsageNoteItem.Type;

/** The lead of a project wants these threads, which wait for the user unless the project starts them at once. */
export const ThreadsProposedItem = Schema.TaggedStruct("ThreadsProposed", {
  id: Schema.String,
  turnId: Schema.String,
  /** What the lead wants to do once they are done. */
  note: Schema.String,
  threads: ProjectThreadsProposed.fields.items,
  at: Schema.String,
});
export type ThreadsProposedItem = typeof ThreadsProposedItem.Type;

/** High-impact actions the lead proposes for the user to approve before the server runs them. */
export const ActionsProposedItem = Schema.TaggedStruct("ActionsProposed", {
  id: Schema.String,
  turnId: Schema.String,
  note: Schema.String,
  actions: ProjectActionsProposed.fields.actions,
  at: Schema.String,
});
export type ActionsProposedItem = typeof ActionsProposedItem.Type;

/** Why the server had an agent of a project go on. */
export const ProjectNoteItem = Schema.TaggedStruct("ProjectNote", {
  id: Schema.String,
  turnId: Schema.String,
  message: ProjectMessage,
  at: Schema.String,
});
export type ProjectNoteItem = typeof ProjectNoteItem.Type;

/** What there was to tell when the server had a look at the project by itself. */
export const PatrolReportItem = Schema.TaggedStruct("PatrolReport", {
  id: Schema.String,
  text: Schema.String,
  at: Schema.String,
});
export type PatrolReportItem = typeof PatrolReportItem.Type;

export const TimelineItem = Schema.Union([
  UserMessageItem,
  ThinkingItem,
  AssistantMessageItem,
  ToolCallItem,
  TurnSummaryItem,
  ErrorNoticeItem,
  SessionRebuiltItem,
  McpServersUnavailableItem,
  ContextCompactedItem,
  DelegateItem,
  DelegateReportItem,
  UsageNoteItem,
  ThreadsProposedItem,
  ActionsProposedItem,
  ProjectNoteItem,
  PatrolReportItem,
]);
export type TimelineItem = typeof TimelineItem.Type;

/** How a tool call, or a delegate's work, is. */
export const toolCallStatusLabel = (status: ToolCallItem["status"], language: Language = currentLanguage()): string => {
  const tr = t(language);
  switch (status) {
    case "interrupted":
      return tr("thread.turnInterrupted");
    case "running":
      return tr("common.running");
    case "completed":
      return tr("thread.turnCompleted");
    case "error":
      return tr("thread.turnError");
  }
};

/** How a turn ended that did not complete: one that did says nothing. */
export const turnStatusLabel = (
  status: Exclude<TurnSummaryItem["status"], "completed">,
  language: Language = currentLanguage(),
): string => {
  const tr = t(language);
  switch (status) {
    case "interrupted":
      return tr("thread.turnInterrupted");
    case "error":
      return tr("thread.turnError");
  }
};

/** The agent's own stream, or a subagent's, in one turn. */
interface Source {
  readonly turnId: string;
  readonly parentToolUseId: string | null;
}

const sourceOf = (event: { readonly turnId: string; readonly parentToolUseId?: string | undefined }): Source => ({
  turnId: event.turnId,
  parentToolUseId: event.parentToolUseId ?? null,
});

type StreamedItem = ThinkingItem | AssistantMessageItem;

const isStreaming = (item: TimelineItem | undefined, source: Source, tag: StreamedItem["_tag"]): item is StreamedItem =>
  item !== undefined &&
  item._tag === tag &&
  item.streaming &&
  item.turnId === source.turnId &&
  item.parentToolUseId === source.parentToolUseId;

/** A turn's summary comes after `closeTurn`, so nothing before one is still streaming or running. */
const isTurnSummary = (item: TimelineItem): boolean => item._tag === "TurnSummary";

const closeStreaming = (
  items: Array<TimelineItem>,
  closes: (item: StreamedItem) => boolean,
  thoughtsEndAt: string | null = null,
): void => {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (isTurnSummary(item)) return;
    if ((item._tag === "AssistantMessage" || item._tag === "Thinking") && item.streaming && closes(item)) {
      const at = item._tag === "Thinking" && thoughtsEndAt !== null ? thoughtsEndAt : item.at;
      items[i] = { ...item, streaming: false, at };
    }
  }
};

const closeStreamingOf = (items: Array<TimelineItem>, source: Source, tag?: StreamedItem["_tag"]): void =>
  closeStreaming(
    items,
    (item) =>
      item.turnId === source.turnId &&
      item.parentToolUseId === source.parentToolUseId &&
      (tag === undefined || item._tag === tag),
  );

/**
 * Nothing of a turn that is over goes on, also what never told its end, as when the agent was stopped. A thought may
 * have told nothing since its start, so it lasted until `endedAt`; null if that is not known.
 */
const closeTurn = (items: Array<TimelineItem>, endedAt: string | null): void => {
  closeStreaming(items, () => true, endedAt);
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (isTurnSummary(item)) return;
    if (item._tag === "ToolCall" && item.status === "running") items[i] = { ...item, status: "interrupted" };
  }
};

/**
 * When the turn ended. Null for one that was cut off with the server, which tells its end only when it runs again,
 * maybe hours later: no agent gives an interrupted turn an error without how long it took.
 */
const turnEndedAt = (
  { status, error, durationMs }: Extract<AppEvent, { readonly _tag: "TurnCompleted" }>,
  at: string,
): string | null => (status === "interrupted" && error !== undefined && durationMs === undefined ? null : at);

/** The index of what `source` is still writing; -1 if there is none. Others may have written since. */
const findStreaming = (items: ReadonlyArray<TimelineItem>, tag: StreamedItem["_tag"], source: Source): number =>
  items.findLastIndex((item) => isStreaming(item, source, tag));

const findToolCall = (items: ReadonlyArray<TimelineItem>, toolUseId: string): number =>
  items.findLastIndex((item) => item._tag === "ToolCall" && item.toolUseId === toolUseId);

const otherThan = (tag: StreamedItem["_tag"]): StreamedItem["_tag"] =>
  tag === "Thinking" ? "AssistantMessage" : "Thinking";

const streamed = (
  tag: StreamedItem["_tag"],
  { seq, at }: StoredEvent,
  source: Source,
  text: string,
  streaming: boolean,
): StreamedItem => ({ _tag: tag, id: `seq-${seq}`, ...source, text, streaming, at });

const applyDelta = (
  items: Array<TimelineItem>,
  tag: StreamedItem["_tag"],
  stored: StoredEvent,
  source: Source,
  text: string,
) => {
  closeStreamingOf(items, source, otherThan(tag));
  const index = findStreaming(items, tag, source);
  const existing = items[index];
  if (isStreaming(existing, source, tag)) {
    items[index] = { ...existing, text: existing.text + text, at: stored.at };
  } else {
    items.push(streamed(tag, stored, source, text, true));
  }
};

const applyCompleted = (
  items: Array<TimelineItem>,
  tag: StreamedItem["_tag"],
  stored: StoredEvent,
  source: Source,
  text: string,
) => {
  closeStreamingOf(items, source, otherThan(tag));
  const index = findStreaming(items, tag, source);
  const existing = items[index];
  if (isStreaming(existing, source, tag)) {
    items[index] = { ...existing, text, streaming: false, at: stored.at };
  } else {
    items.push(streamed(tag, stored, source, text, false));
  }
};

/** Changes `items` in place; false if the event shows nothing in a timeline. */
const applyEvent = (items: Array<TimelineItem>, stored: StoredEvent): boolean => {
  const { at, event } = stored;
  const id = `seq-${stored.seq}`;
  switch (event._tag) {
    case "TurnStarted":
    case "TurnSteered":
      if (event.report !== undefined) {
        items.push({ _tag: "DelegateReport", id, turnId: event.turnId, report: event.report, at });
        return true;
      }
      if (event.usage !== undefined) {
        items.push({ _tag: "UsageNote", id, turnId: event.turnId, note: event.usage, at });
        return true;
      }
      // The greeting it leads to says enough.
      if (event.project?._tag === "Welcome") return false;
      if (event.project !== undefined && event.project._tag !== "Request") {
        items.push({ _tag: "ProjectNote", id, turnId: event.turnId, message: event.project, at });
        return true;
      }
      items.push({
        _tag: "UserMessage",
        id,
        turnId: event.turnId,
        text: event.text,
        attachments: event.attachments ?? [],
        ...(event.gitAction !== undefined ? { gitAction: event.gitAction } : {}),
        ...(event.fromThread !== undefined ? { fromThread: event.fromThread } : {}),
        ...(event.fromApp !== undefined ? { fromApp: event.fromApp } : {}),
        ...(event._tag === "TurnSteered" ? { steered: true } : {}),
        ...(event.project !== undefined ? { request: { doneWhen: event.project.doneWhen } } : {}),
        at,
      });
      return true;
    // The message that the turn began with is the first of the turn here, and all after it is gone with it.
    case "ThreadRewound": {
      const index = items.findIndex((item) => "turnId" in item && item.turnId === event.turnId);
      if (index < 0) return false;
      items.length = index;
      return true;
    }
    case "ThinkingDelta":
      applyDelta(items, "Thinking", stored, sourceOf(event), event.text);
      return true;
    case "ThinkingCompleted":
      applyCompleted(items, "Thinking", stored, sourceOf(event), event.text);
      return true;
    case "MessageDelta":
      applyDelta(items, "AssistantMessage", stored, sourceOf(event), event.text);
      return true;
    case "MessageCompleted":
      applyCompleted(items, "AssistantMessage", stored, sourceOf(event), event.text);
      return true;
    case "ToolStarted": {
      const source = sourceOf(event);
      closeStreamingOf(items, source);
      items.push({
        _tag: "ToolCall",
        id,
        ...source,
        toolUseId: event.toolUseId,
        name: event.name,
        inputJson: formatJson(event.input),
        status: "running",
        output: null,
        startedAt: at,
        at,
      });
      return true;
    }
    case "SubagentResumed": {
      const index = findToolCall(items, event.toolUseId);
      const existing = items[index];
      if (existing?._tag !== "ToolCall") return false;
      const { cut: _, ...call } = existing;
      items[index] = { ...call, status: "running", output: null, startedAt: at, at };
      return true;
    }
    case "ToolCompleted": {
      const status = event.isError ? "error" : "completed";
      const output = {
        output: event.output,
        ...(event.cut !== undefined ? { cut: { seq: stored.seq, ...event.cut } } : {}),
      };
      const index = findToolCall(items, event.toolUseId);
      const existing = items[index];
      if (existing?._tag === "ToolCall") {
        items[index] = { ...existing, status, ...output, at };
      } else {
        items.push({
          _tag: "ToolCall",
          id,
          ...sourceOf(event),
          toolUseId: event.toolUseId,
          name: "Tool",
          inputJson: "{}",
          status,
          ...output,
          startedAt: at,
          at,
        });
      }
      return true;
    }
    case "TurnCompleted":
      closeTurn(items, turnEndedAt(event, at));
      items.push({
        _tag: "TurnSummary",
        id,
        turnId: event.turnId,
        status: event.status,
        error: event.error ?? null,
        costUsd: event.costUsd ?? null,
        durationMs: event.durationMs ?? null,
        changes: null,
        at,
      });
      return true;
    case "TurnFilesChanged": {
      const index = items.findLastIndex((item) => item._tag === "TurnSummary" && item.turnId === event.turnId);
      const summary = items[index];
      if (summary?._tag !== "TurnSummary") return false;
      const { files, additions, deletions, list = null } = event;
      items[index] = { ...summary, changes: { files, additions, deletions, list } };
      return true;
    }
    case "DelegateStarted":
      items.push({ _tag: "Delegate", id, delegate: event.delegate, status: "running", startedAt: at, at });
      return true;
    case "DelegateEnded": {
      const index = items.findLastIndex(
        (item) => item._tag === "Delegate" && item.delegate.threadId === event.delegateId,
      );
      const existing = items[index];
      if (existing?._tag !== "Delegate") return false;
      items[index] = { ...existing, status: event.status, at };
      return true;
    }
    case "ProjectThreadsProposed": {
      const { turnId, note, items: threads } = event;
      items.push({ _tag: "ThreadsProposed", id, turnId, note, threads, at });
      return true;
    }
    case "ProjectActionsProposed": {
      const { turnId, note, actions } = event;
      items.push({ _tag: "ActionsProposed", id, turnId, note, actions, at });
      return true;
    }
    case "ProjectPatrolled":
      if (event.report === null) return false;
      items.push({ _tag: "PatrolReport", id, text: event.report, at });
      return true;
    case "ProviderError":
      items.push({ _tag: "ErrorNotice", id, message: event.message, at });
      return true;
    case "SessionRebuilt":
      items.push({ _tag: "SessionRebuilt", id, at });
      return true;
    case "McpServersUnavailable":
      items.push({ _tag: "McpServersUnavailable", id, servers: event.servers, at });
      return true;
    case "ContextCompacted":
      items.push({
        _tag: "ContextCompacted",
        id,
        beforeTokens: event.beforeTokens,
        afterTokens: event.afterTokens,
        at,
      });
      return true;
    case "ThreadStopped":
      closeTurn(items, null);
      return true;
    default:
      return false;
  }
};

/** One thread's timeline after `events`, which are all its own. Items they don't touch stay the same objects. */
export const applyToTimeline = (
  items: ReadonlyArray<TimelineItem>,
  events: ReadonlyArray<StoredEvent>,
): ReadonlyArray<TimelineItem> => {
  const next = [...items];
  let changed = false;
  for (const stored of events) changed = applyEvent(next, stored) || changed;
  return changed ? next : items;
};
