import Foundation

// The parts of the window's frame, as the page tells them (`packages/protocol/src/window.ts`). `test/window.test.ts` and
// `WindowFrameTests.swift` check that both sides have the same.

public struct SidebarState: Decodable, Equatable, Sendable {
  public struct Project: Decodable, Equatable, Identifiable, Sendable {
    public let cwd: String
    public internal(set) var name: String
    /// Tells it from another of the same name.
    public let disambiguator: String?
    /// See `ProjectIcon`.
    public internal(set) var icon: String?
    public internal(set) var collapsed: Bool
    /// A worktree is being created in it.
    public let creating: Bool
    public let approvalCount: Int
    public let unreadCount: Int
    public internal(set) var worktrees: [Worktree]

    /// Not `cwd` alone, which is the path of its first worktree too.
    public var id: String { "project:\(cwd)" }
  }

  /// The project's folder itself (`isRoot`), which is its main worktree, or another worktree of it.
  public struct Worktree: Decodable, Equatable, Identifiable, Sendable {
    public enum SetupStatus: String, Decodable, CaseIterable, Sendable { case running, completed, failed }

    public let path: String
    public let label: String
    /// Neither it nor its branch has a name of its own yet, so `label` only stands in for one.
    public let unnamed: Bool
    /// A model is making a name to take the place of `label`.
    public let naming: Bool
    public let isRoot: Bool
    public let runningCount: Int
    public let approvalCount: Int
    /// The threads whose last turn ended without the user having seen it.
    public let unreadCount: Int
    /// Whether the project has a setup to run in it.
    public let hasSetup: Bool
    public let setupStatus: SetupStatus?
    public let deleting: Bool

    public var id: String { path }
  }

  public let connected: Bool
  public internal(set) var projects: [Project]
  public internal(set) var activePath: String?
  /// Why the last thing asked of the app could not be done, until the user has read it.
  public let error: String?
  public let addingProject: Bool
  public let removingProject: Bool
  public let confirmingRemoval: Bool

  /// The threads with a turn running, in all the projects.
  public var runningCount: Int { projects.flatMap(\.worktrees).map(\.runningCount).reduce(0, +) }
}

/// What git says of a worktree in the sidebar.
public struct WorktreeGitState: Decodable, Equatable, Sendable {
  /// The one on GitHub from its branch.
  public struct PullRequest: Decodable, Equatable, Sendable {
    public enum State: String, Decodable, Sendable { case open, draft, merged }

    public let number: Int
    public let state: State
    /// Only while it can still be merged.
    public let checksFailed: Bool

    /// Said of its icon.
    public var label: String {
      let name = "プルリクエスト #\(number)"
      return switch state {
      case .open: name
      case .draft: "\(name)（ドラフト）"
      case .merged: "\(name)（マージ済み）"
      }
    }
  }

  public let changedFiles: Int
  public let ahead: Int
  public let behind: Int
  public let pullRequest: PullRequest?
}

/// What the side panel shows of a worktree.
public enum SidePanelTab: RawRepresentable, Decodable, Hashable, Sendable {
  case changes, pullRequest, files, history
  /// The output of the project's run commands.
  case run
  case resources
  /// The tab of one terminal, by its number. There can be many.
  case terminal(Int)

  public init?(rawValue: String) {
    switch rawValue {
    case "changes": self = .changes
    case "pullRequest": self = .pullRequest
    case "files": self = .files
    case "history": self = .history
    case "run": self = .run
    case "resources": self = .resources
    default:
      guard rawValue.hasPrefix(Self.terminalPrefix), let number = Int(rawValue.dropFirst(Self.terminalPrefix.count))
      else { return nil }
      self = .terminal(number)
    }
  }

  public var rawValue: String {
    switch self {
    case .changes: "changes"
    case .pullRequest: "pullRequest"
    case .files: "files"
    case .history: "history"
    case .run: "run"
    case .resources: "resources"
    case .terminal(let number): "\(Self.terminalPrefix)\(number)"
    }
  }

  private static let terminalPrefix = "terminal-"
}

/// The tabs open in the side panel. Without any it shows its launcher, which is `nil` among them.
public struct SidePanelTabs: Decodable, Equatable, Sendable {
  public let items: [SidePanelTab]
  public internal(set) var active: SidePanelTab?

  /// The launcher stands in for a tab while none is open.
  public var shown: [SidePanelTab?] { items.isEmpty ? [nil] : items }

