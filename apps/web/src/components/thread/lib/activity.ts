import { Array as Arr, DateTime, Option } from "effect";
import { type Language } from "@hiramake/i18n";
import {
  formatToolPath,
  type ParsedToolInput,
  parseToolInput,
  summarizeToolInput,
} from "../../../parsers/ToolCallParser";
import { currentLanguage, t } from "../../../services/AppLanguage";
import type {
  AssistantMessageItem,
  ThinkingItem,
  TimelineItem,
  ToolCallItem,
  TurnSummaryItem,
} from "../../../state/Timeline";
import { durationLabel } from "../../kit/lib/durationLabel";

/** What the agent does on its way to an answer: its thoughts, and its tool calls but for those of subagents. */
export type ActivityItem = ThinkingItem | ToolCallItem;

/** What an agent does and says on its way, one of which is the step it is on. */
export type StepItem = ActivityItem | AssistantMessageItem;

/** What the timeline shows as one: an item, or the run of activity between two of them, with the notes in it. */
export type TimelineEntry =
  | {
      readonly _tag: "Single";
      readonly id: string;
      readonly item: TimelineItem;
      /** The summary of the completed turn whose last reply the item is. */
      readonly summary?: TurnSummaryItem;
    }
  | {
      readonly _tag: "Activity";
      readonly id: string;
      readonly items: ReadonlyArray<StepItem>;
      /** When the message before it was sent or finished, or the subagent or delegate before it started; null without one in its turn. */
      readonly startedAt: string | null;
    };

/** A call that starts a subagent. It is an entry of its own, which opens the subagent's thread. */
export const isSubagentCall = (item: TimelineItem): item is ToolCallItem =>
  item._tag === "ToolCall" && parsedToolCall(item)._tag === "Agent";

export const isActivity = (item: TimelineItem): item is ActivityItem =>
  item._tag === "Thinking" || (item._tag === "ToolCall" && !isSubagentCall(item));

/** What is over with nothing to show: a thought that the provider kept to itself, or a message of empty lines. */
export const isBlank = (item: TimelineItem): boolean =>
  (item._tag === "Thinking" || item._tag === "AssistantMessage") && !item.streaming && item.text.trim() === "";

const hasWords = ({ text }: AssistantMessageItem): boolean => text.trim() !== "";

/** What the agent says on its way, as a part of its activity. One that has only begun has nothing to show yet. */
export const isNote = (item: StepItem): item is AssistantMessageItem =>
  item._tag === "AssistantMessage" && hasWords(item);

/** The longest that a note is. What agents say between two steps is mostly a sentence or two. */
const LONGEST_NOTE = 160;

/** Whether the message is as short as what an agent says of its next step: a line, and not one that shows a page. */
export const isBrief = ({ text }: AssistantMessageItem): boolean => {
  const said = text.trim();
  return said.length <= LONGEST_NOTE && !said.includes("\n") && !said.startsWith("::");
};

/**
 * The messages that are replies, however short: the last one of each turn that is over, and the first one after a
 * message that the user sent while the turn ran, which it mostly answers.
 */
const repliesAnyway = (
  items: ReadonlyArray<TimelineItem>,
  activeTurnId: string | null,
): ReadonlySet<AssistantMessageItem> => {
  const last = new Map<string, AssistantMessageItem>();
  const replies = new Set<AssistantMessageItem>();
  /** The turn that such a message was sent to, until it is answered. */
  let asked: string | null = null;
  for (const item of items) {
    if (item._tag === "UserMessage") asked = item.steered === true ? item.turnId : null;
    if (item._tag !== "AssistantMessage" || !hasWords(item)) continue;
    if (item.turnId === asked) replies.add(item);
    asked = null;
    if (item.turnId !== activeTurnId) last.set(item.turnId, item);
  }
  return new Set([...replies, ...last.values()]);
};

/**
 * Where the run ends that begins at `start`, which is `start` itself if there is none. A note is in it only with a tool
 * call after it. At the end of what the running turn has done so far that may still come, so there any brief message is
 * a note, until it gets too long for one or the turn is over.
 */
