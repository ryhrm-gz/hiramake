import { Schema } from "effect";
import { UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import alertCircleSvg from "@hiramake/design/icons/alert-circle.svg" with { type: "text" };
import refreshSvg from "@hiramake/design/icons/refresh.svg" with { type: "text" };
import { type Language } from "@hiramake/i18n";
import { WorktreeSetupState } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { CloseIcon } from "../icon/glyphs";
import { defineIcon } from "../icon/Icon";
import { LoadingIcon } from "../icon/LoadingIcon";
import { buttonClass, closeButtonClass, codeBlockClass } from "../kit/lib/styles";

const AlertIcon = defineIcon(alertCircleSvg, { size: 14 });
const RefreshIcon = defineIcon(refreshSvg, { size: 12 });

const WorktreeSetupBannerMessage = UiSchema.TaggedEnum({
  ClickedRerun: {},
  ClickedDismiss: {},
});

export const WorktreeSetupBannerEvents = UiSchema.TaggedEnum({
  ClickedRerun: {},
  ClickedDismiss: {},
});

const firstCommandLine = (command: string): string => command.trim().split("\n")[0]!.trim();

/**
 * Slim status bar at the top of a worktree's pane while its automatic setup runs or after it fails.
 * Finished setups stay quiet (nothing is shown).
 *
 * ```
 * div banner (running) | div alert (failed, not dismissed)
 * ```
 */
export const WorktreeSetupBannerNoDeps = Html.component({
  name: "WorktreeSetupBanner",
  props: Schema.Struct({
    setup: Schema.NullOr(WorktreeSetupState),
    connected: Schema.Boolean,
    rerunning: Schema.Boolean,
    dismissed: Schema.Boolean,
  }),
  model: Schema.Null,
  message: WorktreeSetupBannerMessage,
  events: WorktreeSetupBannerEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => null,
  update: {
    ClickedRerun: ($) => $.emit(WorktreeSetupBannerEvents.ClickedRerun()),
    ClickedDismiss: ($) => $.emit(WorktreeSetupBannerEvents.ClickedDismiss()),
  },
  view: (h) => {
    const lang = h.reads.lang;
    const { setup, connected, rerunning, dismissed } = h.props;
    if (setup === null || setup.status === "completed") return View.text("");
    if (setup.status === "running") return RunningBanner(h, setup, lang);
    if (dismissed) return View.text("");
    return FailedBanner(h, setup, { connected, rerunning }, lang);
  },
});

type H = Html.H<typeof WorktreeSetupBannerMessage.Type>;

/** `div`: quiet one-line bar while the setup command runs. */
const RunningBanner = (h: H, setup: WorktreeSetupState, lang?: Language) => {
  return h.div
    .attr("role", "status")
    .class("shrink-0 flex items-center gap-2 px-4 py-1.5 border-b border-ui bg-bg-2 text-xs text-tx-2")
    .children(
      LoadingIcon(h, { size: 12 }).class("text-cy"),
      h.span.class("shrink-0 text-tx").children(t(lang)("setup.running")),
      h.span.class("min-w-0 truncate font-mono text-2xs").children(firstCommandLine(setup.command)),
    );
};

/** `div`: failed setup notice with collapsible output, rerun and dismiss actions. */
const FailedBanner = (
  h: H,
  setup: WorktreeSetupState,
  options: { readonly connected: boolean; readonly rerunning: boolean },
  lang?: Language,
) => {
  const tr = t(lang);
  return h.div
    .attr("role", "alert")
    .class("shrink-0 flex flex-col gap-2 px-4 py-2.5 border-b border-re-ui bg-re-bg text-xs text-re-tx")
    .children(
      h.div.class("flex items-start justify-between gap-3").children(
        h.div
          .class("min-w-0 flex items-start gap-2")
          .children(
            AlertIcon(h).class("shrink-0 mt-0.5"),
            h.div
              .class("min-w-0 flex flex-col gap-0.5")
              .children(
                h.span.class("font-medium").children(tr("setup.failed")),
                setup.error !== null && h.span.class("wrap-anywhere").children(setup.error),
              ),
          ),
        h.div.class("shrink-0 flex items-center gap-1.5").children(
          Button(h, {
            props: { disabled: !options.connected || options.rerunning },
            onPress: WorktreeSetupBannerMessage.ClickedRerun(),
          })
            .class(buttonClass("secondary", "xs"))
            .children(RefreshIcon(h), options.rerunning ? tr("setup.rerunning") : tr("setup.rerun")),
          Button(h, { onPress: WorktreeSetupBannerMessage.ClickedDismiss() })
            .class(closeButtonClass("danger"))
            .attr("aria-label", tr("setup.dismissError"))
            .children(CloseIcon(h)),
        ),
      ),
      setup.output.trim() !== "" &&
        h.details.children(
          h.summary
            .class("cursor-pointer select-none underline-offset-2 hover:underline")
            .children(tr("setup.showOutput")),
          h.pre.class("mt-1.5", codeBlockClass("error")).children(setup.output),
        ),
    );
};
