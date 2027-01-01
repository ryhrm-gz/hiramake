import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import type { GitBranchFile } from "@hiramake/protocol";
import { t } from "../../services/AppLanguage";
import { CopyPathButton } from "../files/PaneActions";
import { PathLabel } from "../files/PathLabel";
import { defineIcon } from "../icon/Icon";
import { LoadingIcon } from "../icon/LoadingIcon";
import chevronDownSvg from "@hiramake/design/icons/chevron-down.svg" with { type: "text" };
import { checkbox } from "../kit/Check";
import { agoLabel } from "../kit/lib/agoLabel";
import { insetFocusRingClass } from "../kit/lib/styles";
import { ChangeLabel, LineStats } from "./ChangeMark";
import { GitDiffPanelMessage } from "./lib/GitDiffPanelModel";
import { gitOperationLabel } from "./lib/gitOperations";
import type { ChangesSection, SectionHeading, ShownFile } from "./lib/shownChanges";

const ChevronIcon = defineIcon(chevronDownSvg, { size: 14 });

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
  readonly language: Language | undefined;
}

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
 * └─ LineStats
 * ```
 */
export const SectionHeadingView = (
  h: H,
  { key, heading }: ChangesSection & { readonly heading: SectionHeading },
  open: boolean,
  context: HeadingContext,
) => {
  const title = titleOf(heading, context.language);
  return h.div.class("flex items-center gap-2 pl-2 pr-3", paneWideClass).children(
    Fold(h, open, GitDiffPanelMessage.ToggledSection({ key })).children(
      h.span.class("min-w-0 flex flex-col").children(
        h.span
          .attr("title", title)
          .class("truncate text-sm leading-5", heading._tag === "Between" ? "text-tx-2" : "font-medium text-tx")
          .children(title),
        SectionFacts(h, heading, context),
      ),
    ),
    LineStats(h, heading),
  );
};

/** The whole path of a file, after the one it had before it was moved. */
export const pathTitle = ({ path, origPath }: Pick<GitBranchFile, "path" | "origPath">): string =>
  origPath === null ? path : `${origPath} → ${path}`;

/**
 * ```
 * div (as wide as the pane)
 * ├─ Fold └─ PathLabel, LineStats, ChangeLabel, ChangedMark
 * ├─ CopyPathButton (while the pointer is on it)
 * └─ ReviewCheck (among all changes)
 * ```
 */
export const FileHeadingView = (h: H, file: ShownFile, { language }: HeadingContext) => {
  const { key, path, review, kind, open } = file;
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
        .class(
          "shrink-0 phone:hidden pointer-fine:hidden pointer-fine:group-hover/file:inline-flex pointer-fine:group-focus-within/file:inline-flex",
        )
        .children(CopyPathButton(h, GitDiffPanelMessage.ClickedCopyPath({ file: path }), language, `copy|${key}`)),
      review !== null && ReviewCheck(h, key, review === "reviewed", language),
    );
};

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