const endOfRun = (
  items: ReadonlyArray<TimelineItem>,
  start: number,
  replies: ReadonlySet<TimelineItem>,
  activeTurnId: string | null,
): number => {
  const mayBeNote = (item: TimelineItem) => item._tag === "AssistantMessage" && !replies.has(item) && isBrief(item);
  let end = start;
  /** The first note since the last tool call. */
  let note: number | null = null;
  for (let item = items[end]; item !== undefined && (isActivity(item) || mayBeNote(item)); item = items[++end]) {
    if (item._tag === "ToolCall") note = null;
    else if (item._tag === "AssistantMessage" && !isBlank(item)) note ??= end;
  }
  const last = items[end - 1];
  const goesOn = end === items.length && last !== undefined && "turnId" in last && last.turnId === activeTurnId;
  return goesOn ? end : (note ?? end);
};

const startOf = (before: TimelineItem | undefined, first: StepItem): string | null => {
  switch (before?._tag) {
    case "UserMessage":
    case "DelegateReport":
    case "ProjectNote":
    case "ThreadsProposed":
    case "ActionsProposed":
    case "AssistantMessage":
      return before.turnId === first.turnId ? before.at : null;
    // The agent did not wait for the subagent, or that would be over later than what came after it.
    case "ToolCall":
      return before.turnId === first.turnId ? before.startedAt : null;
    case "Delegate":
      return before.startedAt;
    default:
      return null;
  }
};

/**
 * Gathers each run of activity into one entry, named after its first item, so it stays the same as it grows. What the
 * agent says in a line on its way, a note, is a part of it and does not end it. The summary of a turn that completed
 * goes with the turn's last reply, and is an entry by itself only without one.
 */
export const timelineEntries = (
  items: ReadonlyArray<TimelineItem>,
  /** The turn that runs, if one does. */
  activeTurnId: string | null,
): ReadonlyArray<TimelineEntry> => {
  const entries: Array<TimelineEntry> = [];
  const anyway = repliesAnyway(items, activeTurnId);
  /** Where the last reply of each turn is in `entries`. */
  const replies = new Map<string, number>();
  let i = 0;
  while (i < items.length) {
    const first = items[i]!;
    if (first._tag === "TurnSummary" && first.status === "completed") {
      const index = replies.get(first.turnId);
      const reply = index === undefined ? undefined : entries[index];
      if (index !== undefined && reply?._tag === "Single") {
        entries[index] = { ...reply, summary: first };
        i++;
        continue;
      }
    }
    const end = endOfRun(items, i, anyway, activeTurnId);
    if (end === i) {
      if (first._tag === "AssistantMessage" && hasWords(first)) replies.set(first.turnId, entries.length);
      entries.push({ _tag: "Single", id: first.id, item: first });
      i++;
      continue;
    }
    const run = items.slice(i, end) as ReadonlyArray<StepItem>;
    if (!run.every(isBlank)) {
      entries.push({ _tag: "Activity", id: first.id, items: run, startedAt: startOf(items[i - 1], run[0]!) });
    }
    i = end;
  }
  return entries;
};

const isUnderWay = (item: StepItem): boolean => (item._tag === "ToolCall" ? item.status === "running" : item.streaming);

/** Whether the running turn is at work in `entry`: it is the last there is, or something in it is not over yet. */
export const isActiveEntry = (entry: TimelineEntry, isLast: boolean, activeTurnId: string | null): boolean =>
  entry._tag === "Activity" &&
  activeTurnId !== null &&
  entry.items.some((item) => item.turnId === activeTurnId && (isLast || isUnderWay(item)));

const parsedCalls = new WeakMap<ToolCallItem, ParsedToolInput>();

/** A call's parsed input. It is kept with the item, as a summary reads every call again whenever one is added. */
export const parsedToolCall = (item: ToolCallItem): ParsedToolInput => {
  const known = parsedCalls.get(item);
  if (known !== undefined) return known;
  const parsed = parseToolInput(item.name, item.inputJson);
  parsedCalls.set(item, parsed);
  return parsed;
};

