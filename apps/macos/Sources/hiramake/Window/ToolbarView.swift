import HiramakeCore
import SwiftUI

/// What is in the toolbar between the sidebar and the buttons at its end: the shown worktree's tabs and what git can
/// do in it, and above the side panel the tabs of that one. The line at the panel's edge is the page's, which goes on
/// under the toolbar.
struct ToolbarView: View {
  let frame: WindowFrame
  let preferences: Preferences
  let room: ToolbarRoom
  let runMenu: ListMenu
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    GeometryReader { bar in
      let isOpen = frame.sidePanel?.open ?? false
      let panel = panelPlace(inBarOf: bar.size.width)
      // Where the panel begins, as far as it is out, with a gap before it.
      let mainWidth = isOpen ? panel.minX - 8 : bar.size.width
      ZStack(alignment: .leading) {
        HStack(spacing: 8) {
          if let tabBar = frame.tabBar {
            WorktreeTabs(frame: frame, shortcuts: preferences.shortcuts, state: tabBar)
          } else {
            // Without a project there are no tabs. The window can be dragged by their place, which the toolbar's view
            // keeps from the system.
            Color.clear.contentShape(.rect).gesture(WindowDragGesture())
          }
          if let git = frame.gitButton {
            GitButtonView(state: git, isShort: mainWidth < 420) { frame.perform(.pickGitOperation($0)) }
              .transition(reduceMotion ? .opacity : .gitButton)
          }
        }
        // The tabs make way as it comes, and it grows and shrinks with its label.
        .animation(reduceMotion ? .easeOut(duration: 0.2) : .bouncy(duration: 0.45, extraBounce: 0.1), value: frame.gitButton)
        .frame(width: max(mainWidth, 0))
        if let state = frame.sidePanel {
          SidePanelTabStrip(frame: frame, state: state)
            .frame(width: max(panel.width - 8, 0))
            .offset(x: isOpen ? panel.minX + 8 : bar.size.width + 8)
            .opacity(isOpen ? 1 : 0)
            .allowsHitTesting(isOpen)
            .accessibilityHidden(!isOpen)
        }
      }
      // As the page slides the panel below (`SidePanel.ts`).
      .animation(reduceMotion ? nil : .timingCurve(0.22, 1, 0.36, 1, duration: isOpen ? 0.4 : 0.35), value: isOpen)
    }
    .frame(height: 36)
    // The panel's tabs slide out under the buttons, not over them. The glass grows under a press.
    .clipShape(.rect.inset(by: -8))
    .overlay(alignment: .trailing) { RunMenuPlace(frame: frame, menu: runMenu) }
  }

  /// The side panel's part of the bar, which ends before the buttons.
  private func panelPlace(inBarOf barWidth: CGFloat) -> (minX: CGFloat, width: CGFloat) {
    let width = (frame.sidePanel?.width(inWindowOf: room.windowWidth) ?? 0) - room.trailing
    return (barWidth - width, width)
  }
}

/// Where the menu of the run commands opens: at their button, which is the system's and comes right after this view.
private struct RunMenuPlace: View {
  let frame: WindowFrame
  let menu: ListMenu
  private static let size = 36.0
  private static let gap = 4.0

  var body: some View {
    Color.clear
      .frame(width: Self.size, height: Self.size)
      .opens(menu, frame.runActions)
      .offset(x: Self.size + Self.gap)
      .allowsHitTesting(false)
      .accessibilityHidden(true)
  }
}

extension WindowFrame {
  /// To start each of the run commands, or to stop it if it runs.
  var runActions: [[MenuAction]] {
    let runs = panelButtons?.runs ?? []
    return [
      runs.map { run in
        MenuAction(run.name, note: run.running ? "実行中" : nil) {
          self.perform(.toggleRun(id: run.runId))
        }
      }
    ]
  }
}

/// The shown worktree's tabs. The only one there is has no tab bar, just its title, and can't be closed.
private struct WorktreeTabs: View {
  let frame: WindowFrame
  let shortcuts: Shortcuts
  let state: TabBarState

  var body: some View {
    let items = tabItems
    Group {
      if items.count == 1 {
        OnlyTab(item: items[0]) {
          if state.canReplaceThread { replaceThread }
          newTab
        }
      } else {
        TabStrip(
          items: items,
          selection: state.panel?.front == true ? TabItem.id(of: state.panel?.tabs.active) : state.activeKey,
          onSelect: { id in
            frame.perform(state.panel?.tabs.tab(id).map(WindowAction.selectFullPanelTab) ?? .selectTab(key: id))
          },
          onClose: { id in
            frame.perform(state.panel?.tabs.tab(id).map(WindowAction.closeFullPanelTab) ?? .closeTab(key: id))
          },
          onMove: { id, to in
            let panelTab = state.panel?.tabs.tab(id).flatMap { $0 }
            frame.perform(.moveTab(key: panelTab?.rawValue ?? id, to: to))
          }
        ) {
          newTab
        }
      }
    }
    // Another worktree has other tabs, which are not these moved.
    .id(state.path)
  }

