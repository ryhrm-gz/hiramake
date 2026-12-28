import { Array as Arr, DateTime, Option } from "effect";
import {
  formatToolPath,
  type ParsedToolInput,
  parseToolInput,
  summarizeToolInput,
} from "../../../parsers/ToolCallParser";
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

/** What the timeline shows as one: an item, or the run of activity between two of them. */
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
      readonly items: ReadonlyArray<ActivityItem>;
      /** When the message before it was sent or finished, or the subagent or delegate before it started; null without one in its turn. */
      readonly startedAt: string | null;
    };

/** A call that starts a subagent. It is an entry of its own, which opens the subagent's thread. */
export const isSubagentCall = (item: TimelineItem): item is ToolCallItem =>
  item._tag === "ToolCall" && parsedToolCall(item)._tag === "Agent";

export const isActivity = (item: TimelineItem): item is ActivityItem =>
  item._tag === "Thinking" || (item._tag === "ToolCall" && !isSubagentCall(item));

/** A thought that is over and whose text the provider kept to itself: there is nothing of it to show. */
export const isWithheldThought = (item: TimelineItem): boolean =>
  item._tag === "Thinking" && !item.streaming && item.text.trim() === "";

const startOf = (before: TimelineItem | undefined, first: ActivityItem): string | null => {
  switch (before?._tag) {
    case "UserMessage":
    case "DelegateReport":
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
 * Gathers each run of activity into one entry, named after its first item, so it stays the same as it grows. The
 * summary of a turn that completed goes with the turn's last reply, and is an entry by itself only without one.
 */
export const timelineEntries = (items: ReadonlyArray<TimelineItem>): ReadonlyArray<TimelineEntry> => {
  const entries: Array<TimelineEntry> = [];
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
    if (!isActivity(first)) {
      if (first._tag === "AssistantMessage" && first.text !== "") replies.set(first.turnId, entries.length);
      entries.push({ _tag: "Single", id: first.id, item: first });
      i++;
      continue;
    }
    const run: Array<ActivityItem> = [];
    const startedAt = startOf(items[i - 1], first);
    for (let item = items[i]; item !== undefined && isActivity(item); item = items[++i]) run.push(item);
    if (!run.every(isWithheldThought)) entries.push({ _tag: "Activity", id: first.id, items: run, startedAt });
  }
  return entries;
};

/** What a subagent does and says, one of which is the step it is on. */
export type StepItem = ActivityItem | AssistantMessageItem;

const isUnderWay = (item: StepItem): boolean =>
  item._tag === "ToolCall" ? item.status === "running" : item.streaming;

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
export const toolVerb = (tag: ParsedToolInput["_tag"]): { readonly done: string; readonly running: string } => {
  switch (tag) {
    case "Bash":
      return { done: "実行", running: "実行中" };
    case "Edit":
    case "Patch":
    case "NotebookEdit":
      return { done: "編集", running: "編集中" };
    case "Write":
      return { done: "書き込み", running: "書き込み中" };
    case "Read":
      return { done: "読み取り", running: "読み取り中" };
    case "Grep":
    case "Glob":
      return { done: "検索", running: "検索中" };
    case "WebFetch":
      return { done: "取得", running: "取得中" };
    case "WebSearch":
      return { done: "Web 検索", running: "Web 検索中" };
    case "Agent":
      return { done: "サブエージェント", running: "サブエージェントを実行中" };
    case "Todo":
    case "TaskCreate":
    case "TaskUpdate":
      return { done: "ToDo", running: "ToDo を更新中" };
    case "AskQuestion":
      return { done: "質問", running: "質問中" };
    case "Artifact":
      return { done: "表示を作成", running: "表示を作成中" };
    case "Raw":
      return { done: "ツール", running: "ツールを実行中" };
  }
};

/** What a call was given, in a line: the name of a tool that is not known says the most about it. */
export const toolSubject = (item: ToolCallItem, parsed: ParsedToolInput, cwd: string): string | null =>
  parsed._tag === "Raw" ? item.name : summarizeToolInput(parsed, cwd);

/** Where what a call was given and what it gave back are from, for a quote of them (`COMMENTABLE`). */
export const toolSources = (
  item: ToolCallItem,
  parsed: ParsedToolInput,
  cwd: string,
): { readonly input: string; readonly output: string } => {
  const subject = toolSubject(item, parsed, cwd) ?? "";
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
): { readonly label: string; readonly subject: string | null } => {
  const item = Option.getOrElse(Arr.findLast(items, isUnderWay), () => items.at(-1)!);
  const underWay = isUnderWay(item);
  switch (item._tag) {
    case "Thinking":
      return { label: underWay ? "思考中" : "思考", subject: null };
    case "AssistantMessage":
      return { label: underWay ? "応答中" : "応答", subject: null };
    case "ToolCall": {
      const parsed = parsedToolCall(item);
      const verb = toolVerb(parsed._tag);
      return { label: underWay ? verb.running : verb.done, subject: toolSubject(item, parsed, cwd) };
    }
  }
};

/** The step the agent is on, in a line. */
export const stepLine = (items: ReadonlyArray<StepItem>, cwd: string): string => {
  const { label, subject } = currentStep(items, cwd);
  return subject === null ? label : `${label} ${subject}`;
};

/** What was done in all, such as 「コマンドを 7 件実行、ファイルを 45 件読み取り」, and how many calls failed. */
export const summarizeActivity = (
  items: ReadonlyArray<ActivityItem>,
): { readonly text: string; readonly failed: number } => {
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
      case "Raw":
        others++;
        break;
    }
  }
  const parts = [
    commands > 0 && `コマンドを ${commands} 回実行`,
    edited.size > 0 && `ファイルを ${edited.size} 件編集`,
    read.size > 0 && `ファイルを ${read.size} 件読み取り`,
    searches > 0 && `${searches} 回検索`,
    pages > 0 && `ページを ${pages} 件取得`,
    others > 0 && `ツールを ${others} 回使用`,
  ].filter((part) => part !== false);
  return { text: parts.length > 0 ? parts.join("、") : "思考", failed };
};

/** The whole seconds from one time to another. */
export const secondsBetween = (from: string, to: string): number =>
  Math.floor((epochMillis(to) - epochMillis(from)) / 1000);

const epochMillis = (at: string): number => DateTime.toEpochMillis(DateTime.makeUnsafe(at));

/** How long a run of activity took, such as `3m 52s`; null if its start is not known or it took under a second. */
export const activityDuration = (items: ReadonlyArray<ActivityItem>, startedAt: string | null): string | null => {
  if (startedAt === null) return null;
  // Calls that ran side by side don't end in the order they are listed.
  const endedAt = items.reduce((latest, { at }) => Math.max(latest, epochMillis(at)), 0);
  const total = Math.floor((endedAt - epochMillis(startedAt)) / 1000);
  return total < 1 ? null : durationLabel(total);
};
