import Foundation

// The parts of the window's frame, as the page tells them (`packages/protocol/src/window.ts`). `test/window.test.ts` and
// `WindowFrameTests.swift` check that both sides have the same.

public struct SidebarState: Decodable, Equatable, Sendable {
  public struct Repository: Decodable, Equatable, Identifiable, Sendable {
    public let cwd: String
    public internal(set) var name: String
    /// Tells it from another of the same name.
    public let disambiguator: String?
    /// See `RepositoryIcon`.
    public internal(set) var icon: String?
    public internal(set) var collapsed: Bool
    /// A worktree is being created in it.
    public let creating: Bool
    public let runningCount: Int
    public let approvalCount: Int
    public let unreadCount: Int
    public let failedCount: Int
    public internal(set) var worktrees: [Worktree]

    /// Not `cwd` alone, which is the path of its first worktree too.
    public var id: String { "repository:\(cwd)" }
  }

  /// The repository's folder itself (`isRoot`), which is its main worktree, or another worktree of it.
  public struct Worktree: Decodable, Equatable, Identifiable, Sendable {
    public enum SetupStatus: String, Decodable, CaseIterable, Sendable { case running, completed, failed }

    /// Threads were stopped before the user's plan is used up.
    public struct Stopped: Decodable, Equatable, Sendable {
      /// When the first of them goes on by itself. Nil if none does, or that is not known.
      public let resumesAt: Date?

      init(resumesAt: Date?) { self.resumesAt = resumesAt }

      private enum CodingKeys: CodingKey { case resumesAt }

      public init(from decoder: any Decoder) throws {
        resumesAt = try decoder.container(keyedBy: CodingKeys.self).decodeIfPresent(String.self, forKey: .resumesAt)
          .map { try Date($0, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) }
      }

      /// When it goes on: at what time, or on which day if that is more than a day away.
      public func text(now: Date = .now, timeZone: TimeZone = .current, in language: AppLanguage) -> String {
        let s = language.strings.sidebar
        guard let resumesAt else { return s.stopped }
        let format = Date.FormatStyle(locale: language.locale, timeZone: timeZone)
        let isSoon = resumesAt.timeIntervalSince(now) < 24 * 60 * 60
        return s.resumesAt(time: resumesAt.formatted(isSoon ? format.hour().minute() : format.month().day()))
      }
    }

    public let path: String
    public let label: String
    /// Neither it nor its branch has a name of its own yet, so `label` only stands in for one.
    public let unnamed: Bool
    /// A model is making a name to take the place of `label`.
    public let naming: Bool
    public let isRoot: Bool
    /// The threads at work, also those that only wait for one they handed work to.
    public let runningCount: Int
    public let approvalCount: Int
    /// The threads whose last turn ended without the user having seen it.
    public let unreadCount: Int
    /// Those of the unread whose turn failed.
    public let failedCount: Int
    public let stopped: Stopped?
    /// Whether the repository has a setup to run in it.
    public let hasSetup: Bool
    public let setupStatus: SetupStatus?
    public let deleting: Bool

    public var id: String { path }
  }

  public let connected: Bool
  public internal(set) var repositories: [Repository]
  public internal(set) var activePath: String?
  /// Why the last thing asked of the app could not be done, until the user has read it.
  public let error: String?
  public let addingRepository: Bool
  public let removingRepository: Bool
  public let confirmingRemoval: Bool

  /// How wide the user can make the sidebar.
  public static let maxWidth = 320.0

  /// The threads at work, in all the repositories.
  public var runningCount: Int { repositories.flatMap(\.worktrees).map(\.runningCount).reduce(0, +) }
}

/// What git says of a worktree in the sidebar.
public struct WorktreeGitState: Decodable, Equatable, Sendable {
  /// How far the work in it has come, if that is for the user to act on.
  public enum Standing: String, Decodable, CaseIterable, Sendable {
    /// With the base branch, or left by a merge.
    case conflicts
    /// By a reviewer.
    case changesRequested
    /// The pull request only has to be merged.
    case mergeable
    /// The pull request is merged, and has all there is in the worktree.
    case removable
  }

  /// The one on GitHub from its branch.
  public struct PullRequest: Decodable, Equatable, Sendable {
    public enum State: String, Decodable, Sendable { case open, draft, merged }

    public let number: Int
    public let state: State
    /// Only while it can still be merged.
    public let checksFailed: Bool

    /// Said of its icon.
    public func label(in language: AppLanguage) -> String {
      let s = language.strings.sidebar
      return switch state {
      case .open: s.prLabel(number: "\(number)")
      case .draft: s.prDraft(number: "\(number)")
      case .merged: s.prMerged(number: "\(number)")
      }
    }
  }

  public let changedFiles: Int
  public let ahead: Int
  public let behind: Int
  public let standing: Standing?
  public let pullRequest: PullRequest?
}

/// The run commands that run in a worktree in the sidebar.
public struct WorktreeRunsState: Decodable, Equatable, Sendable {
  /// What they are called.
  public let names: [String]
}

