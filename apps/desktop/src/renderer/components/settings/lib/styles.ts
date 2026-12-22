/** The centered column a category's settings sit in. */
export const settingsColumnClass = "mx-auto w-full max-w-170 px-6";

/** A card of setting rows, divided by lines. */
export const settingsCardClass = "flex flex-col px-4 rounded-2xl border border-ui bg-bg-2 divide-y divide-ui";

/** A row of the categories, filled while it is the one shown. */
export const settingsNavRowClass = (active: boolean): string =>
  `shrink-0 flex items-center gap-2.5 h-8 px-2.5 rounded-lg text-sm text-left cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-bl ${
    active ? "bg-side-3 text-tx" : "text-tx-2 hover:bg-side-2 hover:text-tx"
  }`;
