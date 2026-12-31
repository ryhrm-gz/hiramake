import { DateTime, Effect, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import {
  ProviderKind,
  ProviderUsage,
  USAGE_STOP_GRACE_MINUTES,
  type UsageLine,
  UsageStop,
  usageWindowFor,
} from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { ClearUsageStop, ContinueStoppedThread, InterruptThread, SetUsageResume } from "../../services/Commands";
import { LiveUsage } from "../../services/ProviderQueries";
import { defineIcon } from "../icon/Icon";
import { buttonClass } from "../kit/lib/styles";
import { CARD } from "./lib/MoveCards";
import { onComposerCardClass, threadColumnClass } from "./lib/styles";
import { timeUntil, usageWindowName } from "./lib/usageStop";
import clockPauseSvg from "@hiramake/design/icons/clock-pause.svg" with { type: "text" };

const StopIcon = defineIcon(clockPauseSvg, { size: 14 });

const UsageStopCardMessage = UiSchema.TaggedEnum({
  Ticked: { now: Schema.String },
  ClickedClear: {},
  ClickedStopNow: {},
  ClickedResume: { resume: Schema.Boolean },
  ClickedContinue: {},
  SucceededChange: {},
  FailedChange: { message: Schema.String },
});
type UsageStopCardMessage = typeof UsageStopCardMessage.Type;

export const UsageStopCardEvents = UiSchema.TaggedEnum({
  Failed: { message: Schema.String },
  ClearedError: {},
});

type H = Html.H<UsageStopCardMessage>;

const settled = Command.match({
  onSuccess: () => UsageStopCardMessage.SucceededChange(),
  onFailure: (err: { readonly message: string }) => UsageStopCardMessage.FailedChange({ message: err.message }),
});

/**
 * On the composer of a thread that is to stop before the user's plan is used up: where that is, then that the agent
 * finishes up, and in the end that it was stopped, with what the user can do about each.
 *
 * ```
 * div column
 * └─ section
 *    └─ div
 *       ├─ StopIcon
 *       ├─ span  (how it stands)
 *       ├─ span  (what comes next)
 *       └─ span  (the buttons)
 * ```
 */
export const UsageStopCardNoDeps = Html.component({
  name: "UsageStopCard",
  props: Schema.Struct({
    threadId: Schema.String,
    provider: ProviderKind,
    model: Schema.NullOr(Schema.String),
    stop: UsageStop,
    /** The agent works, or one that works for it does. */
    atWork: Schema.Boolean,
    connected: Schema.Boolean,
  }),
  model: Schema.Struct({ now: Schema.NullOr(Schema.String) }),
  message: UsageStopCardMessage,
  events: UsageStopCardEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    usage: {
      query: LiveUsage,
      // Once the line is reached, what is left no longer matters.
      args: ({ props }) => (props.stop.reached === null ? { provider: props.provider } : undefined),
    },
  },
}).make({
  init: () => ({ now: null }),
  subscriptions: ({ props }) => [
    props.stop.reached !== null &&
      Subscription.make(
        "clock",
        Stream.tick("10 seconds").pipe(
          Stream.mapEffect(() =>
            Effect.map(DateTime.now, (now) => UsageStopCardMessage.Ticked({ now: DateTime.formatIso(now) })),
          ),
        ),
      ),
  ],
  update: {
    Ticked: ($, { now }) => $.evolve({ now }),
    ClickedClear: ($) =>
      $.emit(UsageStopCardEvents.ClearedError()).run(ClearUsageStop.make({ threadId: $.props.threadId }).pipe(settled)),
    ClickedStopNow: ($) =>
      $.emit(UsageStopCardEvents.ClearedError()).run(
        InterruptThread.make({ threadId: $.props.threadId }).pipe(settled),
      ),
    ClickedResume: ($, { resume }) =>
      $.emit(UsageStopCardEvents.ClearedError()).run(
        SetUsageResume.make({ threadId: $.props.threadId, resume }).pipe(settled),
      ),
    ClickedContinue: ($) =>
      $.emit(UsageStopCardEvents.ClearedError()).run(
        ContinueStoppedThread.make({ threadId: $.props.threadId }).pipe(settled),
      ),
    SucceededChange: ($) => $.model,
    FailedChange: ($, { message }) => $.emit(UsageStopCardEvents.Failed({ message })),
  },
  view: (h, { now }) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { stop, atWork, connected } = h.props;
    const { reached } = stop;
    const busy = [ClearUsageStop, InterruptThread, SetUsageResume, ContinueStoppedThread].some((command) =>
      h.isRunning(command),
    );
    const disabled = !connected || busy;
    const button = (key: string, label: string, onPress: UsageStopCardMessage, tone: "primary" | "secondary") =>
      Button(h, { props: { disabled }, onPress }).key(key).class(buttonClass(tone, "xs")).children(label);

    if (reached === null) {
      const usage = AsyncResult.isSuccess(h.queries.usage) ? h.queries.usage.value : null;
      const left = usage === null ? null : percentLeft(stop.lines, usage, h.props.model);
      return Card(h, {
        title: stop.lines
          .map(({ window, remaining }) =>
            tr("usageStop.watching", { window: usageWindowName(window, lang), percent: remaining }),
          )
          .join(" · "),
        detail: left === null ? null : tr("usageStop.left", { percent: left }),
        buttons: [button("clear", tr("usageStop.clear"), UsageStopCardMessage.ClickedClear(), "secondary")],
        language: lang,
      });
    }
    if (atWork) {
      return Card(h, {
        warns: true,
        title: tr("usageStop.wrappingUp"),
        detail: tr("usageStop.wrappingUpDetail", { minutes: USAGE_STOP_GRACE_MINUTES }),
        buttons: [button("stop", tr("usageStop.stopNow"), UsageStopCardMessage.ClickedStopNow(), "secondary")],
        language: lang,
      });
    }
    const duration = reached.resetsAt === null || now === null ? null : timeUntil(reached.resetsAt, now, lang);
    const resetText = duration === null ? null : tr("usageStop.resetsIn", { duration });
    const resumeText = duration === null ? tr("usageStop.resumesLater") : tr("usageStop.resumesIn", { duration });
    const title =
      reached.remaining === 0 || reached.window === null
        ? reached.window === null
          ? tr("usageStop.limitReachedAny")
          : tr("usageStop.limitReached", { window: usageWindowName(reached.window, lang) })
        : tr("usageStop.stopped", { window: usageWindowName(reached.window, lang), percent: reached.remaining });
    return Card(h, {
      title,
      detail: stop.resume ? resumeText : resetText,
      buttons: [
        button("continue", tr("usageStop.continueNow"), UsageStopCardMessage.ClickedContinue(), "secondary"),
        stop.resume
          ? button(
              "cancel",
              tr("usageStop.cancelResume"),
              UsageStopCardMessage.ClickedResume({ resume: false }),
              "secondary",
            )
          : button("resume", tr("usageStop.resume"), UsageStopCardMessage.ClickedResume({ resume: true }), "primary"),
      ],
      language: lang,
    });
  },
});