  /// Only for a single tab, which has no button to close it.
  private var replaceThread: some View {
    Button {
      frame.perform(.replaceThread)
    } label: {
      TabBarButtonLabel(title: "新しいスレッドに切り替える", icon: .pencil)
    }
    .modifier(TabBarButtonStyle())
    .help(shortcuts.tip("このスレッドを閉じて、新しいスレッドを始める", .replaceThread))
  }

  @ViewBuilder private var newTab: some View {
    if state.panel == nil {
      Button {
        frame.perform(.newTab)
      } label: {
        TabBarButtonLabel(title: "新しいタブ", icon: .plus)
      }
      .modifier(TabBarButtonStyle())
      .help(shortcuts.tip("新しいタブ", .newTab))
    } else {
      PanelTabMenu(
        onNewThread: { frame.perform(.newTab) },
        onPick: { frame.perform(.selectFullPanelTab($0)) },
        onNewTerminal: { frame.perform(.newFullPanelTerminal) })
    }
  }

  private var tabItems: [TabItem] {
    state.items.enumerated().map { index, item in
      switch item {
      case .thread(let tab):
        TabItem(
          id: tab.key, title: tab.title, isNaming: tab.naming,
          icon: tab.provider.map(TabItem.Icon.provider) ?? .page(.message), isRunning: tab.running,
          approvals: tab.approvals, isUnread: tab.unread, index: index)
      case .panel(let tab):
        // The launcher stays at the end.
        TabItem(panelTab: tab, title: state.panel?.tabs.title(of: tab) ?? "", index: tab == nil ? nil : index)
      }
    }
  }
}

private struct SidePanelTabStrip: View {
  let frame: WindowFrame
  let state: SidePanelState

  var body: some View {
    TabStrip(
      items: state.tabs.tabItems,
      selection: TabItem.id(of: state.tabs.active),
      onSelect: { id in if let tab = state.tabs.tab(id) { frame.perform(.selectPanelTab(tab)) } },
      onClose: { id in if let tab = state.tabs.tab(id) { frame.perform(.closePanelTab(tab)) } }
    ) {
      PanelTabMenu(
        onPick: { frame.perform(.selectPanelTab($0)) }, onNewTerminal: { frame.perform(.newPanelTerminal) })
    }
  }
}

/// The "+" of a tab bar with the side panel's tabs, which opens a menu of what to open in it.
private struct PanelTabMenu: View {
  /// In the bar that has the threads' tabs too.
  var onNewThread: (() -> Void)?
  let onPick: (SidePanelTab) -> Void
  let onNewTerminal: () -> Void
  @State private var menu = ListMenu()

  var body: some View {
    // The keys and VoiceOver press this one, the pointer what lies over it.
    Button {
      menu.toggle(actions)
    } label: {
      TabBarButtonLabel(title: "新しいタブ", icon: .plus)
    }
    .opens(menu, actions)
    .modifier(TabBarButtonStyle(isOpen: menu.popup.isOpen))
    .help("新しいタブ")
  }

  private var actions: [[MenuAction]] {
    [
      onNewThread.map { [MenuAction("新しいスレッド", icon: .message, action: $0)] } ?? [],
      [
        MenuAction("変更", icon: SidePanelTab.changes.icon) { onPick(.changes) },
        MenuAction("プルリクエスト", icon: SidePanelTab.pullRequest.icon) { onPick(.pullRequest) },
        MenuAction("ファイル", icon: SidePanelTab.files.icon) { onPick(.files) },
        MenuAction("履歴", icon: SidePanelTab.history.icon) { onPick(.history) },
        MenuAction("実行", icon: SidePanelTab.run.icon) { onPick(.run) },
        MenuAction("リソース", icon: SidePanelTab.resources.icon) { onPick(.resources) },
        MenuAction("ターミナル", icon: SidePanelTab.terminalIcon, action: onNewTerminal),
      ],
    ]
  }
}

extension TabItem {
  /// `nil` is the launcher.
  fileprivate static func id(of tab: SidePanelTab?) -> String { "panel:\(tab?.rawValue ?? "launcher")" }

  fileprivate init(panelTab tab: SidePanelTab?, title: String, index: Int? = nil) {
    self.init(id: Self.id(of: tab), title: title, icon: .page(tab?.icon ?? .plus), index: index)
  }
}

extension SidePanelTabs {
  fileprivate var tabItems: [TabItem] {
    shown.map { TabItem(panelTab: $0, title: title(of: $0)) }
  }

  /// The outer one is nil if `id` is another tab's; the inner one for the launcher.
  fileprivate func tab(_ id: String) -> SidePanelTab?? { shown.first { TabItem.id(of: $0) == id } }
}

extension SidePanelTab {
  fileprivate var icon: PageIcon {
    switch self {
    case .changes: .fileDiff
    case .pullRequest: .gitPullRequest
    case .files: .folder
    case .history: .history
    case .run: .play
    case .resources: .pulse
    case .terminal: Self.terminalIcon
    }
  }
  fileprivate static let terminalIcon = PageIcon.terminal
}
