import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { UiSchema } from "effect/ui"
import type { Html as HtmlNS } from "effect/ui/html"
import { Html } from "effect/ui/html"
import { Button, Menu } from "effect/ui/kit"
import codeSvg from "@tabler/icons/outline/code.svg" with { type: "text" }
import copySvg from "@tabler/icons/outline/copy.svg" with { type: "text" }
import gitCommitSvg from "@tabler/icons/outline/git-commit.svg" with { type: "text" }
import gitBranchSvg from "@tabler/icons/outline/git-branch.svg" with { type: "text" }
import externalLinkSvg from "@tabler/icons/outline/external-link.svg" with { type: "text" }
import changesSvg from "@tabler/icons/outline/file-diff.svg" with { type: "text" }
import { WorktreeGitStatus } from "../../services/GitQueries"
import { basenameOf } from "../../state/WorkspaceState"
import { ChangedFilesBadge, LineStats } from "../git/ChangeMark"
import { type CommitScope, commitScope, hasConflicts } from "../git/lib/commit"
import { entriesOf, totalStats, uncommittedGroups } from "../git/lib/diffEntries"
import { headLabel } from "../git/lib/headLabel"
import { defineIcon } from "../icon/Icon"

const BranchIcon = defineIcon(gitBranchSvg, { size: 14 })
const CommitIcon = defineIcon(gitCommitSvg)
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
  ClickedCommit: {},
  ClickedChanges: {},
  ClickedOpenInEditor: {},
  ClickedOpenInTerminal: {},
  ClickedCopyPath: {},
})

const itemsOf = (canCommit: boolean) => [
  { value: "commit", label: "コミット", disabled: !canCommit },
  { value: "changes", label: "変更" },
  { value: "editor", label: "エディターで開く" },
  { value: "terminal", label: "ターミナルで開く" },
  { value: "copy-path", label: "パスをコピー" },
]

/**
 * The shown worktree's branch, how many lines are uncommitted in it and whether they can be committed, which
 * opens a menu of what to do with the worktree.
 *
 * ```
 * span (Menu)
 * ├─ button  branch, LineStats, CommitMark
 * └─ div popup (while open)
 *    ├─ div コミット  CommitNote
 *    ├─ div 変更  ChangedFilesBadge
 *    ├─ separator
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
    /** Its changes are being committed. */
    committing: Schema.Boolean,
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
      switch (value) {
        case "commit":
          return $.emit(BranchMenuEvents.ClickedCommit())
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
    const { path, branch, connected, committing } = h.props
    const status = AsyncResult.isSuccess(h.queries.status) ? h.queries.status.value : null
    const label = status === null ? (branch ?? basenameOf(path)) : headLabel(status)
    const scope = status === null ? null : commitScope(status)
    const canCommit = connected && !committing && scope !== null
    return Menu(h, {
      key: "menu",
      props: { open, items: itemsOf(canCommit), side: "bottom", align: "end", sideOffset: 6 },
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
              CommitMark(h, { committing, canCommit }),
            ),
          menu.positioner(h.div.class("z-50")).children(
            menu.popup(h.div.attr("aria-label", `${label} の操作`).class("w-65 p-1 flex flex-col gap-px bg-bg-2 border border-ui-2 rounded-xl shadow-menu"))
              // Items are drawn only while the menu is open, so closed it adds no text to the page.
              .children(open && [
                menu.item({ element: h.div.class(itemClass), value: "commit" }).children(
                  CommitIcon(h).class(itemIconClass),
                  h.span.class("flex-1").children("コミット"),
                  CommitNote(h, { committing, scope, conflicted: status !== null && hasConflicts(status) }),
                ),
                menu.item({ element: h.div.class(itemClass), value: "changes" }).children(
                  ChangesIcon(h).class(itemIconClass),
                  h.span.class("flex-1").children("変更"),
                  status !== null && ChangedFilesBadge(h, status.totalFiles),
                ),
                menu.separator(h.div.key("separator").class("h-px mx-2 my-1 bg-ui-2")),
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

/** Says in the button that the changes can be committed, and while they are. */
const CommitMark = (h: H, { committing, canCommit }: {
  readonly committing: boolean
  readonly canCommit: boolean
}) => {
  if (committing) {
    return h.span.class("shrink-0 inline-flex items-center gap-1.5 font-sans text-2xs text-tx-2").children(
      h.span.class("rounded-full bg-bl size-1.75 motion-safe:animate-pulse"),
      "コミット中…",
    )
  }
  return canCommit &&
    h.span.class("shrink-0 inline-flex items-center gap-0.5 h-4.5 pl-1 pr-1.5 rounded-full bg-gr-bg-2 font-sans text-2xs text-gr-tx").children(
      CommitIcon(h, { size: 12 }),
      "コミット可能",
    )
}

/** Why nothing can be committed, or that only a part will be. */
const CommitNote = (h: H, { committing, scope, conflicted }: {
  readonly committing: boolean
  readonly scope: CommitScope | null
  readonly conflicted: boolean
}) => {
  const note = committing
    ? "コミット中…"
    : conflicted
    ? "競合を解決してください"
    : scope?.staged === true
    ? `ステージ済み ${scope.files} 件`
    : null
  return note !== null && h.span.class("shrink-0 text-xs text-tx-2").children(note)
}
