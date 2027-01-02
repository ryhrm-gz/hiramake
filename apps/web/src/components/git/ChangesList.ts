import type { Html } from "effect/ui/html";
import { Button, VirtualList, type VirtualListScrollTo } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import type { GitLineChange } from "@hiramake/protocol";
import { t } from "../../services/AppLanguage";
import { failureMessage } from "../../services/Commands";
import { CODE_ROW_HEIGHT, codeLinesClass, CodeRowView, codeWidth } from "../code/CodeRows";
import { COMMENTABLE } from "../comment/lib/commentable";
import arrowBackSvg from "@hiramake/design/icons/arrow-back.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import { LoadingIcon } from "../icon/LoadingIcon";
import gitCommitSvg from "@hiramake/design/icons/git-commit.svg" with { type: "text" };
import { focusRingClass, insetFocusRingClass } from "../kit/lib/styles";
import {
  DiscardedFileView,
  FileHeadingView,
  type HeadingContext,
  paneWideClass,
  SectionHeadingView,
  textButtonClass,
  UndoDiscardButton,
} from "./ChangeHeadings";
import { type ChangesEnd, type ChangesNote, type ChangesRow, type ChangesRows, diffRowOf } from "./lib/changeRows";
import { codeRowOf } from "./lib/codeRowOf";
import { type ChangesView, GitDiffPanelMessage } from "./lib/GitDiffPanelModel";
import { KeepPaneWidth } from "./lib/KeepPaneWidth";
import { LINE_CHANGE, MarkPointedChange } from "./lib/MarkPointedChange";
import { sectionOutOf } from "./lib/sectionOutOf";

const CommitIcon = defineIcon(gitCommitSvg, { size: 14 });
const DiscardIcon = defineIcon(arrowBackSvg, { size: 11 });

type H = Html.H<GitDiffPanelMessage>;
type RowOf<Tag extends ChangesRow["_tag"]> = Extract<ChangesRow, { readonly _tag: Tag }>;

interface ListContext extends HeadingContext {
  /** Whether files are under the heading of a turn or a commit, which stays above theirs. */
  readonly hasSections: boolean;
  readonly digits: number;
}

/**
 * All changes in one column, which scrolls both ways: headings stay at its top and its left edge while their lines go by.
 * Only the rows in view are drawn, so that thousands of lines scroll as smoothly as a few.
 *
 * ```
 * div viewport
 * └─ div (as wide as the longest line)  KeepPaneWidth
 *    ├─ LeftSection
 *    └─ div lines  MarkPointedChange
 *       └─ SectionRow | FileRow | DiscardedFileRow | LineRow | DiscardedLinesRow | GapRow | NoteRow | RoomRow | EndRow
 * ```
 */
export const ChangesList = (
  h: H,
  options: HeadingContext & {
    readonly view: ChangesView;
    readonly list: ChangesRows;
    readonly scrollTo: VirtualListScrollTo | null;
  },
) => {
  const { view, list, scrollTo, now, atWork, language } = options;
  const { rows, columns, digits } = list;
  const context: ListContext = { hasSections: view !== "all", digits, now, atWork, language };
  const keys = rows.map(({ key }) => key);
  return VirtualList(h, {
    key: view,
    props: {
      keys,
      sizes: rows.map(({ height }) => height),
      itemSize: CODE_ROW_HEIGHT,
      measure: false,
      overscan: 12,
      initialCount: 60,
      sticky: rows.flatMap(({ _tag }, index) => (_tag === "Section" || _tag === "File" ? [index] : [])),
      ...(scrollTo === null ? {} : { scrollTo }),
    },
    onEmit: {
      Scrolled: ({ first, firstOffset, scrolling }) => {
        const key = keys[first];
        return scrolling || key === undefined
          ? undefined
          : GitDiffPanelMessage.Scrolled({ place: { key, offset: firstOffset } });
      },
    },
    view: (parts) => {
      const left = sectionOutOf(rows, parts.items);
      return parts.viewport(h.div.class("isolate flex-1 min-h-0 overflow-auto outline-none")).children(
        h.div
          .class("group/changes relative w-max min-w-full")
          .onMount(KeepPaneWidth())
          .children(
            left !== undefined && LeftSection(h, left, context),
            parts
              .list(
                h.div
                  .attr("data-testid", "diff-lines")
                  .class(codeLinesClass)
                  .onMount(MarkPointedChange())
                  .style({ width: codeWidth({ columns, digits, signs: 1 }) }),
              )
              .children(parts.items.map((index) => parts.item({ element: RowView(h, rows[index]!, context), index }))),
          ),
      );
    },
  });
};

const RowView = (h: H, row: ChangesRow, context: ListContext) => {
  switch (row._tag) {
    case "Section":
      return SectionRow(h, row, context);
    case "File":
      return FileRow(h, row, context);
    case "DiscardedFile":
      return DiscardedFileRow(h, row, context);
    case "Line":
      return LineRow(h, row, context);
    case "DiscardedLines":
      return DiscardedLinesRow(h, row, context);
    case "Gap":
      return GapRow(h, row, context);
    case "Note":
      return NoteRow(h, row, context);
    case "Room":
      return RoomRow(h, row);
    case "End":
      return EndRow(h, row, context);
  }
};

