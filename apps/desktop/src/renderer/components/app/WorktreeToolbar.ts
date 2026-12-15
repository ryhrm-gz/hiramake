import type { Html } from "effect/ui/html"
import { Button, Menu, Toolbar } from "effect/ui/kit"
import { threadStatusLabel } from "../../state/WorkspaceState"
import { WorktreeGitBadgeNoDeps } from "../git/WorktreeGitBadge"
import { ProviderName } from "../icon/ProviderLogo"
import { withTip } from "../kit/Tip"
import { approvalsLabel } from "./lib/labels"
import { type HistoryThreadItem, WorktreeViewMessage, type WorktreeViewProps } from "./lib/WorktreeViewModel"
import { badgeClass, iconButtonClass, providerBadgeClass, quietButtonClass } from "../kit/lib/styles"

type H = Html.H<WorktreeViewMessage>

const toolbarItems = ["new-tab", "history", "changes", "terminal", "editor", "external-terminal", "copy-path"]
  .map((value) => ({ value }))

/**
 * ```
 * div tab-bar-actions (Toolbar)
 * ├─ button "+"            new tab
 * ├─ span menu-anchor  thread history (Menu)
 * │  ├─ button "◷"
 * │  └─ div history-menu
 * │     ├─ p history-heading
 * │     └─ div history-item  HistoryItemLabel (one per thread)
 * ├─ button "Changes"      WorktreeGitBadge
 * ├─ button "Terminal"     terminal drawer
 * ├─ div tab-action-divider
 * ├─ button "Editor"
 * ├─ button "Terminal ↗"
 * └─ button "Copy path"
 * ```
 */
export const WorktreeToolbar = (h: H, props: WorktreeViewProps) => {
  const historyItems = props.historyItems.map((item) => ({ value: item.threadId, label: item.title }))
  return Toolbar(h, {
    key: `actions:${props.entryPath}`,
    props: { items: toolbarItems },
    view: (toolbar) =>
      toolbar.root(h.div.attr("aria-label", "Worktree の操作").class("shrink-0 flex items-center gap-1 pl-1.5")).children(
        withTip(h, {
          key: "new-tab",
          label: "新しいタブ",
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "new-tab" }),
            onPress: WorktreeViewMessage.ClickedNewTab(),
          })
            .attr("aria-label", "新しいタブ")
            .class(iconButtonClass())
            .children("+"),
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
                  .children("◷"),
              }),
              menu.positioner(h.div.class("z-50")).children(
                menu.popup(h.div.attr("aria-label", `${props.entryLabel} のスレッド`).class("w-95 max-h-[min(420px,var(--available-height))] overflow-y-auto p-1.5 flex flex-col gap-0.5 bg-bg-2 border border-ui rounded-[10px] shadow-menu"))
                  .children(
                    h.p.class("my-1 mx-2 text-2xs font-bold uppercase tracking-wider text-tx-3").children(`スレッド · ${props.entryLabel}`),
                    // Items are drawn only while the menu is open, so closed it adds no text to the page.
                    !props.historyOpen
                      ? null
                      : props.historyItems.length === 0
                      ? h.p.class("text-xs text-tx-2 m-2").children("この Worktree にはまだスレッドがありません")
                      : props.historyItems.map((item) =>
                        menu.item({ element: h.div.class("w-full text-left flex items-center gap-2 py-1.75 px-2 text-tx-2 rounded-md text-sm cursor-pointer outline-none data-highlighted:bg-ui"), value: item.threadId }).children(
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
              "変更",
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
            .class(quietButtonClass(props.terminalOpen))
            .children("ターミナル"),
        }),
        toolbar.separator(h.div.class("w-px h-4 bg-bg-2 mx-0.5")),
        withTip(h, {
          key: "editor",
          label: `${props.entryPath} をエディタで開く`,
          describesTrigger: true,
          trigger: Button(h, {
            element: toolbar.button({ element: h.button, value: "editor" }),
            onPress: WorktreeViewMessage.ClickedOpenInEditor({ path: props.entryPath }),
          })
            .attr("aria-label", "エディタで開く")
            .class(quietButtonClass())
            .children("エディタ"),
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
            .class(quietButtonClass())
            .children("ターミナル ↗"),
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
            .class(quietButtonClass())
            .children("パスをコピー"),
        }),
      ),
  })
}

/** Provider, title, the deleted worktree it was kept from, pending approvals and status. */
const HistoryItemLabel = (h: H, item: HistoryThreadItem) => [
  h.span
    .class(providerBadgeClass)
    .children(ProviderName(h, item.provider)),
  h.span.class("flex-1 min-w-0 truncate").children(item.title),
  item.removedBranch !== null &&
    h.span
      .attr("title", "削除された Worktree の履歴（読み取り専用）")
      .class("shrink-0 text-2xs text-tx-2")
      .children(`削除済み Worktree ${item.removedBranch}`),
  item.approvalCount > 0 &&
    h.span
      .class(badgeClass("approval"))
      .children(approvalsLabel(item.approvalCount)),
  h.span
    .class(badgeClass(item.status))
    .children(threadStatusLabel(item.status)),
]