/// Something of a worktree that a tab shows, beside its threads.
public enum ToolTab: RawRepresentable, Decodable, Hashable, Sendable {
  case changes, pullRequest, files, history
  /// The output of the repository's run commands.
  case run
  /// One terminal, by its number. There can be many.
  case terminal(Int)
  /// One file, by its path in the worktree. There can be many.
  case file(String)

  public init?(rawValue: String) {
    switch rawValue {
    case "changes": self = .changes
    case "pullRequest": self = .pullRequest
    case "files": self = .files
    case "history": self = .history
    case "run": self = .run
    case _ where rawValue.hasPrefix(Self.filePrefix): self = .file(String(rawValue.dropFirst(Self.filePrefix.count)))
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
    case .terminal(let number): "\(Self.terminalPrefix)\(number)"
    case .file(let path): "\(Self.filePrefix)\(path)"
    }
  }

  private static let terminalPrefix = "terminal-"
  private static let filePrefix = "file:"

  /// What the "+" opens it with. Nil for a file, which is opened from the list of them or from a message.
  public var kind: ToolKind? {
    switch self {
    case .changes: .changes
    case .pullRequest: .pullRequest
    case .files: .files
    case .history: .history
    case .run: .run
    case .terminal: .terminal
    case .file: nil
    }
  }
}

/// What the "+" of a pane's tabs opens of the worktree. There is one tab of each but for the terminals, which each get a
/// new one.
public enum ToolKind: String, CaseIterable, Sendable {
  case changes, pullRequest, files, history, run, terminal

  public func title(in language: AppLanguage) -> String {
    let s = language.strings.common
    return switch self {
    case .changes: s.toolChanges
    case .pullRequest: s.toolPullRequest
    case .files: s.toolFiles
    case .history: s.toolHistory
    case .run: s.toolRun
    case .terminal: s.toolTerminal
    }
  }
}

/// What a file is by its name, by which its icon is picked. The page knows (`fileKind` in `FileIcon.ts`).
public enum FileKind: String, Decodable, CaseIterable, Sendable { case code, data, image, lock, settings, text }

/// One of the shown worktree's panes: some of its tabs, of which one is shown. The panes are side by side and one above
/// the other, wherever the user has dragged a tab to.
public struct PaneState: Decodable, Equatable, Sendable {
  public struct Tab: Decodable, Equatable, Identifiable, Sendable {
    /// A thread's id, a composer's, or the tool's.
    public let key: String
    public let title: String
    /// A model is making a title to take the place of this one.
    public let naming: Bool
    /// What it shows of the worktree. Nil for a thread, and for a composer that starts one.
    public let tool: ToolTab?
    /// What kind of file it shows, if it is the tab of one.
    public let file: FileKind?
    /// The thread's. Nil for all else.
    public let provider: ProviderKind?
    public let running: Bool
    public let approvals: Int
    /// Its last turn ended without the user having seen it.
    public let unread: Bool
    /// Its last turn failed.
    public let failed: Bool

    public var id: String { key }
  }

  public let path: String
  public internal(set) var activeKey: String?
  public internal(set) var tabs: [Tab]
  /// The user is in this one: where they last pressed, typed or picked a tab.
  public internal(set) var focused: Bool
  /// It begins at the page's top, so its tabs are in the toolbar. Those of any other are at its own top.
  public let top: Bool
  /// The worktree has no other pane, on screen or not.
  public let alone: Bool

  /// What a pane that does not begin at the page's top keeps free there for its tabs (`headClass` in `PaneView.ts`).
  public static let headHeight = 44.0

  /// The only tab there is has no tab bar, just its title, and can't be closed or dragged.
  public var hasOnlyTab: Bool { alone && tabs.count == 1 }

  /// False if there is no such tab or place.
  mutating func move(_ key: String, to: Int) -> Bool {
    guard let from = tabs.firstIndex(where: { $0.key == key }), tabs.indices.contains(to) else { return false }
    tabs.insert(tabs.remove(at: from), at: to)
    return true
  }

  /// Whether a thread is shown, and not a composer that starts one or something of the worktree. One that runs stays,
  /// as it would go on unseen.
  public var canReplaceThread: Bool {
    tabs.contains { $0.key == activeKey && $0.provider != nil && !$0.running }
  }

  /// The key of the tab that is as many after the shown one. The first comes after the last.
  func tab(after offset: Int) -> String? {
    guard tabs.count > 1, let index = tabs.firstIndex(where: { $0.key == activeKey }) else { return nil }
    return tabs[(index + offset + tabs.count) % tabs.count].key
  }
}

/// A side of a pane, where a tab that is dropped there gets a pane of its own.
public enum PaneSide: String, CaseIterable, Sendable { case left, right, top, bottom }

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

