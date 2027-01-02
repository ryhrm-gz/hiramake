import { Mount, type View } from "effect/ui";
import type { Html } from "effect/ui/html";
import plusSvg from "@hiramake/design/icons/plus.svg" with { type: "text" };
import { type CodeLine, columnsOf } from "../../parsers/CodeHighlighter";
import { COMMENTABLE, LINE_NUMBER, LINE_SIGN } from "../comment/lib/commentable";
import { defineIcon } from "../icon/Icon";
import { type RowScrolling, virtualRows } from "../kit/VirtualRows";
import {
  CODE_GUTTER_ATTR,
  FollowLineDrag,
  LINE_COMMENT_ATTR,
  LINE_PICK_ATTR,
  type LineDragEvent,
} from "./lib/FollowLineDrag";
import { tokenClass } from "./lib/tokenClass";

const PlusIcon = defineIcon(plusSvg, { size: 10 });

export const CODE_ROW_HEIGHT = 20;
export const TAB_SIZE = 4;
const COMMENT_TRIGGER_WIDTH = 20;

/** What a line's row says around its code. */
export interface CodeRow {
  /** The whole row: its fill. The line number repeats it, so code scrolled sideways passes under it. */
  readonly rowClass: string;
  readonly number: number | null;
  /** In a diff, `+` or `-` for a line that was added or deleted, and a space for one that was not changed. */
  readonly sign?: string | undefined;
  readonly numberClass: string;
  /** Its fill and color. */
  readonly signClass?: string | undefined;
  /** The parts of the code that differ from the line it was before. */
  readonly changedClass?: string | undefined;
  /** The color of a bar at the row's left edge, or of a line over its start where something before it is gone. */
  readonly markClass?: string | undefined;
  readonly code: CodeLine;
}

/** What the user can do with the lines beside selecting their text. */
export interface LinePicking<M> {
  /** What the button on a line's number is called. */
  readonly label: (line: number) => string;
  readonly isPicked: (line: number) => boolean;
  /** On the number of a line. With `extend`, up to it from the one picked before. */
  readonly onPick: (line: number, extend: boolean) => M;
  /** On the code. */
  readonly onPressCode: M;
  /** Pointer drags across line numbers or comment triggers. */
  readonly onDrag?: ((event: LineDragEvent) => M) | undefined;
  /** Gutter `+` trigger to comment directly on a line (or drag across lines). Omitted when there is no composer. */
  readonly comment?:
    | {
        readonly label: (line: number) => string;
        readonly isActive: (line: number) => boolean;
        readonly onComment: (line: number) => M;
      }
    | undefined;
}

/** The code of a line, each token in its color. */
const CodeText = <M>(h: Html.H<M>, { code, changedClass }: CodeRow, codeClass: string, onPress?: M) => {
  const text = h.code.class("grow pr-6 font-mono whitespace-pre", codeClass).children(
    code.map(({ text, scope, changed }) => {
      const color = scope === null ? undefined : tokenClass(scope);
      const ground = changed === true ? changedClass : undefined;
      return color === undefined && ground === undefined ? text : h.span.class(color, ground).children(text);
    }),
  );
  return onPress === undefined ? text : text.on("pointerdown", onPress);
};

/** The room around a line's sign and before its code. */
export interface CodeSpacing {
  readonly signClass: string;
  readonly codeClass: string;
}

const PANE_SPACING: CodeSpacing = { signClass: "px-1.75", codeClass: "pl-3" };

const numberClass = "box-content pl-3 pr-1.5 text-right tabular-nums";

/** `button` | `span`: the line's number, which picks the line where lines can be picked. */
const LineNumber = <M>(h: Html.H<M>, row: CodeRow, digits: number, picking: LinePicking<M> | undefined) => {
  const { number } = row;
  const width = { width: `${digits}ch` };
  if (number === null || picking === undefined) {
    return h.span
      .class(numberClass, row.numberClass)
      .style(width)
      .children(number === null ? "" : String(number));
  }
  return h.button
    .attrs({
      type: "button",
      // There are as many as lines, too many to go through with Tab.
      tabindex: "-1",
      "aria-label": picking.label(number),
      "aria-pressed": picking.isPicked(number) ? "true" : "false",
      [LINE_PICK_ATTR]: String(number),
    })
    .class(numberClass, "cursor-pointer hover:text-tx", row.numberClass)
    .style(width)
    .on("click", ({ shift }) => picking.onPick(number, shift))
    .children(String(number));
};

/** `span`: gutter `+` trigger beside a line's number, shown on row hover (desktop) to comment directly. */
const LineCommentTrigger = <M>(h: Html.H<M>, number: number, comment: NonNullable<LinePicking<M>["comment"]>) =>
  h.span.class("w-5 shrink-0 flex items-center justify-center phone:hidden").children(
    h.button
      .attrs({
        type: "button",
        tabindex: "-1",
        "aria-label": comment.label(number),
        [LINE_COMMENT_ATTR]: String(number),
      })
      .class(
        "size-4 rounded-sm border border-cy-ui bg-cy-bg-2 text-cy-tx flex items-center justify-center cursor-pointer transition-[opacity,background-color,color,border-color,scale] duration-120 hover:border-tx hover:bg-tx hover:text-bg motion-safe:active:scale-95",
        comment.isActive(number) ? "opacity-100" : "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100",
      )
      .on("click", comment.onComment(number))
      .children(PlusIcon(h)),
  );