  /// What the tab is called. The terminals are told apart by the order they were opened in, from the second on:
  /// a tab keeps its title when it is dragged.
  public func title(of tab: SidePanelTab?) -> String {
    switch tab {
    case nil: return "新しいタブ"
    case .changes: return "変更"
    case .pullRequest: return "プルリクエスト"
    case .files: return "ファイル"
    case .history: return "履歴"
    case .run: return "実行"
    case .resources: return "リソース"
    case .terminal(let number):
      let earlier = items.count { if case .terminal(let other) = $0 { other < number } else { false } }
      return earlier == 0 ? "ターミナル" : "ターミナル \(earlier + 1)"
    }
  }
}

/// The tabs of the shown worktree.
public struct TabBarState: Decodable, Equatable, Sendable {
  public struct Tab: Decodable, Equatable, Identifiable, Sendable {
    public let key: String
    public let title: String
    /// A model is making a title to take the place of this one.
    public let naming: Bool
    public let provider: ProviderKind?
    public let running: Bool
    public let approvals: Int
    /// Its last turn ended without the user having seen it.
    public let unread: Bool

    public var id: String { key }
  }

  /// The side panel's tabs while it is full, which are in one bar with the threads'.
  public struct Panel: Decodable, Equatable, Sendable {
    public internal(set) var tabs: SidePanelTabs
    /// One of them is the one shown, and not a thread's.
    public internal(set) var front: Bool
    /// The bar from its start: the threads' tabs by their keys and the panel's by their ids, without the launcher.
    public internal(set) var order: [String]
  }

  /// A tab of the bar.
  public enum Item: Equatable, Sendable {
    case thread(Tab)
    /// One of the full side panel; `nil` is the launcher.
    case panel(SidePanelTab?)
  }

  public let path: String
  public internal(set) var activeKey: String?
  public internal(set) var tabs: [Tab]
  public internal(set) var panel: Panel?

  /// All tabs of the bar in their order. The launcher comes last.
  public var items: [Item] {
    guard let panel else { return tabs.map(Item.thread) }
    let ordered = panel.order.compactMap { key -> Item? in
      if let thread = tabs.first(where: { $0.key == key }) { return .thread(thread) }
      return panel.tabs.items.first { $0.rawValue == key }.map(Item.panel)
    }
    return ordered + (panel.tabs.items.isEmpty ? [.panel(nil)] : [])
  }

  /// False if there is no such tab or place.
  mutating func move(_ key: String, to: Int) -> Bool {
    func move<Element>(_ list: inout [Element], from: Int?) -> Bool {
      guard let from, list.indices.contains(to) else { return false }
      list.insert(list.remove(at: from), at: to)
      return true
    }
    guard var order = panel?.order else { return move(&tabs, from: tabs.firstIndex { $0.key == key }) }
    guard move(&order, from: order.firstIndex(of: key)) else { return false }
    panel?.order = order
    return true
  }

  /// Whether a thread is shown, and not a composer that starts one or a tab of the full side panel. One that runs stays,
  /// as it would go on unseen.
  public var canReplaceThread: Bool {
    panel?.front != true && tabs.contains { $0.key == activeKey && $0.provider != nil && !$0.running }
  }

  /// What closes the shown tab. The only one there is can't be closed.
  var closesShown: WindowAction? {
    guard items.count > 1 else { return nil }
    if let panel, panel.front { return .closeFullPanelTab(panel.tabs.active) }
    return activeKey.map { .closeTab(key: $0) }
  }

  /// What selects the tab that is as many after the shown one. The first comes after the last.
  func selects(_ offset: Int) -> WindowAction? {
    let all = items.map { item -> WindowAction in
      switch item {
      case .thread(let tab): .selectTab(key: tab.key)
      case .panel(let tab): .selectFullPanelTab(tab)
      }
    }
    let shown = panel.flatMap { $0.front ? .selectFullPanelTab($0.tabs.active) : nil } ?? activeKey.map(WindowAction.selectTab)
    guard all.count > 1, let index = all.firstIndex(where: { $0 == shown }) else { return nil }
    return all[(index + offset + all.count) % all.count]
  }
}

/// What git can do in the shown worktree. There is none while it can do nothing.
public struct GitButtonState: Decodable, Equatable, Sendable {
  public struct Item: Decodable, Equatable, Identifiable, Sendable {
    public let value: String
    public let label: String
    /// How much it takes, as `↑1`.
    public let note: String?

    public var id: String { value }
  }

  /// What a press does, or what is being done while `running`.
  public let main: Item
  public let running: Bool
  /// What else can be picked now.
  public let others: [Item]
}

