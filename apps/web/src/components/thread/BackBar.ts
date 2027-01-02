import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { t } from "../../services/AppLanguage";
import { defineIcon } from "../icon/Icon";
import { focusRingClass } from "../kit/lib/styles";
import { threadColumnClass } from "./lib/styles";
import chevronLeftSvg from "@hiramake/design/icons/chevron-left.svg" with { type: "text" };

const BackIcon = defineIcon(chevronLeftSvg, { size: 16 });

/**
 * Takes the composer's place while the thread of a subagent or a delegate is shown, which only the agent writes to. All
 * of it goes back, but for what stands at its end.
 *
 * ```
 * div
 * └─ div card
 *    ├─ button back
 *    │  ├─ BackIcon
 *    │  ├─ span  (where to)
 *    │  ├─ kbd
 *    │  └─ span  (whose thread it is)
 *    └─ span  (`end`)
 * ```
 */
export const BackBar = <M, R>(
  h: Html.H<M>,
  {
    onBack,
    agent,
    end,
    language,
  }: {
    readonly onBack: M;
    /** Whose thread it is, in a line that gets shorter with the bar, and is left out of a very narrow one. */
    readonly agent: View.Input<M, R>;
    /** What else can be done, beside the button that goes back. */
    readonly end?: View.Input<M, never>;
    readonly language?: Language | undefined;
  },
) => {
  const label = t(language)("thread.backToOriginal");
  const agentId = h.id("back-bar-agent");
  return h.div
    .key("back-bar")
    .class("@container shrink-0 pb-4", threadColumnClass)
    .children(
      h.div
        .attr("role", "note")
        .class("flex items-center rounded-2xl border border-ui-2 bg-bg-2 text-sm text-tx-2")
        .children(
          Button(h, { onPress: onBack })
            .attrs({ "aria-label": label, "aria-describedby": agentId, "aria-keyshortcuts": "Escape" })
            // Its corners are those of the card, within the border.
            .class(
              "flex-1 min-w-0 flex items-center gap-2 h-12 pl-3 pr-4 rounded-[15px] text-start cursor-pointer transition-colors duration-150 motion-reduce:transition-none hover:bg-ui",
              focusRingClass,
            )
            .children(
              BackIcon(h),
              h.span.class("truncate font-medium text-tx").children(label),
              h.kbd
                .attr("aria-hidden", "true")
                .class(
                  "shrink-0 rounded-sm border border-ui-3 px-1.25 font-sans text-2xs leading-4 @max-md:hidden phone:hidden",
                )
                .children("esc"),
              // It gives way before the label does.
              h.span
                .attr("id", agentId)
                .class("ml-auto min-w-0 shrink-999 flex items-center gap-2 pl-2 text-xs @max-xs:hidden")
                .children(agent),
            ),
          end !== undefined && h.span.class("shrink-0 pl-1 pr-3").children(end),
        ),
    );
};
