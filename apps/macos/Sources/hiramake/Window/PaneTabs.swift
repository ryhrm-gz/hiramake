import HiramakeCore
import SwiftUI

/// The tabs of one of the shown worktree's panes: its threads, and what it shows of the worktree. They are in the
/// toolbar while the pane begins at the page's top (`ToolbarView`), and else at the pane's own top (`PaneBars`). The
/// only tab there is has no tab bar, just its title, and can't be closed.
struct PaneTabs: View {
  @Environment(Preferences.self) private var preferences
  let frame: WindowFrame
  let shortcuts: Shortcuts
  let pane: WindowFrame.Pane
  let drag: TabDrag

  var body: some View {
    let language = preferences.language
    let state = pane.state
    let items = tabItems
    Group {
      if state.hasOnlyTab, let item = items.first {
        OnlyTab(item: item) {
          if state.canReplaceThread { replaceThread(in: language) }
          newTab(in: language)
        }
      } else {
        TabStrip(
          items: items,
          selection: state.activeKey,
          isDimmed: !state.focused && !state.alone,
          pane: pane.id,
          drag: drag,
          onSelect: { frame.perform(.selectTab(pane: pane.id, key: $0)) },
          onClose: { frame.perform(.closeTab(pane: pane.id, key: $0)) },
          onMove: { frame.perform(.moveTab(pane: pane.id, key: $0, to: $1)) },
          onDrop: { frame.perform(.dropTab(pane: $1.pane, key: $0, side: $1.side)) }
        ) {
          newTab(in: language)
        }
      }
    }
    // Another worktree has other tabs, which are not these moved.
    .id(state.path)
  }

  /// Only for a single tab, which has no button to close it.
  private func replaceThread(in language: AppLanguage) -> some View {
    let s = language.strings
    return Button {
      frame.perform(.replaceThread(pane: pane.id))
    } label: {
      TabBarButtonLabel(title: s.shortcuts.replaceThread, icon: .pencil)
    }
    .modifier(TabBarButtonStyle())
    .help(shortcuts.tip(s.tabs.replaceThreadTip, .replaceThread, in: language))
  }

  private func newTab(in language: AppLanguage) -> some View {
    let title = language.strings.shortcuts.newTab
    return NewTabMenu(
      tip: shortcuts.tip(title, .newTab, in: language),
      language: language,
      onNewThread: { frame.perform(.newThread(pane: pane.id)) },
      onPick: { frame.perform(.pickTool(pane: pane.id, $0)) })
  }

  private var tabItems: [TabItem] {
    pane.state.tabs.enumerated().map { index, tab in
      TabItem(
        id: tab.key, title: tab.title, path: tab.tool?.path, isNaming: tab.naming, icon: icon(of: tab),
        isRunning: tab.running, approvals: tab.approvals, isUnread: tab.unread, isFailed: tab.failed, index: index)
    }
  }

  private func icon(of tab: PaneState.Tab) -> TabItem.Icon {
    if let provider = tab.provider { return .provider(provider) }
    return .page(tab.file?.icon ?? tab.tool?.kind?.icon ?? .message)
  }
}

extension ToolTab {
  /// The file's, in the worktree.
  fileprivate var path: String? { if case .file(let path) = self { path } else { nil } }
}

/// The "+" of a pane's tabs, which opens a menu of what to open among them.
private struct NewTabMenu: View {
  let tip: String
  let language: AppLanguage
  let onNewThread: () -> Void
  let onPick: (ToolKind) -> Void
  @State private var menu = ListMenu()

  var body: some View {
    // The keys and VoiceOver press this one, the pointer what lies over it.
    Button {
      menu.toggle(actions)
    } label: {
      TabBarButtonLabel(title: language.strings.shortcuts.newTab, icon: .plus)
    }
    .opens(menu, actions)
    .modifier(TabBarButtonStyle(isOpen: menu.popup.isOpen))
    .help(tip)
  }

  private var actions: [[MenuAction]] {
    [
      [MenuAction(language.strings.common.newThread, icon: .message, action: onNewThread)],
      ToolKind.allCases.map { kind in MenuAction(kind.title(in: language), icon: kind.icon) { onPick(kind) } },
    ]
  }
}

extension ToolKind {
  fileprivate var icon: PageIcon {
    switch self {
    case .changes: .fileDiff
    case .pullRequest: .gitPullRequest
    case .files: .folder
    case .history: .history
    case .run: .play
    case .terminal: .terminal
    }
  }
}

extension FileKind {
  fileprivate var icon: PageIcon {
    switch self {
    case .code: .code
    case .data: .braces
    case .image: .photo
    case .lock: .lock
    case .settings: .settings
    case .text: .file
    }
  }
}
