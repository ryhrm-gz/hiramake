import type { Html } from "effect/ui/html";
import { type CodeLine, columnsOf } from "../../parsers/CodeHighlighter";
import { COMMENTABLE, LINE_NUMBER, LINE_SIGN } from "../comment/lib/commentable";
import { virtualRows } from "../kit/VirtualRows";
import { tokenClass } from "./lib/tokenClass";

const ROW_HEIGHT = 20;
const TAB_SIZE = 4;

/** What a line's row says around its code. */
export interface CodeRow {
  /** The whole row: its fill. The line number repeats it, so code scrolled sideways passes under it. */
  readonly rowClass: string;
  readonly number: number | null;
  /** What a quote has before the line, for one that is of a file. */
  readonly sign?: string | undefined;
  readonly numberClass: string;
  /** The mark before the number, as wide as `w-0.75`. */
  readonly barClass: string;
  readonly code: CodeLine;
}

/** The code of a line, each token in its color. */
const CodeText = <M>(h: Html.H<M>, line: CodeLine) =>
  h.code.class("pl-3 pr-6 font-mono whitespace-pre").children(
    line.map(({ text, scope }) => {
      const className = scope === null ? undefined : tokenClass(scope);
      return className === undefined ? text : h.span.class(className).children(text);
    }),
  );

/**
 * Numbered lines of code that scroll both ways; the numbers stay at the left edge.
 *
 * ```
 * div viewport
 * └─ div lines (as wide as the longest line)
 *    └─ div row
 *       ├─ span gutter  bar, line number
 *       └─ code
 * ```
 */
export const CodeRows = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly testId: string;
    readonly rows: ReadonlyArray<CodeRow>;
    /** The file's path, where its lines can be commented on. */
    readonly commentable?: string | undefined;
  },
) => {
  const { rows } = options;
  let columns = 0;
  let digits = 2;
  for (const row of rows) {
    columns = Math.max(columns, columnsOf(row.code.map((token) => token.text).join(""), TAB_SIZE));
    if (row.number !== null) digits = Math.max(digits, String(row.number).length);
  }
  return virtualRows(h, {
    key: options.key,
    count: rows.length,
    rowHeight: ROW_HEIGHT,
    viewport: h.div.class("flex-1 min-h-0 overflow-auto outline-none"),
    // Only some rows are drawn, so the width comes from the longest line rather than the rows.
    list: h.div
      .attrs({ "data-testid": options.testId, [COMMENTABLE]: options.commentable })
      .class("min-w-full py-1 font-mono text-xs leading-5 tab-4")
      .style({ width: `calc(${digits + columns}ch + 60px)` }),
    row: (index) => {
      const row = rows[index]!;
      return h.div
        .key(String(index))
        .attrs({ [LINE_SIGN]: row.sign, [LINE_NUMBER]: row.number === null ? undefined : String(row.number) })
        .class("flex", row.rowClass)
        .children(
          h.span
            .class("sticky left-0 shrink-0 flex select-none", row.rowClass)
            .attr("aria-hidden", "true")
            .children(
              h.span.class("w-0.75", row.barClass),
              h.span
                .class("box-content pl-3 pr-1 text-right tabular-nums", row.numberClass)
                .style({ width: `${digits}ch` })
                .children(row.number === null ? "" : String(row.number)),
            ),
          CodeText(h, row.code),
        );
    },
  });
};
