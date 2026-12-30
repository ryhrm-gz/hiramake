import type { ChangesRow } from "./changeRows";

type SectionRow = Extract<ChangesRow, { readonly _tag: "Section" }>;

/**
 * The heading of the section that the first of the rows in view are in, if it is not among the `drawn` ones. They have
 * all rows in view and some around, one after the other, and a few that are kept elsewhere: a heading that stays at the
 * top, and what has the focus.
 */
export const sectionOutOf = (rows: ReadonlyArray<ChangesRow>, drawn: ReadonlyArray<number>): SectionRow | undefined => {
  let start = 0;
  let longest = 0;
  for (let from = 0, at = 1; at <= drawn.length; at++) {
    if (drawn[at] === drawn[at - 1]! + 1) continue;
    if (at - from > longest) [start, longest] = [from, at - from];
    from = at;
  }
  for (let index = drawn[start] ?? -1; index >= 0; index--) {
    const row = rows[index];
    if (row?._tag === "Section") return drawn.includes(index) ? undefined : row;
  }
  return undefined;
};