/// What the buttons at the toolbar's end show.
public struct ToolbarButtonsState: Decodable, Equatable, Sendable {
  /// The repository's run commands, and any other that still runs in the worktree.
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

/// What the user does with a part, for the page to carry out.
public enum WindowAction: Equatable, Sendable {
  /// Makes a new folder for it.
  case createRepository
  case addExistingRepository
  case dismissError
  case toggleRepository(cwd: String, open: Bool)
  case createWorktree(repositoryCwd: String)
  /// A blank name is the folder's.
  case renameRepository(cwd: String, name: String)
  case removeRepository(cwd: String)
  /// Nil is the folder.
  case pickRepositoryIcon(cwd: String, icon: String?)
  case selectWorktree(path: String)
  case removeWorktree(path: String)
  case openInEditor(path: String)
  case openInTerminal(path: String)
  case copyPath(String)
  case runSetup(path: String)

  /// The user goes on in the pane, as by a press on its composer.
  case focusPane(pane: String)
  case selectTab(pane: String, key: String)
  /// `to` is the tab's index among its pane's once it has moved.
  case moveTab(pane: String, key: String, to: Int)
  /// The tab, of whatever pane, was dropped on this one: among its tabs, or at a side of it for a pane of its own.
  case dropTab(pane: String, key: String, side: PaneSide?)
  case closeTab(pane: String, key: String)
  /// A composer after the pane's tabs.
  case newThread(pane: String)
  /// A composer takes the place of the thread that the pane shows.
  case replaceThread(pane: String)
  /// Opens it among the pane's tabs, or shows it where it is open.
  case pickTool(pane: String, ToolKind)

  case pickGitOperation(String)

  /// Shows the pane the user is in alone, or all of them again.
  /// Shows a terminal, or goes back from it to the thread.
  case toggleTerminal
  /// Starts one of the repository's run commands, or stops it.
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

  /// Which one it is of, of a part there are many of.
  public var id: String {
    switch self {
    case .composer(let id, _), .closeGitPrompt(let id), .closeCommentForm(let id), .submitComment(let id, _, _),
      .closeMenu(let id), .pickMenuItem(let id, _), .focusPane(let id), .selectTab(let id, _), .moveTab(let id, _, _),
      .dropTab(let id, _, _), .closeTab(let id, _), .newThread(let id), .replaceThread(let id), .pickTool(let id, _):
      id
    default: ""
    }
  }

  /// The part it is of, and the action as the page takes it.
  public var message: (part: WindowFrame.Part, action: [String: Any]) {
    func action(_ tag: String, _ fields: [String: Any] = [:]) -> [String: Any] {
      fields.merging(["_tag": tag]) { $1 }
    }
    return switch self {
    case .createRepository: (.sidebar, action("ClickedCreateRepository"))
    case .addExistingRepository: (.sidebar, action("ClickedAddExistingRepository"))
    case .dismissError: (.sidebar, action("DismissedError"))
    case .toggleRepository(let cwd, let open): (.sidebar, action("ToggledRepository", ["cwd": cwd, "open": open]))
    case .createWorktree(let cwd): (.sidebar, action("ClickedCreateWorktree", ["repositoryCwd": cwd]))
    case .renameRepository(let cwd, let name): (.sidebar, action("RenamedRepository", ["cwd": cwd, "name": name]))
    case .removeRepository(let cwd): (.sidebar, action("ClickedRemoveRepository", ["cwd": cwd]))
    case .pickRepositoryIcon(let cwd, let icon):
      (.sidebar, action("PickedRepositoryIcon", ["cwd": cwd, "icon": icon ?? NSNull()]))
    case .selectWorktree(let path): (.sidebar, action("SelectedWorktree", ["path": path]))
    case .removeWorktree(let path): (.sidebar, action("ClickedRemoveWorktree", ["path": path]))
    case .openInEditor(let path): (.sidebar, action("ClickedOpenInEditor", ["path": path]))
    case .openInTerminal(let path): (.sidebar, action("ClickedOpenInTerminal", ["path": path]))
    case .copyPath(let path): (.sidebar, action("ClickedCopyPath", ["path": path]))
    case .runSetup(let path): (.sidebar, action("ClickedRunSetup", ["path": path]))
    case .focusPane: (.pane, action("Focused"))
    case .selectTab(_, let key): (.pane, action("SelectedTab", ["key": key]))
    case .moveTab(_, let key, let to): (.pane, action("MovedTab", ["key": key, "to": to]))
    case .dropTab(_, let key, let side):
      (.pane, action("DroppedTab", ["key": key, "side": side?.rawValue ?? NSNull()]))
    case .closeTab(_, let key): (.pane, action("ClosedTab", ["key": key]))
    case .newThread: (.pane, action("ClickedNewThread"))
    case .replaceThread: (.pane, action("ClickedReplaceThread"))
    case .pickTool(_, let kind): (.pane, action("PickedTool", ["kind": kind.rawValue]))
    case .pickGitOperation(let value): (.gitButton, action("PickedItem", ["value": value]))
    case .toggleTerminal: (.toolbarButtons, action("ToggledTerminal"))
    case .toggleRun(let id): (.toolbarButtons, action("ToggledRun", ["runId": id]))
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
