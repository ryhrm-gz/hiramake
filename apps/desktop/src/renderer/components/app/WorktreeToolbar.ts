import type { Html } from "effect/ui/html"
import { Button, Menu, Toolbar } from "effect/ui/kit"
import { providerLabel, threadStatusLabel } from "../../state/WorkspaceState"
import { WorktreeGitBadgeNoDeps } from "../git/WorktreeGitBadge"
import { ProviderLogo } from "../icon/ProviderLogo"
import { withTip } from "../kit/Tip"
import { approvalsLabel } from "./lib/labels"
import { type HistoryThreadItem, WorktreeViewMessage, type WorktreeViewProps } from "./lib/WorktreeViewModel"
import { PlusIcon } from "../icon/glyphs"
import { defineIcon } from "../icon/Icon"
import { iconButtonClass, quietButtonClass } from "../kit/lib/styles"
import historySvg from "iconoir/icons/regular/clock-rotate-right.svg" with { type: "text" }
import codeSvg from "iconoir/icons/regular/code.svg" with { type: "text" }
import copySvg from "iconoir/icons/regular/copy.svg" with { type: "text" }
import gitCompareSvg from "iconoir/icons/regular/git-compare.svg" with { type: "text" }
import openWindowSvg from "iconoir/icons/regular/open-new-window.svg" with { type: "text" }
import terminalSvg from "iconoir/icons/regular/terminal.svg" with { type: "text" }

const HistoryIcon = defineIcon(historySvg)
const ChangesIcon = defineIcon(gitCompareSvg)
const TerminalIcon = defineIcon(terminalSvg)
const EditorIcon = defineIcon(codeSvg)
const ExternalTerminalIcon = defineIcon(openWindowSvg)
const CopyIcon = defineIcon(copySvg)

type H = Html.H<WorktreeViewMessage>

const toolbarItems = ["new-tab", "history", "changes", "terminal", "editor", "external-terminal", "copy-path"]
  .map((value) => ({ value }))

/**
 * ```
 * div tab-bar-actions (Toolbar)
 * ├─ button  new tab
 * ├─ span menu-anchor  thread history (Menu)
 * │  ├─ button
 * │  └─ div history-menu
 * │     ├─ p history-heading
 * │     └─ div history-item  HistoryItemLabel (one per thread)
 * ├─ button  changes, WorktreeGitBadge
 * ├─ button  terminal drawer
 * ├─ div tab-action-divider
 * ├─ button  open in the editor
 * ├─ button  open in an external terminal
 * └─ button  copy the path
 * ```
 */