/// The side panel beside the chat, which the page slides in and out: `open` tells where it is going.
public struct SidePanelState: Decodable, Equatable, Sendable {
  public let open: Bool
  /// The width asked for. The window may have no room for it.
  public let width: Double
  public internal(set) var tabs: SidePanelTabs

  /// As `sidePanelWidthCss` in the page has it, which keeps room for the sidebar at its widest and the narrowest chat.
  public func width(inWindowOf windowWidth: Double) -> Double {
    max(Self.minWidth, min(width, windowWidth - Self.maxSidebarWidth - Self.minWidth))
  }

  public static let maxSidebarWidth = 320.0
  public static let minWidth = 340.0
}

public struct PanelButtonsState: Decodable, Equatable, Sendable {
  public let open: Bool
  public let full: Bool
  public let terminalRunning: Bool
  /// The project's run commands, and any other that still runs in the worktree.
  public let runs: [Run]

  public struct Run: Decodable, Equatable, Sendable {
    public let runId: String
    public let name: String
    public let running: Bool
  }
}

/// Where something of the page is, in points from the page's own top left.
public struct PagePlace: Decodable, Equatable, Sendable {
  public let x: Double
  public let y: Double
  public let width: Double
  public let height: Double

  public var frame: CGRect { CGRect(x: x, y: y, width: width, height: height) }
}

/// The prompt of a git action in the timeline, shown at the button that opened it.
public struct GitPromptState: Decodable, Equatable, Sendable {
  public let text: String
  public let button: PagePlace
}

/// The form for a comment on a passage of the page, shown at the passage's end.
public struct CommentFormState: Decodable, Equatable, Sendable {
  public let passage: String
  public let end: PagePlace
  /// Nothing is in the composer yet. Else the comment can only be added to what is there.
  public let canSend: Bool
}

/// The open menu of a button in the page, shown at the button.
public struct MenuState: Decodable, Equatable, Sendable {
  public struct Item: Decodable, Equatable, Sendable {
    public enum Icon: String, Decodable, Sendable { case plus }

    public let value: String
    public let label: String
    /// Shown in place of the label, with where it runs and whether it is at work.
    public let thread: FoundThread?
    public let icon: Icon?
    /// It has the check mark.
    public let picked: Bool
    /// One that is not is only there to be read.
    public let enabled: Bool
  }

  public enum Side: String, Decodable, Sendable { case top, bottom }

  /// With a line between them.
  public let groups: [[Item]]
  /// Nil for one as wide as its longest item asks for.
  public let width: Double?
  /// The side of the button it opens on, if there is room.
  public let side: Side
  public let button: PagePlace
}

/// The two sides of the window that have tabs: the chat, and the side panel beside it.
public enum WindowPane: String, Sendable { case main, panel }

/// What the user does with a part, for the page to carry out.
public enum WindowAction: Equatable, Sendable {
  /// Makes a new folder for it.
  case createProject
  case addExistingProject
  case dismissError
  case toggleProject(cwd: String, open: Bool)
  case createWorktree(projectCwd: String)
  /// A blank name is the folder's.
  case renameProject(cwd: String, name: String)
  case removeProject(cwd: String)
  /// Nil is the folder.
  case pickProjectIcon(cwd: String, icon: String?)
  case selectWorktree(path: String)
  case removeWorktree(path: String)
  case openInEditor(path: String)
  case openInTerminal(path: String)
  case copyPath(String)
  case runSetup(path: String)

  case selectTab(key: String)
  /// `key` is also the id of a tab of the full side panel. `to` is the tab's index in the bar once it has moved.
  case moveTab(key: String, to: Int)
  case closeTab(key: String)
  case newTab
  /// A composer takes the place of the thread that is shown.
  case replaceThread
  /// One in the full side panel.
  case newFullPanelTerminal
  /// A tab of the full side panel, which are with the threads'.
  case selectFullPanelTab(SidePanelTab?)
  case closeFullPanelTab(SidePanelTab?)

  case pickGitOperation(String)

  case newPanelTerminal
  case selectPanelTab(SidePanelTab?)
  case closePanelTab(SidePanelTab?)

  case togglePanel
  case toggleFullPanel
  /// Shows a terminal in the side panel, or hides the one that is shown.
  case toggleTerminal
  /// Starts one of the project's run commands, or stops it.
  case toggleRun(id: String)

  /// In the composer of the tab with this id.
  case composer(id: String, ComposerAction)

  /// The one with this id.
  case closeGitPrompt(id: String)

  case closeCommentForm(id: String)
  /// `send`: at once, with what is in the composer.
  case submitComment(id: String, String, send: Bool)

