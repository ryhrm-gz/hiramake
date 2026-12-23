import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { UiSchema } from "effect/ui";
import type { Html as HtmlNS } from "effect/ui/html";
import { Html } from "effect/ui/html";
import { Button, Menu } from "effect/ui/kit";
import chevronDownSvg from "@tabler/icons/outline/chevron-down.svg" with { type: "text" };
import codeSvg from "@tabler/icons/outline/code.svg" with { type: "text" };
import copySvg from "@tabler/icons/outline/copy.svg" with { type: "text" };
import externalLinkSvg from "@tabler/icons/outline/external-link.svg" with { type: "text" };
import changesSvg from "@tabler/icons/outline/file-diff.svg" with { type: "text" };
import playSvg from "@tabler/icons/outline/player-play.svg" with { type: "text" };
import { type GitStatus, hasConflicts } from "@hiramake/protocol";
import { WorktreeGitStatus } from "../../services/GitQueries";
import { ChangedFilesBadge } from "../git/ChangeMark";
import { GitOperationIcons } from "../git/GitOperationIcon";
import {
  canRunGitOperation,
  conflictedFiles,
  GIT_OPERATION_LABELS,
  GitOperation,
  gitOperationsFor,
} from "../git/lib/gitOperations";
import { entriesOf, totalStats, uncommittedGroups } from "../git/lib/diffEntries";
import { defineIcon } from "../icon/Icon";
import { popupMotionClass } from "../kit/lib/styles";

const ChevronIcon = defineIcon(chevronDownSvg, { size: 14, strokeWidth: 2 });
const ChangesIcon = defineIcon(changesSvg);
const EditorIcon = defineIcon(codeSvg);
const TerminalIcon = defineIcon(externalLinkSvg);
const CopyIcon = defineIcon(copySvg);
const PlayIcon = defineIcon(playSvg);

const itemClass =
  "flex items-center gap-2.5 h-8 px-2 rounded-lg text-sm text-tx cursor-pointer outline-none data-highlighted:bg-ui data-disabled:text-tx-2 data-disabled:cursor-not-allowed";
const itemIconClass = "shrink-0 text-tx-2";

const BranchMenuMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  PickedItem: { value: Schema.String },
});

type BranchMenuMessage = typeof BranchMenuMessage.Type;

export const BranchMenuEvents = UiSchema.TaggedEnum({
  PickedGitOperation: { operation: GitOperation },
  ClickedRunSetup: {},
  ClickedChanges: {},
  ClickedOpenInEditor: {},
  ClickedOpenInTerminal: {},
  ClickedCopyPath: {},
});

const otherItems = [
  { value: "changes", label: "変更" },
  { value: "editor", label: "エディターで開く" },
  { value: "terminal", label: "ターミナルで開く" },
  { value: "copy-path", label: "パスをコピー" },
];

/**
 * How many lines are uncommitted in the shown worktree and the next git operation there is something to do for, which
 * opens a menu of what to do with the worktree.
 *
 * ```
 * span (Menu)
 * ├─ button  UncommittedLines, NextMark, chevron
 * └─ div popup (while open)
 *    ├─ div <git operation>  OperationLabel, OperationNote (one per operation of gitOperationsFor)
 *    ├─ separator
 *    ├─ div 変更  ChangedFilesBadge
 *    └─ div エディターで開く, ターミナルで開く, パスをコピー
 * ```
 */