/** What a call does, in a word: once it is over, and while it runs. */
export const toolVerb = (
  parsed: ParsedToolInput,
  language: Language = currentLanguage(),
): { readonly done: string; readonly running: string } => {
  const tr = t(language);
  switch (parsed._tag) {
    case "Bash":
      return { done: tr("activity.runDone"), running: tr("activity.runRunning") };
    case "Edit":
    case "Patch":
    case "NotebookEdit":
      return { done: tr("activity.editDone"), running: tr("activity.editRunning") };
    case "Write":
      return { done: tr("activity.writeDone"), running: tr("activity.writeRunning") };
    case "Read":
      return { done: tr("activity.readDone"), running: tr("activity.readRunning") };
    case "Grep":
    case "Glob":
      return { done: tr("activity.searchDone"), running: tr("activity.searchRunning") };
    case "WebFetch":
      return { done: tr("activity.fetchDone"), running: tr("activity.fetchRunning") };
    case "WebSearch":
      return { done: tr("activity.webSearchDone"), running: tr("activity.webSearchRunning") };
    case "Agent":
      return { done: tr("activity.subagentDone"), running: tr("activity.subagentRunning") };
    case "Todo":
    case "TaskCreate":
    case "TaskUpdate":
      return { done: tr("activity.todoDone"), running: tr("activity.todoRunning") };
    case "AskQuestion":
      return { done: tr("activity.questionDone"), running: tr("activity.questionRunning") };
    case "Artifact":
      return { done: tr("activity.artifactDone"), running: tr("activity.artifactRunning") };
    case "Project":
      return projectVerb(parsed.tool, language);
    case "Raw":
      return { done: tr("activity.toolDone"), running: tr("activity.toolRunning") };
  }
};

const projectVerb = (tool: Extract<ParsedToolInput, { readonly _tag: "Project" }>["tool"], language: Language) => {
  const tr = t(language);
  switch (tool) {
    case "project_status":
    case "list_member_approvals":
    case "refresh_pull_request":
      return { done: tr("activity.projectStatusDone"), running: tr("activity.projectStatusRunning") };
    case "propose_threads":
      return { done: tr("activity.proposeDone"), running: tr("activity.proposeRunning") };
    case "start_threads":
      return { done: tr("activity.startThreadsDone"), running: tr("activity.startThreadsRunning") };
    case "message_thread":
    case "run_git_action":
    case "answer_member_question":
    case "respond_to_member_approval":
      return { done: tr("activity.messageThreadDone"), running: tr("activity.messageThreadRunning") };
    case "read_thread":
      return { done: tr("activity.readThreadDone"), running: tr("activity.readThreadRunning") };
    case "stop_thread":
    case "decline_thread":
    case "complete_thread":
    case "clear_waits":
    case "pause_project":
    case "resume_project":
      return { done: tr("activity.toolDone"), running: tr("activity.toolRunning") };
    case "wait_until":
      return { done: tr("activity.waitDone"), running: tr("activity.waitRunning") };
    case "propose_actions":
      return { done: tr("activity.suggestDone"), running: tr("activity.suggestRunning") };
    case "finish_work":
      return { done: tr("activity.finishDone"), running: tr("activity.finishRunning") };
    case "list_memos":
    case "read_memo":
      return { done: tr("activity.readMemoDone"), running: tr("activity.readMemoRunning") };
    case "write_memo":
    case "edit_memo":
    case "delete_memo":
      return { done: tr("activity.writeMemoDone"), running: tr("activity.writeMemoRunning") };
  }
};

/** What a call was given, in a line: the name of a tool that is not known says the most about it. */
export const toolSubject = (
  item: ToolCallItem,
  parsed: ParsedToolInput,
  cwd: string,
  language: Language = currentLanguage(),
): string | null => (parsed._tag === "Raw" ? item.name : summarizeToolInput(parsed, cwd, language));

/** Where what a call was given and what it gave back are from, for a quote of them (`COMMENTABLE`). */
export const toolSources = (
  item: ToolCallItem,
  parsed: ParsedToolInput,
  cwd: string,
  language: Language = currentLanguage(),
): { readonly input: string; readonly output: string } => {
  const subject = toolSubject(item, parsed, cwd, language) ?? "";
  switch (parsed._tag) {
    case "Edit":
    case "Patch":
    case "Write":
    case "Read": {
      const path = parsed.filePath === null ? "" : formatToolPath(parsed.filePath, cwd);
      return { input: path, output: subject };
    }
    case "NotebookEdit":
      return { input: formatToolPath(parsed.notebookPath, cwd), output: subject };
    case "Bash":
    case "Raw":
      return { input: "", output: subject };
    default:
      return { input: "", output: `${item.name} ${subject}`.trim() };
  }
};

