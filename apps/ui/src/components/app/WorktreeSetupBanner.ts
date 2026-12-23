import { Schema } from "effect";
import { UiSchema, View } from "effect/ui";
import type { Html as HtmlNS } from "effect/ui/html";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import alertCircleSvg from "@tabler/icons/outline/alert-circle.svg" with { type: "text" };
import refreshSvg from "@tabler/icons/outline/refresh.svg" with { type: "text" };
import { WorktreeSetupState } from "@hiramake/protocol";
import { CloseIcon } from "../icon/glyphs";
import { defineIcon } from "../icon/Icon";
import { buttonClass, codeBlockClass } from "../kit/lib/styles";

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

const firstCommandLine = (command: string): string | null => {
  const line = command
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part !== "");
  return line ?? null;
};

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
}).make({
  init: () => null,
  update: {
    ClickedRerun: ($) => $.emit(WorktreeSetupBannerEvents.ClickedRerun()),
    ClickedDismiss: ($) => $.emit(WorktreeSetupBannerEvents.ClickedDismiss()),
  },
  view: (h) => {
    const { setup, connected, rerunning, dismissed } = h.props;
    if (setup === null || setup.status === "completed") return View.text("");
    if (setup.status === "running") return RunningBanner(h, setup);
    if (dismissed) return View.text("");
    return FailedBanner(h, setup, { connected, rerunning });
  },
});

type H = HtmlNS.H<typeof WorktreeSetupBannerMessage.Type>;

/** `div`: quiet one-line bar while setup copies files or runs its command. */
const RunningBanner = (h: H, setup: WorktreeSetupState) => {
  const preview = firstCommandLine(setup.command);
  return h.div
    .attr("role", "status")
    .class("shrink-0 flex items-center gap-2 px-4 py-1.5 border-b border-ui bg-bg-2 text-xs text-tx-2")
    .children(
      h.span.attr("aria-hidden", "true").class("shrink-0 size-1.75 rounded-full bg-bl motion-safe:animate-pulse"),
      h.span.class("shrink-0 text-tx").children("Worktree をセットアップ中…"),
      preview !== null && h.span.class("min-w-0 truncate font-mono text-2xs text-tx-2").children(preview),
    );
};

/** `div`: failed setup notice with collapsible output, rerun and dismiss actions. */
const FailedBanner = (
  h: H,
  setup: WorktreeSetupState,
  options: { readonly connected: boolean; readonly rerunning: boolean },
) =>
  h.div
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
                h.span.class("font-medium").children("Worktree のセットアップに失敗しました"),
                setup.error !== null && h.span.class("wrap-anywhere").children(setup.error),
              ),
          ),
        h.div.class("shrink-0 flex items-center gap-1.5").children(
          Button(h, {
            props: { disabled: !options.connected || options.rerunning },
            onPress: WorktreeSetupBannerMessage.ClickedRerun(),
          })
            .class(buttonClass("secondary", "xs"))
            .children(RefreshIcon(h), options.rerunning ? "再実行中…" : "再実行"),
          Button(h, { onPress: WorktreeSetupBannerMessage.ClickedDismiss() })
            .class("inline-flex p-0.5 cursor-pointer rounded-md hover:bg-re-bg-2")
            .attr("aria-label", "セットアップのエラーを閉じる")
            .children(CloseIcon(h)),
        ),
      ),
      setup.output.trim() !== "" &&
        h.details
          .class("text-xs")
          .children(
            h.summary
              .class("cursor-pointer select-none text-re-tx underline-offset-2 hover:underline")
              .children("出力を表示"),
            h.pre.class("mt-1.5", codeBlockClass("error")).children(setup.output),
          ),
    );