export const WorktreeToolbar = (h: H, props: WorktreeViewProps) => {
  const historyItems = props.historyItems.map((item) => ({ value: item.threadId, label: item.title }))
  return Toolbar(h, {
    key: `actions:${props.entryPath}`,
    props: { items: toolbarItems },
    view: (toolbar) =>
      toolbar.root(h.div.attr("aria-label", "Worktree の操作").class("shrink-0 flex items-center gap-0.5 pl-1.5")).children(
        withTip(h, {
          key: "new-tab",
          label: "新しいタブ",
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "new-tab" }),
            onPress: WorktreeViewMessage.ClickedNewTab(),
          })
            .attr("aria-label", "新しいタブ")
            .class(iconButtonClass())
            .children(PlusIcon(h)),
        }),
        Menu(h, {
          key: `history:${props.entryPath}`,
          props: { open: props.historyOpen, items: historyItems, side: "bottom", align: "end", sideOffset: 6 },
          onEmit: {
            RequestedOpen: () => WorktreeViewMessage.RequestedHistoryMenu({ open: true }),
            RequestedClose: () => WorktreeViewMessage.RequestedHistoryMenu({ open: false }),
            Picked: ({ value }) => WorktreeViewMessage.OpenedHistoryThread({ threadId: value }),
            Highlighted: () => undefined,
            RequestedQuery: () => undefined,
            Settled: () => undefined,
          },
          view: (menu) =>
            h.span.class("contents").children(
              withTip(h, {
                key: "history",
                label: "スレッド履歴",
                trigger: Button(h, {
                  element: toolbar.button({ element: menu.trigger({ element: h.button }), value: "history" }),
                })
                  .attr("aria-label", "スレッド履歴")
                  .class(iconButtonClass({ active: props.historyOpen }))
                  .children(HistoryIcon(h)),
              }),
              menu.positioner(h.div.class("z-50")).children(
                menu.popup(h.div.attr("aria-label", `${props.entryLabel} のスレッド`).class("w-95 max-h-[min(420px,var(--available-height))] overflow-y-auto p-1 flex flex-col gap-px bg-bg-2 border border-ui-2 rounded-xl shadow-menu"))
                  .children(
                    h.p.class("my-1.5 mx-2 text-xs text-tx-2").children(`スレッド · ${props.entryLabel}`),
                    // Items are drawn only while the menu is open, so closed it adds no text to the page.
                    !props.historyOpen
                      ? null
                      : props.historyItems.length === 0
                      ? h.p.class("text-xs text-tx-2 m-2").children("この Worktree にはまだスレッドがありません")
                      : props.historyItems.map((item) =>
                        menu.item({ element: h.div.class("w-full text-left flex items-center gap-2 py-1.5 px-2 text-tx rounded-lg text-sm cursor-pointer outline-none data-highlighted:bg-ui"), value: item.threadId }).children(
                          HistoryItemLabel(h, item),
                        )
                      ),
                  ),
              ),
            ),
        }),
        withTip(h, {
          key: "changes",
          label: "Git ステータスと Diff",
          describesTrigger: true,
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "changes" }),
            onPress: WorktreeViewMessage.ClickedOpenDiff(),
          })
            .attr("aria-label", "Git の変更")
            .class(quietButtonClass(props.diffActive))
            .children(
              ChangesIcon(h),
              WorktreeGitBadgeNoDeps(h, {
                key: `tab-git:${props.entryPath}`,
                props: { path: props.entryPath, connected: props.connected, variant: "tabAction" },
              }),
            ),
        }),
        withTip(h, {
          key: "terminal",
          label: "ターミナルの表示切替 (Ctrl+` / Cmd+J)",
          describesTrigger: true,
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "terminal" }),
            onPress: WorktreeViewMessage.ToggledTerminal(),
          })
            .attr("aria-label", "ターミナルを切り替え")
            .attr("aria-expanded", props.terminalOpen ? "true" : "false")
            .class(iconButtonClass({ active: props.terminalOpen }))
            .children(TerminalIcon(h)),
        }),
        toolbar.separator(h.div.class("w-px h-4 bg-ui mx-1")),
        withTip(h, {
          key: "editor",
          label: `${props.entryPath} をエディタで開く`,
          describesTrigger: true,
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "editor" }),
            onPress: WorktreeViewMessage.ClickedOpenInEditor({ path: props.entryPath }),
          })
            .attr("aria-label", "エディタで開く")
            .class(iconButtonClass())
            .children(EditorIcon(h)),
        }),
        withTip(h, {
          key: "external-terminal",
          label: `${props.entryPath} を外部ターミナルで開く`,
          describesTrigger: true,
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "external-terminal" }),
            onPress: WorktreeViewMessage.ClickedOpenInTerminal({ path: props.entryPath }),
          })
            .attr("aria-label", "外部ターミナルで開く")
            .class(iconButtonClass())
            .children(ExternalTerminalIcon(h)),
        }),
        withTip(h, {
          key: "copy-path",
          label: `パスをコピー: ${props.entryPath}`,
          describesTrigger: true,
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "copy-path" }),
            onPress: WorktreeViewMessage.ClickedCopyWorktreePath({ path: props.entryPath }),
          })
            .attr("aria-label", "Worktree のパスをコピー")
            .class(iconButtonClass())
            .children(CopyIcon(h)),
        }),
      ),
  })
}

/** Provider logo, title, the deleted worktree it was kept from, then its approvals or status. */
const HistoryItemLabel = (h: H, item: HistoryThreadItem) => [
  ProviderLogo(h, item.provider, { size: "14px", label: providerLabel(item.provider) }),
  h.span.class("flex-1 min-w-24 truncate").children(item.title),
  item.removedBranch !== null &&
    h.span
      .attr("title", "削除された Worktree の履歴（読み取り専用）")
      .class("min-w-0 truncate text-2xs text-tx-2")
      .children(`削除済み Worktree ${item.removedBranch}`),
  item.approvalCount > 0
    ? h.span.class("shrink-0 text-2xs text-ye-tx").children(approvalsLabel(item.approvalCount))
    : h.span
      .class("shrink-0 text-2xs", item.status === "running" ? "text-bl-tx" : "text-tx-2")
      .children(threadStatusLabel(item.status)),
]