/** The step the agent is on, or was on last: what still runs goes before what came after it. */
export const currentStep = (
  items: ReadonlyArray<StepItem>,
  cwd: string,
  language: Language = currentLanguage(),
): { readonly label: string; readonly subject: string | null } => {
  const tr = t(language);
  const item = Option.getOrElse(Arr.findLast(items, isUnderWay), () => items.at(-1)!);
  const underWay = isUnderWay(item);
  switch (item._tag) {
    case "Thinking":
      return { label: underWay ? tr("activity.thinkingRunning") : tr("activity.thinkingDone"), subject: null };
    case "AssistantMessage":
      return { label: underWay ? tr("activity.respondingRunning") : tr("activity.respondingDone"), subject: null };
    case "ToolCall": {
      const parsed = parsedToolCall(item);
      const verb = toolVerb(parsed, language);
      return { label: underWay ? verb.running : verb.done, subject: toolSubject(item, parsed, cwd, language) };
    }
  }
};

/** The step the agent is on, in a line. */
export const stepLine = (
  items: ReadonlyArray<StepItem>,
  cwd: string,
  language: Language = currentLanguage(),
): string => {
  const { label, subject } = currentStep(items, cwd, language);
  return subject === null ? label : `${label} ${subject}`;
};

/** What was done in all, and how many calls failed. */
export const summarizeActivity = (
  items: ReadonlyArray<StepItem>,
  language: Language = currentLanguage(),
): { readonly text: string; readonly failed: number } => {
  const tr = t(language);
  const edited = new Set<string>();
  const read = new Set<string>();
  let commands = 0;
  let searches = 0;
  let pages = 0;
  let others = 0;
  let failed = 0;
  for (const item of items) {
    if (item._tag !== "ToolCall") continue;
    if (item.status === "error") failed++;
    const parsed = parsedToolCall(item);
    switch (parsed._tag) {
      case "Bash":
        commands++;
        break;
      case "Edit":
      case "Patch":
        edited.add(parsed.filePath ?? item.id);
        break;
      case "Write":
        edited.add(parsed.filePath);
        break;
      case "NotebookEdit":
        edited.add(parsed.notebookPath);
        break;
      case "Read":
        read.add(parsed.filePath);
        break;
      case "Grep":
      case "Glob":
      case "WebSearch":
        searches++;
        break;
      case "WebFetch":
        pages++;
        break;
      case "Agent":
      case "Todo":
      case "TaskCreate":
      case "TaskUpdate":
      case "AskQuestion":
      case "Artifact":
      case "Project":
      case "Raw":
        others++;
        break;
    }
  }
  const parts = [
    commands > 0 && tr("activity.summaryCommands", { count: commands }),
    edited.size > 0 && tr("activity.summaryEdited", { count: edited.size }),
    read.size > 0 && tr("activity.summaryRead", { count: read.size }),
    searches > 0 && tr("activity.summarySearches", { count: searches }),
    pages > 0 && tr("activity.summaryPages", { count: pages }),
    others > 0 && tr("activity.summaryOthers", { count: others }),
  ].filter((part) => part !== false);
  if (parts.length > 0) return { text: parts.join(tr("activity.summarySeparator")), failed };
  const thought = items.some((item) => item._tag === "Thinking");
  return { text: thought ? tr("activity.thinkingDone") : tr("activity.respondingDone"), failed };
};

/** The whole seconds from one time to another. */
export const secondsBetween = (from: string, to: string): number =>
  Math.floor((epochMillis(to) - epochMillis(from)) / 1000);

const epochMillis = (at: string): number => DateTime.toEpochMillis(DateTime.makeUnsafe(at));

/** How long a run of activity took, such as `3m 52s`; null if its start is not known or it took under a second. */
export const activityDuration = (items: ReadonlyArray<StepItem>, startedAt: string | null): string | null => {
  if (startedAt === null) return null;
  // Calls that ran side by side don't end in the order they are listed.
  const endedAt = items.reduce((latest, { at }) => Math.max(latest, epochMillis(at)), 0);
  const total = Math.floor((endedAt - epochMillis(startedAt)) / 1000);
  return total < 1 ? null : durationLabel(total);
};
