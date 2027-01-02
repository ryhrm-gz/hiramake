import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import type { GitBranchFile } from "@hiramake/protocol";
import arrowBackSvg from "@hiramake/design/icons/arrow-back.svg" with { type: "text" };
import { t } from "../../services/AppLanguage";
import { CopyPathButton } from "../files/PaneActions";
import { PathLabel } from "../files/PathLabel";
import { defineIcon } from "../icon/Icon";
import { LoadingIcon } from "../icon/LoadingIcon";
import chevronDownSvg from "@hiramake/design/icons/chevron-down.svg" with { type: "text" };
import { checkbox } from "../kit/Check";
import { agoLabel } from "../kit/lib/agoLabel";
import { iconButtonClass, insetFocusRingClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { ChangeLabel, LineStats } from "./ChangeMark";
import type { DiscardedFile, DiscardsTo } from "./lib/discards";
import { type Discard, GitDiffPanelMessage } from "./lib/GitDiffPanelModel";
import { gitOperationLabel } from "./lib/gitOperations";
import type { ChangesSection, SectionHeading, ShownFile } from "./lib/shownChanges";

const ChevronIcon = defineIcon(chevronDownSvg, { size: 14 });
const DiscardIcon = defineIcon(arrowBackSvg, { size: 14 });

type H = Html.H<GitDiffPanelMessage>;

/** What a row that is as wide as the pane (`KeepPaneWidth`), and not as the longest line, has its content in. */
export const paneWideClass = "sticky left-0 w-(--pane-width) h-full font-sans";

const foldClass = `flex-1 min-w-0 h-full flex items-center gap-1.75 rounded-lg text-left cursor-pointer ${insetFocusRingClass}`;

/** `button`: folds what is below it, with a chevron that turns as it does. */
const Fold = (h: H, open: boolean, onPress: GitDiffPanelMessage) =>
  Button(h, { onPress })
    .attr("aria-expanded", open ? "true" : "false")
    .class("group/fold", foldClass)
    .children(
      ChevronIcon(h).class(
        "shrink-0 text-tx-3 group-hover/fold:text-tx transition-[rotate] duration-150 ease-smooth-out motion-reduce:transition-none",
        !open && "-rotate-90",
      ),
    );

export interface HeadingContext {
  /** Null right after the start. */
  readonly now: string | null;
  /** While the agent works, nothing can be thrown away or taken back. */
  readonly atWork: boolean;
  readonly language: Language | undefined;
}

/** A button in words at the end of a row. */
export const textButtonClass = `shrink-0 px-1.5 py-0.5 rounded-lg text-xs whitespace-nowrap cursor-pointer enabled:hover:bg-ui disabled:cursor-default disabled:opacity-45 ${insetFocusRingClass}`;

/** What is only there while the pointer or the focus is on the row, but always without a pointer. */
const onFileClass =
  "pointer-fine:hidden pointer-fine:group-hover/file:inline-flex pointer-fine:group-focus-within/file:inline-flex";
const onSectionClass =
  "pointer-fine:hidden pointer-fine:group-hover/section:inline-flex pointer-fine:group-focus-within/section:inline-flex";

/** What the section is called: the message of a turn, or the first line of a commit's. */
const titleOf = (heading: SectionHeading, language: Language | undefined): string => {
  const tr = t(language);
  switch (heading._tag) {
    case "Turn":
      return heading.gitAction !== null
        ? gitOperationLabel(heading.gitAction, language)
        : (heading.title ?? tr("diff.turnWithoutMessage"));
    case "Between":
      return tr("diff.betweenTurns");
    case "Uncommitted":
      return tr("diff.uncommitted");
    case "Commit":
      return heading.subject;
  }
};

/** When it was, or that it still is, with a dot after it. */
const timeOf = (h: H, heading: SectionHeading, { now, language }: HeadingContext) => {
  if (heading._tag === "Turn" && heading.running) {
    return [LoadingIcon(h, { size: 11 }).class("text-cy mr-1 -mt-0.5"), `${t(language)("diff.turnRunning")} · `];
  }
  const at = heading._tag === "Turn" ? heading.startedAt : heading._tag === "Commit" ? heading.at : null;
  return at === null || now === null ? [] : [h.time.attr("datetime", at).children(agoLabel(at, now, language)), " · "];
};

/** `span`: a commit's id, when it was, and how many files changed. */
const SectionFacts = (h: H, heading: SectionHeading, context: HeadingContext) =>
  h.span
    .class("truncate text-2xs leading-4 text-tx-2")
    .children(
      heading._tag === "Commit" && h.span.class("font-mono").children(heading.oid.slice(0, 7)),
      heading._tag === "Commit" && " · ",
      ...timeOf(h, heading, context),
      t(context.language)("diff.fileCount", { count: heading.files }),
    );

/**
 * ```
 * div (as wide as the pane)
 * ├─ Fold └─ span title over SectionFacts
 * ├─ SectionAction (of what is not committed)
 * └─ LineStats
 * ```
 */
export const SectionHeadingView = (
  h: H,
  { key, heading }: ChangesSection & { readonly heading: SectionHeading },
  { open, action }: { readonly open: boolean; readonly action: "discard" | "undo" | null },
  context: HeadingContext,
) => {
  const title = titleOf(heading, context.language);
  return h.div.class("group/section flex items-center gap-2 pl-2 pr-3", paneWideClass).children(
    Fold(h, open, GitDiffPanelMessage.ToggledSection({ key })).children(
      h.span.class("min-w-0 flex flex-col").children(
        h.span
          .attr("title", title)
          .class("truncate text-sm leading-5", heading._tag === "Between" ? "text-tx-2" : "font-medium text-tx")
          .children(title),
        SectionFacts(h, heading, context),
      ),
    ),
    action !== null && !context.atWork && SectionAction(h, action, context.language),
    heading.files > 0 && LineStats(h, heading),
  );
};

/** `button`: throws away all that is not committed, or has it there again once all of it is gone. */
const SectionAction = (h: H, action: "discard" | "undo", language: Language | undefined) =>
  action === "discard"
    ? Button(h, { onPress: GitDiffPanelMessage.ClickedDiscardAll() })
        .class(textButtonClass, "text-tx-2 enabled:hover:text-tx inline-flex", onSectionClass)
        .children(t(language)("diff.discardAll"))
    : Button(h, { onPress: GitDiffPanelMessage.ClickedUndoDiscardAll() })
        // In line with the buttons of the files below it.
        .class(textButtonClass, "-mr-1 text-cy")
        .children(t(language)("diff.undoDiscardAll"));

/** The whole path of a file, after the one it had before it was moved. */
export const pathTitle = ({ path, origPath }: Pick<GitBranchFile, "path" | "origPath">): string =>
  origPath === null ? path : `${origPath} → ${path}`;

/**
 * ```
 * div (as wide as the pane)
 * ├─ Fold └─ PathLabel, LineStats, ChangeLabel, ChangedMark
 * ├─ CopyPathButton, DiscardButton (while the pointer is on it)
 * ├─ UndoDiscard (once what was new since the review is gone)
 * └─ ReviewCheck (among all changes)
 * ```
 */
export const FileHeadingView = (h: H, file: ShownFile, { atWork, language }: HeadingContext) => {
  const { key, path, review, kind, open, discardsTo, discarded } = file;
  return h.div
    .class("group/file flex items-center gap-1 pr-2", review === null ? "pl-6" : "pl-2", paneWideClass)
    .children(
      Fold(h, open, GitDiffPanelMessage.ToggledFile({ key })).children(
        h.span
          .class("min-w-0 inline-flex", review === "reviewed" && "opacity-60")
          .children(PathLabel(h, path, pathTitle(file))),
        !file.changes.binary && LineStats(h, file.changes),
        kind !== "modified" && ChangeLabel(h, kind, language),
        review === "changed" && ChangedMark(h, language),
      ),
      h.span
        .class("shrink-0 phone:hidden", onFileClass)
        .children(CopyPathButton(h, GitDiffPanelMessage.ClickedCopyPath({ file: path }), language, `copy|${key}`)),
      discarded.sinceReview === null
        ? discardsTo !== null &&
            h.span.class("shrink-0", onFileClass).children(DiscardButton(h, key, discardsTo, atWork, language))
        : UndoDiscard(h, discarded.sinceReview, atWork, language),
      review !== null && ReviewCheck(h, key, review === "reviewed", language),
    );
};

const discardLabel = (to: DiscardsTo, language: Language | undefined): string => {
  const tr = t(language);
  switch (to._tag) {
    case "LastCommit":
      return tr("diff.discardToCommit");
    case "Base":
      return tr("diff.discardToBase", { baseBranch: to.baseBranch });
    case "Review":
      return tr("diff.discardNew");
  }
};

/** `button`: throws away what is shown of the file. Its tip says what the file goes back to, or why it can't. */
const DiscardButton = (h: H, key: string, to: DiscardsTo, atWork: boolean, language: Language | undefined) => {
  const label = discardLabel(to, language);
  return withTip(h, {
    key: `discard|${key}`,
    label: atWork ? t(language)("diff.discardAtWork") : label,
    describesTrigger: atWork,
    trigger: Button(h, {
      onPress: GitDiffPanelMessage.ClickedDiscard({ key, lines: null }),
      props: { disabled: atWork, focusableWhenDisabled: true },
    })
      .attr("aria-label", label)
      .class(iconButtonClass(), "shrink-0 aria-disabled:opacity-45 aria-disabled:cursor-not-allowed")
      .children(DiscardIcon(h)),
  });
};

/** `span`: says that changes were thrown away, with the button to have them again. */
const UndoDiscard = (h: H, discard: Discard, atWork: boolean, language: Language | undefined) =>
  h.span
    .class("shrink-0 inline-flex items-center gap-1 text-xs text-tx-2")
    .children(h.span.children(t(language)("diff.discarded")), UndoDiscardButton(h, discard, atWork, language));

/** `button`: has the changes there again. It waits until they are gone. */
export const UndoDiscardButton = (h: H, { id, state }: Discard, atWork: boolean, language: Language | undefined) =>
  Button(h, {
    onPress: GitDiffPanelMessage.ClickedUndoDiscard({ id }),
    props: { disabled: atWork || state !== "discarded" },
  })
    .class(textButtonClass, "text-cy")
    .children(t(language)("diff.undoDiscard"));

/**
 * In the place of the heading of a file with nothing left of its changes.
 *
 * ```
 * div (as wide as the pane)
 * ├─ PathLabel (struck through)
 * └─ UndoDiscard
 * ```
 */
export const DiscardedFileView = (
  h: H,
  { path, origPath, discard }: DiscardedFile,
  inSection: boolean,
  { atWork, language }: HeadingContext,
) =>
  h.div.class("flex items-center gap-1.75 pr-2", inSection ? "pl-6" : "pl-2", paneWideClass).children(
    // As wide as the chevron of the others.
    h.span.class("shrink-0 w-3.5"),
    h.span
      .class("min-w-0 flex-1 inline-flex line-through decoration-tx-3 opacity-60")
      .children(PathLabel(h, path, pathTitle({ path, origPath }))),
    UndoDiscard(h, discard, atWork, language),
  );

/** `span`: a yellow dot, in a wide pane with words, on a file that is to be reviewed once more. */
const ChangedMark = (h: H, language: Language | undefined) =>
  h.span
    .class("shrink-0 inline-flex items-center gap-1.5 text-xs text-ye-tx whitespace-nowrap")
    .children(
      h.span.attr("aria-hidden", "true").class("size-1.75 rounded-full bg-ye"),
      h.span.class("group-not-data-wide/changes:sr-only").children(t(language)("diff.changedSinceReview")),
    );

/** `label`: the check that the user has reviewed the file. */
const ReviewCheck = (h: H, key: string, reviewed: boolean, language: Language | undefined) =>
  h.label
    .class(
      "shrink-0 h-6.5 px-2 inline-flex items-center gap-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer hover:bg-ui",
      reviewed ? "text-tx-2" : "text-tx",
    )
    .children(
      checkbox(h, {
        key: `review|${key}`,
        checked: reviewed,
        onToggle: (checked) => GitDiffPanelMessage.ToggledReview({ key, reviewed: checked }),
      }),
      t(language)("diff.review"),
    );