/** How many columns the widest line takes, the largest number, and the longest sign: 0 where no line has one. */
export interface CodeWidths {
  readonly columns: number;
  readonly digits: number;
  readonly signs: number;
}

const measure = (rows: ReadonlyArray<CodeRow>): CodeWidths => {
  let columns = 0;
  let digits = 0;
  let signs = 0;
  for (const row of rows) {
    columns = Math.max(columns, columnsOf(row.code.map((token) => token.text).join(""), TAB_SIZE));
    if (row.number !== null) digits = Math.max(digits, 2, String(row.number).length);
    signs = Math.max(signs, row.sign?.length ?? 0);
  }
  return { columns, digits, signs };
};

/**
 * ```
 * div row
 * ├─ span gutter  mark, LineNumber, sign (each only where some line has one)
 * ├─ code
 * └─ end (what the line has after its code)
 * ```
 */
export const CodeRowView = <M>(
  h: Html.H<M>,
  row: CodeRow,
  key: string,
  { digits, signs }: Pick<CodeWidths, "digits" | "signs">,
  {
    picking,
    spacing = PANE_SPACING,
    end,
  }: {
    readonly picking?: LinePicking<M> | undefined;
    readonly spacing?: CodeSpacing | undefined;
    readonly end?: View.Content<M, never> | undefined;
  } = {},
) =>
  h.div
    .key(key)
    .attrs({ [LINE_SIGN]: row.sign, [LINE_NUMBER]: row.number === null ? undefined : String(row.number) })
    .class("group/row flex", row.rowClass)
    .children(
      h.span
        .attrs({
          [CODE_GUTTER_ATTR]: "",
          "aria-hidden": picking === undefined ? "true" : undefined,
        })
        .class("sticky left-0 shrink-0 flex select-none", row.rowClass)
        .children(
          row.markClass !== undefined &&
            h.span.attrs({ "aria-hidden": "true", "data-line-mark": "" }).class("absolute left-0 top-0", row.markClass),
          digits > 0 && LineNumber(h, row, digits, picking),
          row.number !== null && picking?.comment !== undefined && LineCommentTrigger(h, row.number, picking.comment),
          signs > 0 &&
            h.span
              .class("box-content whitespace-pre", spacing.signClass, row.signClass)
              .style({ width: `${signs}ch` })
              .children(row.sign ?? ""),
        ),
      CodeText(h, row, spacing.codeClass, picking?.onPressCode),
      end,
    );

/** On what rows of code are in. */
export const codeLinesClass = "min-w-full font-mono text-xs leading-5 tab-4";

/** How wide the rows are: only some are drawn, so it comes from the longest line. It is right within `codeLinesClass`. */
export const codeWidth = ({ columns, digits, signs }: CodeWidths, extra = 0): string =>
  `calc(${digits + signs + columns}ch + ${72 + extra}px)`;

/** `div`: a few lines, all in the DOM and as many as there are, for a frame that scrolls them. */
export const CodeLines = <M>(h: Html.H<M>, rows: ReadonlyArray<CodeRow>, spacing?: CodeSpacing) => {
  const widths = measure(rows);
  return h.div
    .class(codeLinesClass, "w-max")
    .children(rows.map((row, index) => CodeRowView(h, row, String(index), widths, { spacing })));
};

/**
 * Numbered lines of code that scroll both ways; the numbers stay at the left edge.
 *
 * ```
 * div viewport
 * └─ div lines (as wide as the longest line)
 *    └─ CodeRowView
 * ```
 */
export const CodeRows = <M>(
  h: Html.H<M>,
  options: {
    readonly testId: string;
    readonly viewportId?: string | undefined;
    readonly rows: ReadonlyArray<CodeRow>;
    /** The file's path, where its lines can be commented on. */
    readonly commentable?: string | undefined;
    readonly picking?: LinePicking<M> | undefined;
    readonly scrolling?: RowScrolling<M> | undefined;
  },
) => {
  const { rows } = options;
  const widths = measure(rows);
  const extra = options.picking?.comment !== undefined ? COMMENT_TRIGGER_WIDTH : 0;
  const baseViewport = h.div.attr("id", options.viewportId).class("flex-1 min-h-0 overflow-auto outline-none");
  const viewport =
    options.picking?.onDrag !== undefined
      ? baseViewport.onMount(
          FollowLineDrag({ lineCount: rows.length, rowHeight: CODE_ROW_HEIGHT }).pipe(
            Mount.map(options.picking.onDrag),
          ),
        )
      : baseViewport;
  return virtualRows(h, {
    key: "lines",
    count: rows.length,
    rowHeight: CODE_ROW_HEIGHT,
    viewport,
    list: h.div
      .attrs({ "data-testid": options.testId, [COMMENTABLE]: options.commentable })
      .class(codeLinesClass, "py-1")
      .style({ width: codeWidth(widths, extra) }),
    row: (index) => CodeRowView(h, rows[index]!, String(index), widths, { picking: options.picking }),
    scrolling: options.scrolling,
  });
};