const SectionContent = (h: H, { section, open, action }: RowOf<"Section">, context: ListContext) =>
  h.div
    .class("sticky top-0 h-12 bg-bg border-b border-ui pointer-events-auto")
    .children(
      section.heading !== null &&
        SectionHeadingView(h, { ...section, heading: section.heading }, { open, action }, context),
    );

/**
 * ```
 * div row
 * └─ div (as high as all that is under the heading)
 *    └─ SectionContent | div (stays at the top)
 * ```
 *
 * The row itself stays where it is, as the list takes from the rows how far it is scrolled.
 */
const SectionRow = (h: H, row: RowOf<"Section">, context: ListContext) =>
  h.div
    .key(row.key)
    .class("relative")
    .children(
      h.div
        .class(reachClass, "top-0 z-20")
        .style({ height: `${row.reach}px` })
        .children(SectionContent(h, row, context)),
    );

const reachClass = "absolute inset-x-0 pointer-events-none";

/**
 * `div`: the heading of the section that the lines at the top are in, where it would be in the list. The list draws no
 * more than the last heading above what is in view, which is a file's.
 */
const LeftSection = (h: H, row: RowOf<"Section">, context: ListContext) =>
  h.div
    .key("left-section")
    .class(reachClass, "z-20")
    .style({ top: `${row.top}px`, height: `${row.reach}px` })
    .children(SectionContent(h, row, context));

/** As `SectionRow`, below the heading of the section. */
const FileRow = (h: H, row: RowOf<"File">, context: ListContext) =>
  h.div
    .key(row.key)
    .class("relative")
    .children(
      h.div
        .class(reachClass, "top-0 z-10")
        .style({ height: `${row.reach}px` })
        .children(
          h.div
            .class("sticky h-9 bg-bg border-b border-ui pointer-events-auto", context.hasSections ? "top-12" : "top-0")
            .children(FileHeadingView(h, row.file, context)),
        ),
    );

const DiscardedFileRow = (h: H, { key, file }: RowOf<"DiscardedFile">, context: ListContext) =>
  h.div
    .key(key)
    .class("bg-bg border-b border-ui")
    .children(DiscardedFileView(h, file, context.hasSections, context));

/** At the edge of all lines of the change that the pointer is on, as far as it goes. */
const pointedClass = "w-0.5 h-full bg-tx-3 opacity-0 group-data-pointed/row:opacity-100";

/** A line, and what is to be done with the change that it is in. */
const LineRow = (h: H, row: RowOf<"Line">, { digits, atWork, language }: ListContext) => {
  const { key, file, change, underway } = row;
  const code = codeRowOf(diffRowOf(row));
  const canDiscard = change !== null && !underway && !atWork;
  return CodeRowView(
    h,
    canDiscard ? { ...code, markClass: pointedClass } : code,
    key,
    { digits, signs: 1 },
    { end: canDiscard ? DiscardLines(h, row, change, language) : undefined },
  )
    .attrs({
      [COMMENTABLE]: file.path,
      [LINE_CHANGE]: canDiscard ? `${change.from.start}+${change.to.start}|${file.key}` : undefined,
    })
    .class(underway && "opacity-45");
};

/**
 * `button`: throws the change away. Each of its lines has one, at the end of what is in view while the pointer is on that
 * line. To the keyboard and to a finger they are one, on the first.
 */
const DiscardLines = (
  h: H,
  { file, block, index }: RowOf<"Line">,
  change: GitLineChange,
  language: Language | undefined,
) => {
  const isFirst = block.lines[index - 1]?.change !== change;
  return h.span.class("sticky right-0 shrink-0 w-0 select-none").children(
    h.button
      .attrs({
        type: "button",
        "aria-label": t(language)("diff.discardLinesLabel"),
        "aria-hidden": isFirst ? undefined : "true",
        tabindex: isFirst ? undefined : "-1",
      })
      .class(
        "absolute right-2 top-px h-4.5 px-1.5 items-center gap-1 rounded-full border border-ui-2 bg-bg-2 text-tx-2 font-sans text-2xs leading-none whitespace-nowrap cursor-pointer hover:bg-ui hover:text-tx",
        "pointer-fine:opacity-0 pointer-fine:group-hover/row:opacity-100 focus-visible:opacity-100",
        isFirst ? "inline-flex" : "hidden pointer-fine:inline-flex",
        focusRingClass,
      )
      .on("click", GitDiffPanelMessage.ClickedDiscard({ key: file.key, lines: change }))
      .children(DiscardIcon(h), h.span.class("hidden pointer-fine:inline").children(t(language)("diff.discardLines"))),
  );
};

