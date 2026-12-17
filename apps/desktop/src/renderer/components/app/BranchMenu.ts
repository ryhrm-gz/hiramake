import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { UiSchema } from "effect/ui"
import type { Html as HtmlNS } from "effect/ui/html"
import { Html } from "effect/ui/html"
import { Button, Menu } from "effect/ui/kit"
import codeSvg from "@tabler/icons/outline/code.svg" with { type: "text" }
import copySvg from "@tabler/icons/outline/copy.svg" with { type: "text" }
import gitBranchSvg from "@tabler/icons/outline/git-branch.svg" with { type: "text" }
import externalLinkSvg from "@tabler/icons/outline/external-link.svg" with { type: "text" }
import changesSvg from "@tabler/icons/outline/file-diff.svg" with { type: "text" }
import { type GitStatus, hasConflicts } from "@ade/protocol"
import { WorktreeGitStatus } from "../../services/GitQueries"
import { basenameOf } from "../../state/WorkspaceState"
import { ChangedFilesBadge, LineStats } from "../git/ChangeMark"
import { GitOperationIcons } from "../git/GitOperationIcon"
import { canRunGitOperation, conflictedFiles, GIT_OPERATION_LABELS, GitOperation, gitOperationsFor } from "../git/lib/gitOperations"
import { entriesOf, totalStats, uncommittedGroups } from "../git/lib/diffEntries"
import { headLabel } from "../git/lib/headLabel"
import { defineIcon } from "../icon/Icon"

const BranchIcon = defineIcon(gitBranchSvg, { size: 14 })
const ChangesIcon = defineIcon(changesSvg)
const EditorIcon = defineIcon(codeSvg)
const TerminalIcon = defineIcon(externalLinkSvg)
const CopyIcon = defineIcon(copySvg)

const itemClass =
  "flex items-center gap-2.5 h-8 px-2 rounded-lg text-sm text-tx cursor-pointer outline-none data-highlighted:bg-ui data-disabled:text-tx-2 data-disabled:cursor-not-allowed"
const itemIconClass = "shrink-0 text-tx-2"

const BranchMenuMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  PickedItem: { value: Schema.String },
})

type BranchMenuMessage = typeof BranchMenuMessage.Type

export const BranchMenuEvents = UiSchema.TaggedEnum({
  PickedGitOperation: { operation: GitOperation },
  ClickedChanges: {},
  ClickedOpenInEditor: {},
  ClickedOpenInTerminal: {},
  ClickedCopyPath: {},
})

const otherItems = [
  { value: "changes", label: "変更" },
  { value: "editor", label: "エディターで開く" },
  { value: "terminal", label: "ターミナルで開く" },
  { value: "copy-path", label: "パスをコピー" },
]

/**
 * The shown worktree's branch, how many lines are uncommitted in it and the next git operation there is something to do
 * for, which opens a menu of what to do with the worktree.
 *
 * ```
 * span (Menu)
 * ├─ button  branch, LineStats, NextMark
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
    /** The branch the server last reported, shown until git's status is read. */
    branch: Schema.NullOr(Schema.String),
    connected: Schema.Boolean,
    /** The git operation on its way. */
    running: Schema.NullOr(GitOperation),
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: BranchMenuMessage,
  events: BranchMenuEvents,
  queries: {
    status: {
      query: WorktreeGitStatus,
      args: ({ props }) => props.connected ? { path: props.path } : undefined,
    },
  },
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpen: ($) => $.evolve({ open: true }),
    RequestedClose: ($) => $.evolve({ open: false }),
    PickedItem: ($, { value }) => {
      const operation = GitOperation.literals.find((item) => item === value)
      if (operation !== undefined) return $.emit(BranchMenuEvents.PickedGitOperation({ operation }))
      switch (value) {
        case "changes":
          return $.emit(BranchMenuEvents.ClickedChanges())
        case "editor":
          return $.emit(BranchMenuEvents.ClickedOpenInEditor())
        case "terminal":
          return $.emit(BranchMenuEvents.ClickedOpenInTerminal())
        case "copy-path":
          return $.emit(BranchMenuEvents.ClickedCopyPath())
        default:
          return $.model
      }
    },
  },
  view: (h, { open }) => {
    const { path, branch, connected, running } = h.props
    const status = AsyncResult.isSuccess(h.queries.status) ? h.queries.status.value : null
    const label = status === null ? (branch ?? basenameOf(path)) : headLabel(status)
    const can = (operation: GitOperation) =>
      connected && running === null && status !== null && canRunGitOperation(status, operation)
    const operations = gitOperationsFor(status)
    const operationItems = operations.map((operation) => ({
      value: operation,
      label: GIT_OPERATION_LABELS[operation],
      disabled: !can(operation),
    }))
    return Menu(h, {
      key: "menu",
      props: { open, items: [...operationItems, ...otherItems], side: "bottom", align: "end", sideOffset: 6 },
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
              "min-w-0 max-w-96 h-7 flex items-center gap-1.5 px-2.5 rounded-lg font-mono text-xs text-tx cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-bl",
              open ? "bg-ui" : "hover:bg-ui",
            )
            .children(
              BranchIcon(h).class("shrink-0 text-tx-2"),
              h.span.class("min-w-0 truncate").children(label),
              status !== null && LineStats(h, totalStats(entriesOf(uncommittedGroups(status.files)))),
              running !== null ? RunningMark(h, running) : status !== null && NextMark(h, status, can),
            ),
          menu.positioner(h.div.class("z-50")).children(
            menu.popup(h.div.attr("aria-label", `${label} の操作`).class("w-70 p-1 flex flex-col gap-px bg-bg-2 border border-ui-2 rounded-xl shadow-menu"))
              // Items are drawn only while the menu is open, so closed it adds no text to the page.
              .children(open && [
                ...operations.map((operation) =>
                  menu.item({ element: h.div.class(itemClass), value: operation }).children(
                    GitOperationIcons[operation](h).class(itemIconClass),
                    OperationLabel(h, operation, status),
                    OperationNote(h, operation, running, status),
                  )
                ),
                menu.separator(h.div.key("separator").class("h-px mx-2 my-1 bg-ui-2")),
                menu.item({ element: h.div.class(itemClass), value: "changes" }).children(
                  ChangesIcon(h).class(itemIconClass),
                  h.span.class("flex-1").children("変更"),
                  status !== null && ChangedFilesBadge(h, status.totalFiles),
                ),
                menu.item({ element: h.div.class(itemClass), value: "editor" }).children(
                  EditorIcon(h).class(itemIconClass),
                  "エディターで開く",
                ),
                menu.item({ element: h.div.class(itemClass), value: "terminal" }).children(
                  TerminalIcon(h).class(itemIconClass),
                  "ターミナルで開く",
                ),
                menu.item({ element: h.div.class(itemClass), value: "copy-path" }).children(
                  CopyIcon(h).class(itemIconClass),
                  "パスをコピー",
                ),
              ]),
          ),
        ),
    })
  },
})

