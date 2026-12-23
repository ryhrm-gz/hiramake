/** A row of the sidebar, filled while it is the one shown. Its children lay themselves out. */
export const sidebarRowClass = (active: boolean): string =>
  `relative flex items-center h-8 rounded-lg text-sm text-tx ${active ? "bg-side-3" : "hover:bg-side-2"}`;

/** The button filling a sidebar row: an icon column, the label, and what trails it. */
export const sidebarRowButtonClass =
  "flex-1 min-w-0 h-full flex items-center gap-2.5 px-2.5 rounded-lg text-left cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-bl";

/** The icon column every sidebar row starts with, so their labels line up. */
export const sidebarIconClass = "shrink-0 inline-flex items-center justify-center size-4 text-tx-2";