  /// Without a pick, which closes it too.
  case closeMenu(id: String)
  case pickMenuItem(id: String, String)

  /// Where the user goes on by it. Nil if that says nothing of it.
  var pane: WindowPane? {
    switch self {
    case .selectWorktree, .selectTab, .moveTab, .closeTab, .newTab, .replaceThread, .composer(_, .edit): .main
    case .newPanelTerminal, .selectPanelTab, .closePanelTab: .panel
    default: nil
    }
  }

  /// Which one it is of, of a part there are many of.
  public var id: String {
    switch self {
    case .composer(let id, _), .closeGitPrompt(let id), .closeCommentForm(let id), .submitComment(let id, _, _),
      .closeMenu(let id), .pickMenuItem(let id, _):
      id
    default: ""
    }
  }

  /// The part it is of, and the action as the page takes it.
  public var message: (part: WindowFrame.Part, action: [String: Any]) {
    func action(_ tag: String, _ fields: [String: Any] = [:]) -> [String: Any] {
      fields.merging(["_tag": tag]) { $1 }
    }
    func tab(_ tab: SidePanelTab?) -> [String: Any] { ["tab": tab?.rawValue ?? NSNull()] }
    return switch self {
    case .createProject: (.sidebar, action("ClickedCreateProject"))
    case .addExistingProject: (.sidebar, action("ClickedAddExistingProject"))
    case .dismissError: (.sidebar, action("DismissedError"))
    case .toggleProject(let cwd, let open): (.sidebar, action("ToggledProject", ["cwd": cwd, "open": open]))
    case .createWorktree(let cwd): (.sidebar, action("ClickedCreateWorktree", ["projectCwd": cwd]))
    case .renameProject(let cwd, let name): (.sidebar, action("RenamedProject", ["cwd": cwd, "name": name]))
    case .removeProject(let cwd): (.sidebar, action("ClickedRemoveProject", ["cwd": cwd]))
    case .pickProjectIcon(let cwd, let icon):
      (.sidebar, action("PickedProjectIcon", ["cwd": cwd, "icon": icon ?? NSNull()]))
    case .selectWorktree(let path): (.sidebar, action("SelectedWorktree", ["path": path]))
    case .removeWorktree(let path): (.sidebar, action("ClickedRemoveWorktree", ["path": path]))
    case .openInEditor(let path): (.sidebar, action("ClickedOpenInEditor", ["path": path]))
    case .openInTerminal(let path): (.sidebar, action("ClickedOpenInTerminal", ["path": path]))
    case .copyPath(let path): (.sidebar, action("ClickedCopyPath", ["path": path]))
    case .runSetup(let path): (.sidebar, action("ClickedRunSetup", ["path": path]))
    case .selectTab(let key): (.tabBar, action("SelectedTab", ["key": key]))
    case .moveTab(let key, let to): (.tabBar, action("MovedTab", ["key": key, "to": to]))
    case .closeTab(let key): (.tabBar, action("ClosedTab", ["key": key]))
    case .newTab: (.tabBar, action("ClickedNewTab"))
    case .replaceThread: (.tabBar, action("ClickedReplaceThread"))
    case .newFullPanelTerminal: (.tabBar, action("ClickedNewTerminal"))
    case .selectFullPanelTab(let item): (.tabBar, action("SelectedPanelTab", tab(item)))
    case .closeFullPanelTab(let item): (.tabBar, action("ClosedPanelTab", tab(item)))
    case .pickGitOperation(let value): (.gitButton, action("PickedItem", ["value": value]))
    case .newPanelTerminal: (.sidePanel, action("ClickedNewTerminal"))
    case .selectPanelTab(let item): (.sidePanel, action("SelectedTab", tab(item)))
    case .closePanelTab(let item): (.sidePanel, action("ClosedTab", tab(item)))
    case .togglePanel: (.panelButtons, action("Toggled"))
    case .toggleFullPanel: (.panelButtons, action("ToggledFull"))
    case .toggleTerminal: (.panelButtons, action("ToggledTerminal"))
    case .toggleRun(let id): (.panelButtons, action("ToggledRun", ["runId": id]))
    case .composer(_, let action): (.composer, action.message)
    case .closeGitPrompt: (.gitPrompt, action("Closed"))
    case .closeCommentForm: (.commentForm, action("Closed"))
    case .submitComment(_, let comment, let send):
      (.commentForm, action("Submitted", ["comment": comment, "send": send]))
    case .closeMenu: (.menu, action("Closed"))
    case .pickMenuItem(_, let value): (.menu, action("Picked", ["value": value]))
    }
  }
}
