import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { t } from "../../services/AppLanguage";
import { type ToolCallItem, toolCallStatusLabel } from "../../state/Timeline";
import { defineIcon } from "../icon/Icon";
import { LoadingIcon } from "../icon/LoadingIcon";
import { durationLabel } from "../kit/lib/durationLabel";
import { subagentBadgeClass } from "../kit/lib/styles";
import { Elapsed } from "./Elapsed";
import { secondsBetween } from "./lib/activity";
import { AGENT_LINE, agentLineClass } from "./lib/styles";
import { subagentOf } from "./lib/subagents";
import { StepText } from "./StepText";
import chevronRightSvg from "@hiramake/design/icons/chevron-right.svg" with { type: "text" };
import sparklesSvg from "@hiramake/design/icons/sparkles.svg" with { type: "text" };

const AgentIcon = defineIcon(sparklesSvg, { size: 14 });
const OpenIcon = defineIcon(chevronRightSvg, { size: 12 });

/**
 * `button`: a subagent in the timeline of the agent that started it, which opens its thread. While it is at work, it
 * says what the subagent does right now.
 */
export const SubagentLine = <M>(
  h: Html.H<M>,
  {
    item,
    step,
    onPress,
    language,
  }: {
    readonly item: ToolCallItem;
    readonly step: string | undefined;
    readonly onPress: M;
    readonly language?: Language | undefined;
  },
) => {
  const { name, type } = subagentOf(item, language);
  return Button(h, { onPress })
    .attrs({ "data-testid": "subagent", [AGENT_LINE]: item.toolUseId })
    .class(agentLineClass)
    .children(
      item.status === "running"
        ? LoadingIcon(h, { size: 14 }).class("text-cy")
        : h.span.attr("aria-hidden", "true").class("shrink-0 inline-flex").children(AgentIcon(h)),
      h.span.class("sr-only").children(t(language)("thread.subagent")),
      h.span.attr("title", name).class("min-w-0 truncate text-tx").children(name),
      type !== null && h.span.class("shrink-0", subagentBadgeClass).children(type),
      step !== undefined &&
        h.span
          .attr("title", step)
          .class("flex-1 min-w-0 text-xs")
          .children(StepText(h, { key: `step:${item.toolUseId}`, props: { text: step } })),
      AgentLineChevron(h),
      SubagentEnd(h, item, language),
    );
};

/** `span`: the chevron of a line that opens a thread, shown on hover. */
export const AgentLineChevron = <M>(h: Html.H<M>) =>
  h.span
    .attr("aria-hidden", "true")
    .class(
      "shrink-0 inline-flex opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover/agent:opacity-100 group-focus-visible/agent:opacity-100",
    )
    .children(OpenIcon(h));

/** `span`: how long it took, or has been at work, or that it failed or was cut short. */
const SubagentEnd = <M>(h: Html.H<M>, { toolUseId, status, startedAt, at }: ToolCallItem, language?: Language) => {
  const end = h.span.class("ml-auto shrink-0 text-xs tabular-nums", status === "error" && "text-re-tx");
  switch (status) {
    case "running":
      return end.children(Elapsed(h, { key: `elapsed:${toolUseId}`, props: { since: startedAt } }));
    case "completed":
      return end.children(durationLabel(secondsBetween(startedAt, at)));
    case "error":
    case "interrupted":
      return end.children(toolCallStatusLabel(status, language));
  }
};
