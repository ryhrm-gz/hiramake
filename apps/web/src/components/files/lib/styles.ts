import { insetFocusRingClass } from "../../kit/lib/styles";

/**
 * The tree beside a file's content or diff: a search field and the rows under it. A container, so rows can fit its width.
 * On a phone it stands in the place of the diff.
 */
export const treePaneClass =
  "@container/tree not-phone:w-[clamp(168px,40%,300px)] phone:w-full shrink-0 flex flex-col not-phone:border-l border-ui overflow-hidden";

/** A row of a list of files that can be pressed. */
export const fileRowClass = `flex-1 min-w-0 h-full flex items-center gap-1.5 pr-2 rounded-lg text-left text-xs cursor-pointer ${insetFocusRingClass}`;

/** The strip over a pane: what it shows, then its actions. */
export const paneHeaderClass = "shrink-0 flex items-center justify-between gap-3 h-10 pl-3 pr-2 border-b border-ui";

/** A notice across the pane, such as a file cut short. */
export const paneNoticeClass = "shrink-0 py-1.75 px-3 bg-or-bg border-b border-or-ui text-or-tx text-xs";

/** An error across the pane. */
export const paneErrorClass = "shrink-0 py-1.75 px-3 bg-re-bg border-b border-re-ui text-re-tx text-xs";
