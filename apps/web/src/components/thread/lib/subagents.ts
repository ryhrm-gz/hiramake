import { type Language } from "@hiramake/i18n";
import { currentLanguage, t } from "../../../services/AppLanguage";
import type { TimelineItem, ToolCallItem } from "../../../state/Timeline";
import { isActivity, isSubagentCall, parsedToolCall, type StepItem, stepLine } from "./activity";

/** A subagent, named by the call it was started with (`ToolCallItem.toolUseId`). */
export interface Subagent {
  readonly toolUseId: string;
  readonly turnId: string;
  readonly name: string;
  readonly type: string | null;
  readonly status: ToolCallItem["status"];
  readonly startedAt: string;
  /** When it was done, or when it started while it is not. */
  readonly at: string;
}

export const subagentOf = (item: ToolCallItem, language: Language = currentLanguage()): Subagent => {
  const parsed = parsedToolCall(item);
  const { description = null, subagentType = null, name = null } = parsed._tag === "Agent" ? parsed : {};
  return {
    toolUseId: item.toolUseId,
    turnId: item.turnId,
    name: description ?? name ?? subagentType ?? t(language)("thread.subagent"),
    type: subagentType,
    status: item.status,
    startedAt: item.startedAt,
    at: item.at,
  };
};

const findCall = (items: ReadonlyArray<TimelineItem>, toolUseId: string): ToolCallItem | undefined =>
  items.find((item): item is ToolCallItem => isSubagentCall(item) && item.toolUseId === toolUseId);

export const findSubagent = (
  items: ReadonlyArray<TimelineItem>,
  toolUseId: string,
  language: Language = currentLanguage(),
): Subagent | undefined => {
  const call = findCall(items, toolUseId);
  return call === undefined ? undefined : subagentOf(call, language);
};

export const isSubagentAtWork = (items: ReadonlyArray<TimelineItem>, toolUseId: string): boolean =>
  findCall(items, toolUseId)?.status === "running";

const isStepOf = (item: TimelineItem, toolUseId: string): item is StepItem =>
  "parentToolUseId" in item && item.parentToolUseId === toolUseId;

/** What each subagent that is at work does right now, by the call that started it, once it does anything. */
export const subagentSteps = (
  items: ReadonlyArray<TimelineItem>,
  cwd: string,
  language: Language = currentLanguage(),
): { readonly [toolUseId: string]: string } =>
  Object.fromEntries(
    items.filter(isSubagentCall).flatMap(({ toolUseId, status }) => {
      const steps = status === "running" ? items.filter((item) => isStepOf(item, toolUseId)) : [];
      const text = stepText(steps, cwd, language);
      return text === undefined ? [] : [[toolUseId, text]];
    }),
  );

/** The step in a line; undefined before the first. */
const stepText = (steps: ReadonlyArray<StepItem>, cwd: string, language: Language): string | undefined =>
  steps.length === 0 ? undefined : stepLine(steps, cwd, language);

/** What the thread's own agent does right now, since the last message to it. */
export const threadStep = (
  items: ReadonlyArray<TimelineItem>,
  cwd: string,
  language: Language = currentLanguage(),
): string | undefined => {
  const own = ownItems(items);
  const since = own.slice(own.findLastIndex(({ _tag }) => _tag === "UserMessage") + 1);
  return stepText(
    since.filter((item) => isActivity(item) || item._tag === "AssistantMessage"),
    cwd,
    language,
  );
};

/** The thread's own timeline: what its subagents do and say is in theirs. */
export const ownItems = (items: ReadonlyArray<TimelineItem>): ReadonlyArray<TimelineItem> =>
  items.filter((item) => !("parentToolUseId" in item) || item.parentToolUseId === null);

/** What a call gave back, with a mark where the middle of a long one was left out. */
const answerOf = ({ output, cut }: ToolCallItem, language: Language): string =>
  cut === undefined
    ? (output ?? "")
    : `${output}\n\n${t(language)("tool.omittedInline", { chars: cut.omittedChars })}\n\n${cut.tail}`;

/**
 * A subagent's thread: what the agent asked of it, then all that it did and said. Not every agent tells that, so the
 * answer its call gave back stands in for what it never said. Null if there is no such subagent.
 */
export const subagentItems = (
  items: ReadonlyArray<TimelineItem>,
  toolUseId: string,
  language: Language = currentLanguage(),
): ReadonlyArray<TimelineItem> | null => {
  const call = findCall(items, toolUseId);
  if (call === undefined) return null;
  const parsed = parsedToolCall(call);
  const { id, turnId, status, startedAt, at } = call;
  const steps = items.filter((item) => isStepOf(item, toolUseId));
  const answer = answerOf(call, language);
  const ending: ReadonlyArray<TimelineItem> =
    answer === "" || status === "running"
      ? []
      : status === "error"
        ? [{ _tag: "ErrorNotice", id: `${id}-answer`, message: answer, at }]
        : steps.some(({ _tag }) => _tag === "AssistantMessage")
          ? []
          : [
              {
                _tag: "AssistantMessage",
                id: `${id}-answer`,
                turnId,
                text: answer,
                streaming: false,
                parentToolUseId: toolUseId,
                at,
              },
            ];
  return [
    {
      _tag: "UserMessage",
      id: `${id}-request`,
      turnId,
      text: (parsed._tag === "Agent" ? parsed.prompt : null) ?? subagentOf(call, language).name,
      attachments: [],
      delegated: true,
      at: startedAt,
    },
    ...steps,
    ...ending,
  ];
};
