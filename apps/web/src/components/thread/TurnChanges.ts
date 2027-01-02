import { Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { Button, Collapsible } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import type { GitBranchFile } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { TurnFiles } from "../../state/Timeline";
import { splitPath } from "../files/lib/fileTree";
import { pathTitle } from "../git/ChangeHeadings";
import { ChangeMark, LineStats } from "../git/ChangeMark";
import { defineIcon } from "../icon/Icon";
import { iconButtonClass, insetFocusRingClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { arrivingCardClass, FOLD, foldChevronMotionClass, foldLineClass } from "./lib/styles";
import { FoldPanel } from "./FoldPanel";
import chevronRightSvg from "@hiramake/design/icons/chevron-right.svg" with { type: "text" };
import fileSvg from "@hiramake/design/icons/file.svg" with { type: "text" };

const ChevronIcon = defineIcon(chevronRightSvg, { size: 12 });
const OpenIcon = defineIcon(fileSvg, { size: 14 });

/** How many files an open list begins with. One more than that is shown too, as a line that says so takes as much room. */
const FIRST_FILES = 6;

/** Shown on hover, and always on a phone, and turned down while the list is open. */
const chevronClass = `${foldChevronMotionClass} phone:opacity-100 group-hover/changes:opacity-100 group-data-open/changes:opacity-100 group-data-open/changes:rotate-90`;

/** The first file that `ClickedMore` shows, which takes the focus from the button that is gone then. */
const NextFile = Html.ref("NextFile", "button");

export const TurnChangesMessage = UiSchema.TaggedEnum({
  ReceivedChanges: {},
  ToggledList: { open: Schema.Boolean },
  ClickedMore: {},
  ClickedRest: {},
  ClickedFile: { file: Schema.String },
  ClickedOpenFile: { file: Schema.String },
});
type TurnChangesMessage = typeof TurnChangesMessage.Type;

type H = Html.H<TurnChangesMessage>;

export const TurnChangesEvents = UiSchema.TaggedEnum({
  /** The diff of one of the files is to be shown, or without one those of all. */
  OpenedChanges: { file: Schema.NullOr(Schema.String) },
  /** The file itself is to be shown. */
  OpenedFile: { file: Schema.String },
});

/**
 * Which files a turn that is over changed, folded into a line that says how many. A single one has no fold: its row
 * says all there is. Empty until the server has told, and for a turn of which it named none.
 *
 * ```
 * div turn-changes
 * └─ div content
 *    └─ ChangedFile (the only one) | div (Collapsible root)
 *       ├─ button (trigger)  how many, LineStats, the chevron
 *       └─ div (panel, while open)
 *          ├─ ChangedFile (one per file)
 *          └─ MoreFiles (while files are left out)
 * ```
 */
export const TurnChanges = Html.component({
  name: "TurnChanges",
  props: Schema.Struct({
    changes: Schema.NullOr(TurnFiles),
    /** Whether the worktree was removed: the files are only named then, as there is nowhere to open them. */
    archived: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({
    open: Schema.Boolean,
    /** Whether all files that the server named are shown. */
    all: Schema.Boolean,
    /** Whether they came while the turn was on screen, and not with a thread that is opened. */
    arrived: Schema.Boolean,
  }),
  message: TurnChangesMessage,
  events: TurnChangesEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ open: false, all: false, arrived: false }),
  onPropsChange: ({ changes }, previous) =>
    changes !== null && previous.changes === null ? TurnChangesMessage.ReceivedChanges() : undefined,
  update: {
    ReceivedChanges: ($) => $.evolve({ arrived: true }),
    ToggledList: ($, { open }) => $.evolve({ open }),
    ClickedMore: ($) => $.evolve({ all: true }).run(Command.asNoop(HtmlCommand.Focus.make({ ref: NextFile }))),
    ClickedRest: ($) => $.emit(TurnChangesEvents.OpenedChanges({ file: null })),
    ClickedFile: ($, { file }) => $.emit(TurnChangesEvents.OpenedChanges({ file })),
    ClickedOpenFile: ($, { file }) => $.emit(TurnChangesEvents.OpenedFile({ file })),
  },
  view: (h, { open, all, arrived }) => {
    const lang = h.reads.lang;
    const { changes, archived = false } = h.props;
    const root = h.div.attr("data-testid", "turn-changes");
    if (changes === null || changes.list === null) return root;
    const { files, list } = changes;
    // As far to the left as the lines between two messages. Only what is new in the page can rise into place, which the
    // root is not.
    const content = h.div.class("-mx-2 mt-2", arrived && arrivingCardClass);
    const [only] = list;
    if (files === 1 && only !== undefined)
      return root.children(content.children(ChangedFile(h, only, { archived, language: lang })));
    const shown = all || list.length <= FIRST_FILES + 1 ? list : list.slice(0, FIRST_FILES);
    return root.children(
      content.children(
        Collapsible(h, {
          key: "list",
          props: { open },
          onEmit: {
            Toggled: ({ open }) => TurnChangesMessage.ToggledList({ open }),
            Settled: () => undefined,
          },
          view: (fold) =>
            // Not a `FOLD`: a list that is opened at the timeline's end, where it mostly is, would go on behind the composer.
            fold.root(h.div.class("group/changes")).children(
              fold
                .trigger(h.button.class("px-2 phone:min-h-9", foldLineClass))
                .children(
                  h.span.class("min-w-0 truncate").children(t(lang)("thread.changedFiles", { count: files })),
                  LineStats(h, changes),
                  h.span.attr("aria-hidden", "true").class(chevronClass).children(ChevronIcon(h)),
                ),
              fold.panel(FoldPanel(h))?.children(
                h.div.class("flex flex-col mt-1 ml-2 pl-1 border-l border-ui").children(
                  shown.map((file, index) =>
                    ChangedFile(h, file, { archived, next: all && index === FIRST_FILES, language: lang }),
                  ),
                  files > shown.length &&
                    MoreFiles(h, {
                      count: files - shown.length,
                      named: shown.length < list.length,
                      archived,
                      language: lang,
                    }),
                ),
              ),
            ),
        }),
      ),
    );
  },
});

const fileClass = "min-w-0 flex items-center gap-2 h-7 phone:h-9 px-2 rounded-lg text-start text-sm text-tx";

/**
 * ```
 * div
 * ├─ button (shows its diff) | div (archived)  ChangeMark, name, folder, LineStats
 * └─ OpenFileButton (while the pointer is on it, unless the file is gone)
 * ```
 */
const ChangedFile = (
  h: H,
  file: GitBranchFile,
  {
    archived,
    next = false,
    language,
  }: { readonly archived: boolean; readonly next?: boolean; readonly language: Language | undefined },
) => {
  const { path, kind } = file;
  const { name, directory } = splitPath(path);
  const title = pathTitle(file);
  const content = [
    h.span.class("shrink-0 inline-flex").children(ChangeMark(h, kind, language)),
    h.span.class("shrink-0 max-w-[60%] truncate").children(name),
    // One too long for its place loses its start.
    h.span
      .class("flex-1 min-w-0 truncate text-left text-xs text-tx-2 [direction:rtl]")
      .children(h.bdi.attr("dir", "ltr").children(directory)),
    LineStats(h, file),
  ];
  if (archived) return h.div.key(path).attr("title", title).class(fileClass).children(content);
  const row = Button(h, { onPress: TurnChangesMessage.ClickedFile({ file: path }) });
  return h.div
    .key(path)
    .class("group/file flex items-center rounded-lg hover:bg-bg-2")
    .children(
      (next ? row.ref(NextFile) : row)
        .attr("title", title)
        .class("flex-1 cursor-pointer", fileClass, insetFocusRingClass)
        .children(content),
      kind !== "deleted" && OpenFileButton(h, path, language),
    );
};

/** `span`: the button that shows the file itself. */
const OpenFileButton = (h: H, path: string, language: Language | undefined) => {
  const label = t(language)("files.openFile");
  return h.span
    .class(
      "shrink-0 phone:hidden pointer-fine:hidden pointer-fine:group-hover/file:inline-flex pointer-fine:group-focus-within/file:inline-flex",
    )
    .children(
      withTip(h, {
        key: `open|${path}`,
        label,
        trigger: Button(h, { onPress: TurnChangesMessage.ClickedOpenFile({ file: path }) })
          .attr("aria-label", label)
          .class(iconButtonClass())
          .children(OpenIcon(h)),
      }),
    );
};

/**
 * `button`: shows the files that are `named` but not shown yet, or all in the changes' tab where the server named no
 * more. `div`: only says how many those are, in an archived thread.
 */
const MoreFiles = (
  h: H,
  {
    count,
    named,
    archived,
    language,
  }: {
    readonly count: number;
    readonly named: boolean;
    readonly archived: boolean;
    readonly language: Language | undefined;
  },
) => {
  const tr = t(language);
  // Its text begins where the names do.
  const moreClass = "self-start flex items-center h-7 phone:h-9 pl-7.5 pr-2 rounded-lg text-xs text-tx-2";
  if (archived && !named) return h.div.class(moreClass).children(tr("thread.moreFiles", { count }));
  return (
    Button(h, { onPress: named ? TurnChangesMessage.ClickedMore() : TurnChangesMessage.ClickedRest() })
      // The files that are there stay where they are, and those that come are added below.
      .attr(FOLD, named ? "" : undefined)
      .class("cursor-pointer hover:text-tx", moreClass, insetFocusRingClass)
      .children(tr(named ? "thread.moreFiles" : "thread.moreFilesInChanges", { count }))
  );
};
