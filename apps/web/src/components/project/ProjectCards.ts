import { DateTime, Effect, Schema, Stream } from "effect";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { AppLocale, t } from "../../services/AppLanguage";
import { ClearProjectWaits, ResumeProject, SetProjectUsageResume } from "../../services/ProjectCommands";
import clockSvg from "@hiramake/design/icons/clock.svg" with { type: "text" };
import clockPauseSvg from "@hiramake/design/icons/clock-pause.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import { LoadingIcon } from "../icon/LoadingIcon";
import { buttonClass } from "../kit/lib/styles";
import { CARD } from "../thread/lib/MoveCards";
import { onComposerCardClass, threadColumnClass } from "../thread/lib/styles";
import { timeUntil } from "../thread/lib/usageStop";
import { ThreadProjectView } from "./lib/threadProject";

const PausedIcon = defineIcon(clockPauseSvg, { size: 14 });
const TimerIcon = defineIcon(clockSvg, { size: 14 });

const ProjectCardMessage = UiSchema.TaggedEnum({
  Ticked: { now: Schema.String },
  ClickedClearWaits: {},
  ClickedResume: {},
  ClickedUsageResume: { resume: Schema.Boolean },
  SucceededChange: {},
  FailedChange: { message: Schema.String },
});

export const ProjectCardEvents = UiSchema.TaggedEnum({
  Failed: { message: Schema.String },
  ClearedError: {},
});

const settled = Command.match({
  onSuccess: () => ProjectCardMessage.SucceededChange(),
  onFailure: (err: { readonly message: string }) => ProjectCardMessage.FailedChange({ message: err.message }),
});

/** Whether there is anything for {@link ProjectCardNoDeps} to say. */
export const hasProjectCard = ({ paused, awaited, timerAt }: ThreadProjectView): boolean =>
  paused !== null || awaited > 0 || timerAt !== null;

/**
 * On the composer of a project's lead: that the project is paused, or what the lead goes on after by itself. The user can
 * write to it all the same.
 *
 * ```
 * div column
 * └─ section
 *    └─ div
 *       ├─ PausedIcon | LoadingIcon | TimerIcon
 *       ├─ span  (how it stands)
 *       ├─ span  (reset countdown, when paused by usage)
 *       └─ button | span (buttons)
 * ```
 */
export const ProjectCardNoDeps = Html.component({
  name: "ProjectCard",
  props: ThreadProjectView,
  model: Schema.Struct({ now: Schema.NullOr(Schema.String) }),
  message: ProjectCardMessage,
  events: ProjectCardEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ now: null }),
  subscriptions: ({ props }) => [
    (props.timerAt !== null || props.usagePause?.resetsAt != null) &&
      Subscription.make(
        "clock",
        Stream.tick("10 seconds").pipe(
          Stream.mapEffect(() =>
            Effect.map(DateTime.now, (now) => ProjectCardMessage.Ticked({ now: DateTime.formatIso(now) })),
          ),
        ),
      ),
  ],
  update: {
    Ticked: ($, { now }) => $.evolve({ now }),
    ClickedClearWaits: ($) =>
      $.emit(ProjectCardEvents.ClearedError()).run(
        ClearProjectWaits.make({ projectId: $.props.timeline.projectId }).pipe(settled),
      ),
    ClickedResume: ($) =>
      $.emit(ProjectCardEvents.ClearedError()).run(
        ResumeProject.make({ projectId: $.props.timeline.projectId }).pipe(settled),
      ),
    ClickedUsageResume: ($, { resume }) =>
      $.emit(ProjectCardEvents.ClearedError()).run(
        SetProjectUsageResume.make({ projectId: $.props.timeline.projectId, resume }).pipe(settled),
      ),
    SucceededChange: ($) => $.model,
    FailedChange: ($, { message }) => $.emit(ProjectCardEvents.Failed({ message })),
  },
  view: (h, { now }) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { paused, usagePause, awaited, timerAt, timeline } = h.props;
    const disabled =
      !timeline.connected ||
      h.isRunning(ClearProjectWaits) ||
      h.isRunning(ResumeProject) ||
      h.isRunning(SetProjectUsageResume);
    const duration = timerAt === null || now === null ? null : timeUntil(timerAt, now, lang);
    const waits =
      awaited > 0
        ? tr("project.waitingResults", { count: awaited })
        : duration === null
          ? tr("project.waitingTimer")
          : tr("project.waitingTimerIn", { duration });
    const text =
      paused === null ? waits : paused === "usage" ? tr("project.pausedByUsage") : tr("project.pausedByUser");
    const resetDuration =
      usagePause?.resetsAt == null || now === null ? null : timeUntil(usagePause.resetsAt, now, lang);
    const usageDetail =
      paused !== "usage" || usagePause === null
        ? null
        : usagePause.resumes
          ? resetDuration === null
            ? tr("usageStop.resumesLater")
            : tr("usageStop.resumesIn", { duration: resetDuration })
          : resetDuration === null
            ? null
            : tr("usageStop.resetsIn", { duration: resetDuration });
    return h.div
      .attr(CARD, "")
      .class("shrink-0 flow-root", threadColumnClass)
      .children(
        h.section
          .attr("aria-label", paused === null ? tr("thread.waiting") : tr("project.paused"))
          .class(onComposerCardClass)
          .children(
            h.div.class("flex items-center gap-2 h-11 pl-4 pr-2.5 text-xs text-tx-2").children(
              paused !== null
                ? PausedIcon(h).class("shrink-0")
                : awaited > 0
                  ? LoadingIcon(h, { size: 14 }).class("shrink-0 text-cy")
                  : TimerIcon(h).class("shrink-0"),
              h.span
                .attr("title", text)
                .class("min-w-0 truncate tabular-nums", paused === "usage" && "font-medium text-tx")
                .children(text),
              usageDetail !== null &&
                h.span
                  .attr("title", usageDetail)
                  .class("min-w-0 shrink-9999 truncate tabular-nums")
                  .children(usageDetail),
              paused === "usage" && usagePause !== null
                ? h.span.class("ml-auto shrink-0 inline-flex items-center gap-1").children(
                    Button(h, { props: { disabled }, onPress: ProjectCardMessage.ClickedResume() })
                      .key("continue")
                      .class(buttonClass("secondary", "xs"))
                      .children(tr("usageStop.continueNow")),
                    usagePause.resumes
                      ? Button(h, {
                          props: { disabled },
                          onPress: ProjectCardMessage.ClickedUsageResume({ resume: false }),
                        })
                          .key("cancel")
                          .class(buttonClass("secondary", "xs"))
                          .children(tr("usageStop.cancelResume"))
                      : Button(h, {
                          props: { disabled },
                          onPress: ProjectCardMessage.ClickedUsageResume({ resume: true }),
                        })
                          .key("resume")
                          .class(buttonClass("primary", "xs"))
                          .children(tr("usageStop.resume")),
                  )
                : Button(h, {
                    props: { disabled },
                    onPress:
                      paused === null ? ProjectCardMessage.ClickedClearWaits() : ProjectCardMessage.ClickedResume(),
                  })
                    .class("ml-auto shrink-0", buttonClass(paused === null ? "secondary" : "primary", "xs"))
                    .children(paused === null ? tr("project.stopWaiting") : tr("project.resume")),
            ),
          ),
      );
  },
});