export const BranchMenuNoDeps = Html.component({
  name: "BranchMenu",
  props: Schema.Struct({
    path: Schema.String,
    connected: Schema.Boolean,
    /** The git operation on its way. */
    running: Schema.NullOr(GitOperation),
    /** Whether the project configures automatic setup for worktrees of this repo. */
    hasSetup: Schema.optional(Schema.Boolean),
    /** Whether the worktree's setup is currently running. */
    setupRunning: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: BranchMenuMessage,
  events: BranchMenuEvents,
  queries: {
    status: {
      query: WorktreeGitStatus,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
  },
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpen: ($) => $.evolve({ open: true }),
    RequestedClose: ($) => $.evolve({ open: false }),
    PickedItem: ($, { value }) => {
      const operation = GitOperation.literals.find((item) => item === value);
      if (operation !== undefined) return $.emit(BranchMenuEvents.PickedGitOperation({ operation }));
      switch (value) {
        case "run-setup":
          return $.emit(BranchMenuEvents.ClickedRunSetup());
        case "changes":
          return $.emit(BranchMenuEvents.ClickedChanges());
        case "editor":
          return $.emit(BranchMenuEvents.ClickedOpenInEditor());
        case "terminal":
          return $.emit(BranchMenuEvents.ClickedOpenInTerminal());
        case "copy-path":
          return $.emit(BranchMenuEvents.ClickedCopyPath());
        default:
          return $.model;
      }
    },
  },
  view: (h, { open }) => {
    const { connected, running } = h.props;
    const hasSetup = h.props.hasSetup === true;
    const setupRunning = h.props.setupRunning === true;
    const status = AsyncResult.isSuccess(h.queries.status) ? h.queries.status.value : null;
    const can = (operation: GitOperation) =>
      connected && running === null && status !== null && canRunGitOperation(status, operation);
    const operations = gitOperationsFor(status);
    const operationItems = operations.map((operation) => ({
      value: operation,
      label: GIT_OPERATION_LABELS[operation],
      disabled: !can(operation),
    }));
    const setupItem = hasSetup
      ? [{ value: "run-setup", label: "セットアップを実行", disabled: !connected || setupRunning }]
      : [];
    return Menu(h, {
      key: "menu",
      props: {
        open,
        items: [...operationItems, ...setupItem, ...otherItems],
        side: "bottom",
        align: "end",
        sideOffset: 6,
      },
      onEmit: {
        RequestedOpen: () => BranchMenuMessage.RequestedOpen(),
        RequestedClose: () => BranchMenuMessage.RequestedClose(),
        Picked: ({ value }) => BranchMenuMessage.PickedItem({ value }),
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Settled: () => undefined,
      },
      view: (menu) =>
        h.span.class("contents").children(
          Button(h, { element: menu.trigger({ element: h.button }) })
            .class(
              "shrink-0 h-7 flex items-center gap-1.5 px-2.5 rounded-lg font-mono text-xs text-tx cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-bl",
              open ? "bg-ui" : "hover:bg-ui",
            )
            .children(
              UncommittedLines(h, status),
              running !== null ? RunningMark(h, running) : status !== null && NextMark(h, status, can),
              ChevronIcon(h).class("shrink-0 text-tx-2"),
            ),
          menu.positioner(h.div.class("z-50")).children(
            menu
              .popup(
                h.div
                  .attr("aria-label", "ワークツリーの操作")
                  .class(
                    "w-70 p-1 flex flex-col gap-px bg-bg-2 border border-ui-2 rounded-xl shadow-menu",
                    popupMotionClass,
                  ),
              )
              // Items are drawn only while the menu shows, so closed it adds no text to the page.
              .children(
                menu.mounted && [
                  ...operations.map((operation) =>
                    menu
                      .item({ element: h.div.class(itemClass), value: operation })
                      .children(
                        GitOperationIcons[operation](h).class(itemIconClass),
                        OperationLabel(h, operation, status),
                        OperationNote(h, operation, running, status),
                      ),
                  ),
                  menu.separator(h.div.key("separator").class("h-px mx-2 my-1 bg-ui-2")),
                  hasSetup &&
                    menu
                      .item({ element: h.div.class(itemClass), value: "run-setup" })
                      .children(
                        PlayIcon(h).class(itemIconClass),
                        h.span.class("flex-1").children("セットアップを実行"),
                        setupRunning && h.span.class("shrink-0 text-xs text-tx-2").children("実行中…"),
                      ),
                  menu
                    .item({ element: h.div.class(itemClass), value: "changes" })
                    .children(
                      ChangesIcon(h).class(itemIconClass),
                      h.span.class("flex-1").children("変更"),
                      status !== null && ChangedFilesBadge(h, status.totalFiles),
                    ),
                  menu
                    .item({ element: h.div.class(itemClass), value: "editor" })
                    .children(EditorIcon(h).class(itemIconClass), "エディターで開く"),
                  menu
                    .item({ element: h.div.class(itemClass), value: "terminal" })
                    .children(TerminalIcon(h).class(itemIconClass), "ターミナルで開く"),
                  menu
                    .item({ element: h.div.class(itemClass), value: "copy-path" })
                    .children(CopyIcon(h).class(itemIconClass), "パスをコピー"),
                ],
              ),
          ),
        ),
    });
  },
});

type H = HtmlNS.H<BranchMenuMessage>;

/**
 * The lines added and deleted, both also when one is zero, or that nothing is changed. Until git's status is read, or
 * when it can't be, an icon holds their place.
 */
const UncommittedLines = (h: H, status: GitStatus | null) => {
  if (status === null) return ChangesIcon(h, { size: 14, label: "ワークツリーの操作" }).class("shrink-0 text-tx-2");
  if (status.totalFiles === 0) return h.span.class("shrink-0 font-sans text-tx-2").children("変更なし");
  const { additions, deletions } = totalStats(entriesOf(uncommittedGroups(status.files)));
  return h.span
    .class("shrink-0 inline-flex items-center gap-1.5 tabular-nums")
    .children(
      h.span.class("sr-only").children("未コミットの変更"),
      h.span.class(additions > 0 ? "text-gr" : "text-tx-2").children(`+${additions}`),
      h.span.class(deletions > 0 ? "text-re" : "text-tx-2").children(`−${deletions}`),
    );
};

const RUNNING_LABELS = {
  commit: "コミット中…",
  commitAndPush: "コミットとプッシュ中…",
  push: "プッシュ中…",
  createPullRequest: "PR を作成中…",
  mergeFromBase: "取り込み中…",
  mergeIntoBase: "マージ中…",
  resolveConflicts: "競合を解決中…",
} as const satisfies Record<GitOperation, string>;

/** Says in the button what is being done. */
const RunningMark = (h: H, operation: GitOperation) =>
  h.span
    .class("shrink-0 inline-flex items-center gap-1.5 font-sans text-2xs text-tx-2")
    .children(h.span.class("rounded-full bg-bl size-1.75 motion-safe:animate-pulse"), RUNNING_LABELS[operation]);

const markClass = "shrink-0 inline-flex items-center gap-0.5 h-4.5 pl-1 pr-1.5 rounded-full font-sans text-2xs";
const readyMarkClass = `${markClass} bg-gr-bg-2 text-gr-tx`;
const conflictMarkClass = `${markClass} bg-ye-bg-2 text-ye-tx`;

/**
 * Says in the button that there are conflicts, or the next thing that can be done: the commit, then the push, then the
 * merge, and with none of these, taking in the base branch. Commits to push while there are changes to commit too, and
 * those to take in while something else is next, are only counted.
 */
const NextMark = (h: H, status: GitStatus, can: (operation: GitOperation) => boolean) => {
  const mark = (operation: GitOperation, className: string, label: string) =>
    h.span.class(className).children(GitOperationIcons[operation](h, { size: 12 }), label);
  if (hasConflicts(status)) return can("resolveConflicts") && mark("resolveConflicts", conflictMarkClass, "競合あり");
  const count = (text: string) => h.span.class("shrink-0 text-2xs tabular-nums text-tx-2").children(text);
  const behindBase = can("mergeFromBase") && count(`↓${status.commitsBehindBase}`);
  if (can("commit")) {
    return [can("push") && count(`↑${status.push?.ahead}`), behindBase, mark("commit", readyMarkClass, "コミット可能")];
  }
  if (can("push")) return [behindBase, mark("push", readyMarkClass, "プッシュ可能")];
  if (can("mergeIntoBase")) return [behindBase, mark("mergeIntoBase", readyMarkClass, "マージ可能")];
  return can("mergeFromBase") && mark("mergeFromBase", readyMarkClass, "取り込み可能");
};

/** What a merge does with the base branch. */
const MERGE_LABELS = { mergeFromBase: " を取り込む", mergeIntoBase: " にマージ" } as const;

/** The item's label. A merge names its base branch, of which a long name gives way and not what the item does. */
const OperationLabel = (h: H, operation: GitOperation, status: GitStatus | null) =>
  (operation === "mergeFromBase" || operation === "mergeIntoBase") && status?.baseBranch != null
    ? h.span
        .class("flex flex-1 min-w-0 whitespace-pre")
        .children(
          h.span.class("min-w-0 truncate").children(status.baseBranch),
          h.span.class("shrink-0").children(MERGE_LABELS[operation]),
        )
    : h.span.class("flex-1").children(GIT_OPERATION_LABELS[operation]);

/** That it is being done, else how much it takes or why there can be none. */
const OperationNote = (h: H, operation: GitOperation, running: GitOperation | null, status: GitStatus | null) => {
  const note = operation === running ? "実行中…" : status === null ? null : noteOf(operation, status);
  return note !== null && h.span.class("shrink-0 text-xs tabular-nums text-tx-2").children(note);
};

const noteOf = (operation: GitOperation, status: GitStatus): string | null => {
  switch (operation) {
    case "commit":
      return hasConflicts(status) ? "競合を解決してください" : null;
    case "push": {
      if (status.push === null) return null;
      const { ahead, behind } = status.push;
      return behind > 0 ? `リモートが ${behind} 件先行` : ahead > 0 ? `↑${ahead}` : null;
    }
    case "mergeFromBase":
      return status.commitsBehindBase > 0 ? `↓${status.commitsBehindBase}` : null;
    case "mergeIntoBase":
      return status.commitsAheadOfBase > 0 ? `${status.commitsAheadOfBase} コミット` : null;
    case "resolveConflicts":
      return hasConflicts(status) ? `${conflictedFiles(status)} 件` : null;
    case "commitAndPush":
    case "createPullRequest":
      return null;
  }
};
