import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { AppLocale, t } from "../../services/AppLanguage";
import { LiveThread } from "../../state/LiveThread";
import { DelegateItem, type DelegateReportItem, toolCallStatusLabel } from "../../state/Timeline";
import { providerLabel } from "../../state/WorkspaceState";
import { LoadingIcon } from "../icon/LoadingIcon";
import { ProviderLogo } from "../icon/ProviderLogo";
import { durationLabel } from "../kit/lib/durationLabel";
import { focusRingClass, subagentBadgeClass } from "../kit/lib/styles";
import { Elapsed } from "./Elapsed";
import { secondsBetween } from "./lib/activity";
import { agentLineClass } from "./lib/styles";
import { threadStep } from "./lib/subagents";
import { StepText } from "./StepText";
import { AgentLineChevron } from "./SubagentLine";

const DelegateLineMessage = UiSchema.TaggedEnum({ Clicked: {} });

export const DelegateLineEvents = UiSchema.TaggedEnum({
  Opened: { threadId: Schema.String },
});

/**
 * `button`: another model that works for the thread's agent, which opens its thread. While it is at work, it says what
 * that model does right now, for which it follows the thread.
 */
export const DelegateLine = Html.component({
  name: "DelegateLine",
  props: Schema.Struct({
    item: DelegateItem,
    /** The model's name. */
    model: Schema.String,
    cwd: Schema.String,
  }),
  model: Schema.Null,
  message: DelegateLineMessage,
  events: DelegateLineEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    items: {
      query: LiveThread,
      args: ({ props: { item } }) =>
        item.status === "running" ? { threadId: item.delegate.threadId } : undefined,
    },
  },
}).make({
  init: () => null,
  update: {
    Clicked: ($) => $.emit(DelegateLineEvents.Opened({ threadId: $.props.item.delegate.threadId })),
  },
  view: (h) => {
    const lang = h.reads.lang;
    const { item, model, cwd } = h.props;
    const { title, provider } = item.delegate;
    const running = item.status === "running";
    const { items } = h.queries;
    const step = running && AsyncResult.isSuccess(items) ? threadStep(items.value, cwd, lang) : undefined;
    return Button(h, { onPress: DelegateLineMessage.Clicked() })
      .attr("data-testid", "delegate")
      .class(agentLineClass)
      .children(
        ProviderLogo(h, provider, { size: "14px", label: providerLabel(provider) }),
        h.span.attr("title", title).class("min-w-0 truncate text-tx").children(title),
        h.span.class("shrink-0", subagentBadgeClass).children(model),
        step !== undefined &&
          h.span
            .attr("title", step)
            .class("flex-1 min-w-0 text-xs")
            .children(StepText(h, { key: `step:${item.id}`, props: { text: step } })),
        AgentLineChevron(h),
        DelegateEnd(h, item, lang),
      );
  },
});

/** `span`: how long it took, or has been at work, or that it failed or was stopped. */
const DelegateEnd = <M>(h: Html.H<M>, { id, status, startedAt, at }: DelegateItem, language?: Language) => {
  const end = h.span
    .class("ml-auto shrink-0 inline-flex items-center gap-1.5 text-xs tabular-nums", status === "error" && "text-re-tx");
  switch (status) {
    case "running":
      return end.children(
        LoadingIcon(h, { size: 12 }).class("text-cy"),
        Elapsed(h, { key: `elapsed:${id}`, props: { since: startedAt } }),
      );
    case "completed":
      return end.children(durationLabel(secondsBetween(startedAt, at)));
    case "error":
    case "interrupted":
      return end.children(toolCallStatusLabel(status, language));
  }
};

/**
 * A rule across the column where the agent goes on with what a delegate reported, with what that was to do, which opens
 * the delegate's thread.
 *
 * div
 * └─ button
 *    ├─ ProviderLogo
 *    ├─ span  (what it was to do)
 *    └─ span  (that it is done, or failed)
 */
export const DelegateReportLine = <M>(
  h: Html.H<M>,
  { item, onPress, language }: { readonly item: DelegateReportItem; readonly onPress: M; readonly language?: Language | undefined },
) => {
  const tr = t(language);
  const { title, provider, status } = item.report;
  return h.div
    .attr("data-testid", "delegate-report")
    .class(
      "flex items-center gap-3 px-2 py-3 text-sm text-tx-2 before:h-px before:min-w-6 before:flex-1 before:bg-ui after:h-px after:min-w-6 after:flex-1 after:bg-ui",
    )
    .children(
      Button(h, { onPress })
        .class(
          "min-w-0 inline-flex items-center gap-2 px-1 rounded-lg cursor-pointer hover:text-tx",
          focusRingClass,
        )
        .children(
          ProviderLogo(h, provider, { size: "14px", label: providerLabel(provider) }),
          h.span.attr("title", title).class("min-w-0 truncate font-medium text-tx").children(title),
          h.span
            .class("shrink-0")
            .children(status === "completed" ? tr("thread.delegateCompleted") : tr("thread.delegateFailed")),
        ),
    );
};