/** How much more can be used until the first of the lines is reached; null while that is not known. */
const percentLeft = (lines: ReadonlyArray<UsageLine>, { windows }: ProviderUsage, model: string | null) => {
  const left = lines.flatMap(({ window, remaining }) => {
    const found = usageWindowFor(windows, window, model);
    return found === undefined ? [] : [Math.max(0, 100 - found.usedPercent - remaining)];
  });
  return left.length === 0 ? null : Math.min(...left);
};

const Card = (
  h: H,
  {
    title,
    detail,
    buttons,
    warns = false,
    language,
  }: {
    readonly title: string;
    readonly detail: string | null;
    readonly buttons: ReadonlyArray<ReturnType<typeof Button<UsageStopCardMessage>>>;
    readonly warns?: boolean;
    readonly language?: Language | undefined;
  },
) =>
  h.div
    .attr(CARD, "")
    .class("shrink-0 flow-root", threadColumnClass)
    .children(
      h.section
        .attr("aria-label", t(language)("usageStop.label"))
        .class(onComposerCardClass)
        .children(
          h.div
            .class("flex items-center gap-2 h-11 pl-4 pr-2.5 text-xs text-tx-2")
            .children(
              StopIcon(h).class("shrink-0", warns && "text-or"),
              h.span.attr("title", title).class("min-w-0 truncate font-medium text-tx").children(title),
              detail !== null &&
                h.span.attr("title", detail).class("min-w-0 shrink-9999 truncate tabular-nums").children(detail),
              h.span.class("ml-auto shrink-0 inline-flex items-center gap-1").children(buttons),
            ),
        ),
    );
