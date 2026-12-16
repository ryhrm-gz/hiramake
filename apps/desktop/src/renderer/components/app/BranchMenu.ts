import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, Menu } from "effect/ui/kit"
import codeSvg from "iconoir/icons/regular/code.svg" with { type: "text" }
import copySvg from "iconoir/icons/regular/copy.svg" with { type: "text" }
import gitBranchSvg from "iconoir/icons/regular/git-branch.svg" with { type: "text" }
import openWindowSvg from "iconoir/icons/regular/open-new-window.svg" with { type: "text" }
import changesSvg from "iconoir/icons/regular/page-plus-in.svg" with { type: "text" }
import { WorktreeGitStatus } from "../../services/GitQueries"
import { basenameOf } from "../../state/WorkspaceState"
import { LineStats } from "../git/ChangeMark"
import { entriesOf, totalStats, uncommittedGroups } from "../git/lib/diffEntries"
import { headLabel } from "../git/lib/headLabel"
import { defineIcon } from "../icon/Icon"

const BranchIcon = defineIcon(gitBranchSvg, { size: 14 })
const ChangesIcon = defineIcon(changesSvg)
const EditorIcon = defineIcon(codeSvg)
const TerminalIcon = defineIcon(openWindowSvg)
const CopyIcon = defineIcon(copySvg)

const itemClass =
  "flex items-center gap-2.5 h-8 px-2 rounded-lg text-sm text-tx cursor-pointer outline-none data-highlighted:bg-ui"
const itemIconClass = "shrink-0 text-tx-2"

const BranchMenuMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  PickedItem: { value: Schema.String },
})

export const BranchMenuEvents = UiSchema.TaggedEnum({
  ClickedChanges: {},
  ClickedOpenInEditor: {},
  ClickedOpenInTerminal: {},
  ClickedCopyPath: {},
})

const items = [
  { value: "changes", label: "変更" },
  { value: "editor", label: "エディターで開く" },
  { value: "terminal", label: "ターミナルで開く" },
  { value: "copy-path", label: "パスをコピー" },
]

/**
 * The shown worktree's branch and how many lines are uncommitted in it, which opens a menu of what to do with
 * the worktree.
 *
 * ```
 * span (Menu)
 * ├─ button  branch, LineStats
 * └─ div popup (while open)
 *    ├─ p branch
 *    ├─ div 変更  number of files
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
    const { path, branch } = h.props
    const status = AsyncResult.isSuccess(h.queries.status) ? h.queries.status.value : null
    const label = status === null ? (branch ?? basenameOf(path)) : headLabel(status)
    return Menu(h, {
      key: "menu",
      props: { open, items, side: "bottom", align: "end", sideOffset: 6 },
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
              "min-w-0 max-w-60 h-7 flex items-center gap-1.5 px-2.5 rounded-lg font-mono text-xs text-tx cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-bl",
              open ? "bg-ui" : "hover:bg-ui",
            )
            .children(
              BranchIcon(h).class("shrink-0 text-tx-2"),
              h.span.class("min-w-0 truncate").children(label),
              status !== null && LineStats(h, totalStats(entriesOf(uncommittedGroups(status.files)))),
            ),
          menu.positioner(h.div.class("z-50")).children(
            menu.popup(h.div.attr("aria-label", `${label} の操作`).class("w-65 p-1 flex flex-col gap-px bg-bg-2 border border-ui-2 rounded-xl shadow-menu"))
              // Items are drawn only while the menu is open, so closed it adds no text to the page.
              .children(open && [
                h.p.key("branch").class("my-1.5 mx-2 text-xs text-tx-2 wrap-anywhere").children(label),
                menu.item({ element: h.div.class(itemClass), value: "changes" }).children(
                  ChangesIcon(h).class(itemIconClass),
                  h.span.class("flex-1").children("変更"),
                  status !== null && h.span.class("text-xs tabular-nums text-tx-2").children(`ファイル ${status.totalFiles} 個`),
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
