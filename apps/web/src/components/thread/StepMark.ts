import type { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import { type TodoStatus, todoStatusLabel } from "../../parsers/ToolCallParser";
import { CloseIcon } from "../icon/glyphs";
import { defineIcon } from "../icon/Icon";
import checkSvg from "@hiramake/design/icons/check.svg" with { type: "text" };

const DoneIcon = defineIcon(checkSvg, { size: 14 });

/**
 * `span`: how far a step of a plan is, in the plan's card and in the call that set it. In a list that is
 * `group/steps`, with `MarkShown`, a check is drawn and a dot grows as the step gets that far.
 */
export const StepMark = <M>(h: Html.H<M>, status: TodoStatus, language?: Language) =>
  h.span
    .class("shrink-0 inline-flex items-center justify-center size-3.5")
    .children(mark(h, status).key(status), h.span.class("sr-only").children(todoStatusLabel(status, language)));

const drawnClass =
  "[clip-path:inset(0)] transition-[clip-path] duration-300 ease-smooth-out motion-reduce:transition-none group-data-shown/steps:starting:[clip-path:inset(0_100%_0_0)]";
const grownClass =
  "transition-[scale,opacity] duration-300 ease-smooth-out motion-reduce:transition-none group-data-shown/steps:starting:scale-30 group-data-shown/steps:starting:opacity-0";

/**
 * A check once the step is done, a dot while the agent is on it, and a ring before. The dot stands still, as a call goes
 * on saying that a step is under way long after it was.
 */
const mark = <M>(h: Html.H<M>, status: TodoStatus) => {
  switch (status) {
    case "done":
      return DoneIcon(h).class("text-gr", drawnClass);
    case "running":
      return h.span.class("size-2.5 rounded-full bg-cy", grownClass);
    case "pending":
      return h.span.class("size-2.5 rounded-full border-[1.5px] border-tx-3");
    case "failed":
      return CloseIcon(h).class("text-re");
    case "skipped":
      return h.span.class("w-2.5 h-0.5 bg-tx-3");
  }
};