type H = HtmlNS.H<BranchMenuMessage>

const RUNNING_LABELS = {
  commit: "コミット中…",
  commitAndPush: "コミットとプッシュ中…",
  push: "プッシュ中…",
  createPullRequest: "PR を作成中…",
  mergeIntoBase: "マージ中…",
  resolveConflicts: "競合を解決中…",
} as const satisfies Record<GitOperation, string>

/** Says in the button what is being done. */
const RunningMark = (h: H, operation: GitOperation) =>
  h.span.class("shrink-0 inline-flex items-center gap-1.5 font-sans text-2xs text-tx-2").children(
    h.span.class("rounded-full bg-bl size-1.75 motion-safe:animate-pulse"),
    RUNNING_LABELS[operation],
  )

const markClass = "shrink-0 inline-flex items-center gap-0.5 h-4.5 pl-1 pr-1.5 rounded-full font-sans text-2xs"
const readyMarkClass = `${markClass} bg-gr-bg-2 text-gr-tx`
const conflictMarkClass = `${markClass} bg-ye-bg-2 text-ye-tx`

/**
 * Says in the button that there are conflicts, or the next thing that can be done: the commit, then the push, then the
 * merge. Commits to push while there are changes to commit too are only counted.
 */
const NextMark = (h: H, status: GitStatus, can: (operation: GitOperation) => boolean) => {
  const mark = (operation: GitOperation, className: string, label: string) =>
    h.span.class(className).children(GitOperationIcons[operation](h, { size: 12 }), label)
  if (hasConflicts(status)) return can("resolveConflicts") && mark("resolveConflicts", conflictMarkClass, "競合あり")
  if (can("commit")) {
    return [
      can("push") && h.span.class("shrink-0 text-2xs tabular-nums text-tx-2").children(`↑${status.push?.ahead}`),
      mark("commit", readyMarkClass, "コミット可能"),
    ]
  }
  if (can("push")) return mark("push", readyMarkClass, "プッシュ可能")
  return can("mergeIntoBase") && mark("mergeIntoBase", readyMarkClass, "マージ可能")
}

/** The item's label. A merge names its base branch, of which a long name gives way and not what the item does. */
const OperationLabel = (h: H, operation: GitOperation, status: GitStatus | null) =>
  operation === "mergeIntoBase" && status?.baseBranch != null
    ? h.span.class("flex flex-1 min-w-0 whitespace-pre").children(
      h.span.class("min-w-0 truncate").children(status.baseBranch),
      h.span.class("shrink-0").children(" にマージ"),
    )
    : h.span.class("flex-1").children(GIT_OPERATION_LABELS[operation])

/** That it is being done, else how much it takes or why there can be none. */
const OperationNote = (h: H, operation: GitOperation, running: GitOperation | null, status: GitStatus | null) => {
  const note = operation === running ? "実行中…" : status === null ? null : noteOf(operation, status)
  return note !== null && h.span.class("shrink-0 text-xs tabular-nums text-tx-2").children(note)
}

const noteOf = (operation: GitOperation, status: GitStatus): string | null => {
  switch (operation) {
    case "commit":
      return hasConflicts(status) ? "競合を解決してください" : null
    case "push": {
      if (status.push === null) return null
      const { ahead, behind } = status.push
      return behind > 0 ? `リモートが ${behind} 件先行` : ahead > 0 ? `↑${ahead}` : null
    }
    case "mergeIntoBase":
      return status.commitsAheadOfBase > 0 ? `${status.commitsAheadOfBase} コミット` : null
    case "resolveConflicts":
      return hasConflicts(status) ? `${conflictedFiles(status)} 件` : null
    case "commitAndPush":
    case "createPullRequest":
      return null
  }
}