/** `div`: says that a change was here, and has it there again once the button is pressed. */
const DiscardedLinesRow = (h: H, { key, discard }: RowOf<"DiscardedLines">, { atWork, language }: ListContext) =>
  h.div
    .key(key)
    .class("bg-bg-2")
    .children(
      h.div
        .class("flex items-center gap-1 pl-15 pr-2 text-xs text-tx-2", paneWideClass)
        .children(
          h.span.class("min-w-0 truncate").children(t(language)("diff.discardedLines")),
          UndoDiscardButton(h, discard, atWork, language),
        ),
    );

const wideButtonClass = `block text-left text-xs truncate cursor-pointer ${insetFocusRingClass}`;

/** `div`: stands for unchanged lines, and shows them once it is pressed. */
const GapRow = (h: H, { key, lines, context: place, state }: RowOf<"Gap">, { language }: ListContext) => {
  const tr = t(language);
  const text = `${tr("diff.showUnchangedLines", { count: lines })}${place === "" ? "" : ` · ${place}`}`;
  return h.div
    .key(key)
    .class("bg-bg-2")
    .children(
      Button(h, { onPress: GitDiffPanelMessage.OpenedGap({ key }), props: { disabled: state !== "closed" } })
        .attr("aria-busy", state === "loading" ? "true" : undefined)
        .class(paneWideClass, wideButtonClass, "pl-15 pr-3 text-tx-2 enabled:hover:text-tx disabled:cursor-default")
        .children(state === "failed" ? tr("diff.gapFailed") : text),
    );
};

const RoomRow = (h: H, { key }: RowOf<"Room">) => h.div.key(key).class("bg-bg border-b border-ui");

const noteText = (note: ChangesNote, language: Language | undefined): string => {
  const tr = t(language);
  switch (note._tag) {
    case "Loading":
      return tr("diff.loading");
    case "OnlyNew":
      return tr("diff.onlyNew");
    case "Whole":
      return tr("diff.whole");
    case "Cut":
      return tr("diff.cut");
    case "Binary":
      return tr("diff.binary");
    case "NoLines":
      return tr("diff.noLines");
    case "Mode":
      return tr("diff.modeChanged", { from: note.from, to: note.to });
    case "Failed":
      return `${tr("diff.loadFailed")} ${failureMessage(note.cause)}`;
    case "FilesLeftOut":
      return tr("diff.filesLeftOut", { shown: note.shown, total: note.total });
  }
};

const noteTone = ({ _tag }: ChangesNote): string => {
  if (_tag === "Failed") return "bg-re-bg border-re-ui text-re-tx";
  return _tag === "Cut" || _tag === "FilesLeftOut" ? "bg-or-bg border-or-ui text-or-tx" : "bg-bg border-ui text-tx-2";
};

/** `div`: something to say of a file, or of all of a section, in one line, and what can be done about it. */
const NoteRow = (h: H, { key, note, file }: RowOf<"Note">, { language }: ListContext) => {
  const text = noteText(note, language);
  return h.div
    .key(key)
    .attr("role", note._tag === "Failed" ? "alert" : undefined)
    .class("border-b", noteTone(note))
    .children(
      h.div
        .class("flex items-center gap-2 pl-8 pr-2 text-xs", paneWideClass)
        .children(
          note._tag === "Loading" && LoadingIcon(h, { size: 14 }),
          h.span.attr("title", text).class("min-w-0 truncate").children(text),
          note._tag === "Failed" && NoteButton(h, t(language)("common.retry"), GitDiffPanelMessage.ClickedRefresh()),
          (note._tag === "OnlyNew" || note._tag === "Whole") &&
            file !== null &&
            NoteButton(
              h,
              t(language)(note._tag === "OnlyNew" ? "diff.showWhole" : "diff.showOnlyNew"),
              GitDiffPanelMessage.ToggledWhole({ file: file.path }),
            ),
        ),
    );
};

const NoteButton = (h: H, label: string, onPress: GitDiffPanelMessage) =>
  Button(h, { onPress }).class(textButtonClass, "ml-auto text-cy").children(label);

const endText = (end: ChangesEnd, language: Language | undefined): string => {
  const tr = t(language);
  switch (end._tag) {
    case "ToReview":
      return end.files === 0 ? tr("diff.allReviewed") : tr("diff.toReview", { count: end.files });
    case "Base":
      return tr("diff.branchedHere", { baseBranch: end.baseBranch });
    case "Pushed":
      return tr("diff.pushedUpTo", { remote: end.remote });
    case "OlderLeftOut":
      return tr("diff.olderLeftOut");
  }
};

/** `div`: what the list ends with: how many files are left to review, or where the branch begins. */
const EndRow = (h: H, { key, end }: RowOf<"End">, { language }: ListContext) =>
  h.div
    .key(key)
    .children(
      h.div
        .class("flex items-center justify-center gap-1.75 px-3 text-xs text-tx-2", paneWideClass)
        .children((end._tag === "Base" || end._tag === "Pushed") && CommitIcon(h), endText(end, language)),
    );
