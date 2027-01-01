import Foundation
import Observation

/// What the window shows around the page and over it: the sidebar, what is in the toolbar, and the composer. The page has
/// the state of it all and tells each part's whenever it changes. What the user does goes back to it as a `WindowAction`.
@MainActor
@Observable
public final class WindowFrame {
  public enum Part: String, Decodable, CaseIterable, Sendable {
    case sidebar = "Sidebar"
    case worktreeGit = "WorktreeGit"
    case worktreeRuns = "WorktreeRuns"
    case pane = "Pane"
    case panePlace = "PanePlace"
    case gitButton = "GitButton"
    case toolbarButtons = "ToolbarButtons"
    case composer = "Composer"
    case composerPlace = "ComposerPlace"
    case gitPrompt = "GitPrompt"
    case commentForm = "CommentForm"
    case projectForm = "ProjectForm"
    case menu = "Menu"
    case drafts = "Drafts"
  }

  /// One of the shown worktree's panes.
  public struct Pane: Equatable, Identifiable, Sendable {
    public let id: String
    public let state: PaneState
  }

  /// The composer of a tab that is shown. There is room for it once the page has told its place too.
  public struct Composer: Equatable, Identifiable, Sendable {
    /// The tab's.
    public let id: String
    public let state: ComposerState
  }

  /// What the page has open of a part, of which the window shows one at a time.
  public struct Open<State: Equatable & Sendable>: Equatable, Sendable {
    public let id: String
    public let state: State
  }

  private struct Opened<State: Equatable & Sendable> {
    private(set) var shown: Open<State>?
    /// One that was closed here, until the page has heard of it.
    private var closed: String?

    /// Takes in what the page tells of one. Gives the id of another that this one takes the place of.
    mutating func receive(_ state: State?, of id: String) -> String? {
      guard let state else {
        if closed == id { closed = nil }
        if shown?.id == id { shown = nil }
        return nil
      }
      // The page may still have told of it.
      guard closed != id else { return nil }
      let before = shown.flatMap { $0.id == id ? nil : $0.id }
      if let before { close(before) }
      shown = Open(id: id, state: state)
      return before
    }

    mutating func close(_ id: String) {
      guard shown?.id == id else { return }
      shown = nil
      closed = id
    }
  }

  // Each is nil while the page has none.
  public private(set) var sidebar: SidebarState?
  /// By the worktree's path.
  public private(set) var git: [String: WorktreeGitState] = [:]
  /// By the worktree's path, of those in which any runs.
  public private(set) var runs: [String: WorktreeRunsState] = [:]
  /// The shown worktree's, by their ids.
  public private(set) var paneStates: [String: PaneState] = [:]
  /// Where each pane is, with the room at its top for its tabs. By the pane's id.
  public private(set) var panePlaces: [String: PagePlace] = [:]
  public private(set) var gitButton: GitButtonState?
  public private(set) var toolbarButtons: ToolbarButtonsState?
  /// Those of the tabs that are shown, by their ids: one in each pane at most.
  public private(set) var composerStates: [String: ComposerState] = [:]
  /// By the composer's id.
  public private(set) var composerPlaces: [String: ComposerPlace] = [:]

  /// The panes, in an order that stays the same.
  public var panes: [Pane] {
    paneStates.map { Pane(id: $0.key, state: $0.value) }.sorted { $0.id.localizedStandardCompare($1.id) == .orderedAscending }
  }

  public func pane(_ id: String) -> Pane? { paneStates[id].map { Pane(id: id, state: $0) } }

  /// The pane the user is in, for the shortcuts that act on a tab.
  public var focusedPane: Pane? {
    let panes = panes
    return panes.first { $0.state.focused } ?? panes.first
  }

  /// The shown composers, in an order that stays the same.
  public var composers: [Composer] {
    composerStates.map { Composer(id: $0.key, state: $0.value) }.sorted { $0.id < $1.id }
  }

  public func composer(_ id: String) -> Composer? { composerStates[id].map { Composer(id: id, state: $0) } }

  /// The pane whose shown tab is this one.
  public func pane(showing key: String) -> Pane? { panes.first { $0.state.activeKey == key } }

  private var gitPrompts = Opened<GitPromptState>()
  /// The prompt of a git action that is open.
  public var gitPrompt: Open<GitPromptState>? { gitPrompts.shown }

  private var menus = Opened<MenuState>()
  /// The menu of a button in the page that is open.
  public var menu: Open<MenuState>? { menus.shown }

  /// By their ids. There can be one in the timeline and one beside it, each with a comment half written. Only the page
  /// closes one.
  public private(set) var commentForms: [String: CommentFormState] = [:]

  /// The form for a new project, while its dialog is open. Only the page closes it.
  public private(set) var projectForm: ProjectFormState?

  private var drafts: DraftsState?
  /// Whether the user has something half written in the page, which a restart would lose.
  public var hasDrafts: Bool { drafts?.written == true || !commentForms.isEmpty || projectForm != nil }

  /// By the composer's id, how often the page had asked for its message to be sent when that was last looked at.
  @ObservationIgnored private var submits: [String: Int] = [:]
  /// By the composer's id, how many passages its message quoted when that was last looked at.
  @ObservationIgnored private var quotes: [String: Int] = [:]

  /// Passes an action on to the page.
  @ObservationIgnored public var send: (WindowAction) -> Void = { _ in }

  public init() {}

  private struct Header: Decodable {
    let part: Part
    /// Which one, of a part there are many of.
    let id: String
  }
  private struct Message<State: Decodable>: Decodable { let state: State? }

  /// Takes in what the page tells of a part, as JSON.
  public func receive(_ json: Data) throws {
    let decoder = JSONDecoder.withTimes
    func state<State: Decodable>() throws -> State? { try decoder.decode(Message<State>.self, from: json).state }
    let header = try decoder.decode(Header.self, from: json)
    switch header.part {
    case .sidebar: sidebar = try state()
    case .worktreeGit: git[header.id] = try state()
    case .worktreeRuns: runs[header.id] = try state()
    case .pane: paneStates[header.id] = try state()
    case .panePlace: panePlaces[header.id] = try state()
    case .gitButton: gitButton = try state()
    case .toolbarButtons: toolbarButtons = try state()
    case .composer: composerStates[header.id] = try state()
    case .composerPlace: composerPlaces[header.id] = try state()
    case .gitPrompt:
      if let before = gitPrompts.receive(try state(), of: header.id) { send(.closeGitPrompt(id: before)) }
    case .commentForm: commentForms[header.id] = try state()
    case .projectForm: projectForm = try state()
    case .menu:
      if let before = menus.receive(try state(), of: header.id) { send(.closeMenu(id: before)) }
    case .drafts: drafts = try state()
    }
  }

  /// The page is loaded anew, and has not told anything yet.
  public func reset() {
    sidebar = nil
    git = [:]
    runs = [:]
    paneStates = [:]
    panePlaces = [:]
    gitButton = nil
    toolbarButtons = nil
    composerStates = [:]
    composerPlaces = [:]
    gitPrompts = Opened()
    commentForms = [:]
    projectForm = nil
    menus = Opened()
    drafts = nil
    submits = [:]
    quotes = [:]
  }

  /// Whether the page has asked for the message to be sent since this was last called. It may ask before the composer is
  /// shown, but one that is shown again has nothing left to send.
  public func takeSubmit(of composer: Composer) -> Bool {
    let asked = composer.state.draft.submits
    defer { submits[composer.id] = asked }
    return asked > submits[composer.id] ?? 0
  }

  /// Whether the page has added a passage to the message since this was last called, which the user goes on to write
  /// about. It may do so before the composer is shown, as with a reply that is forwarded to it.
  public func takeQuote(of composer: Composer) -> Bool {
    let count = composer.state.draft.quotes.count
    defer { quotes[composer.id] = count }
    return count > quotes[composer.id] ?? 0
  }

  /// What the page does for a command. Nil if it can't be done now, or is not the page's to do.
  public func action(for command: ShortcutCommand) -> WindowAction? {
    let pane = focusedPane
    func select(_ offset: Int) -> WindowAction? {
      pane.flatMap { pane in pane.state.tab(after: offset).map { .selectTab(pane: pane.id, key: $0) } }
    }
    return switch command {
    // A project has no thread but its lead's.
    case .newTab: pane.flatMap { $0.state.project ? nil : .newThread(pane: $0.id) }
    case .replaceThread: pane.flatMap { $0.state.canReplaceThread ? .replaceThread(pane: $0.id) : nil }
    // For one that stays, the window closes instead.
    case .closeTab:
      pane.flatMap { pane in
        pane.state.tabs.first { $0.key == pane.state.activeKey }
          .flatMap { pane.state.canClose($0) ? .closeTab(pane: pane.id, key: $0.key) : nil }
      }
    case .nextTab: select(1)
    case .previousTab: select(-1)
    case .toggleTerminal: toolbarButtons.map { _ in .toggleTerminal }
    // With several the user picks one from the toolbar's menu.
    case .toggleRun: toolbarButtons.flatMap { $0.runs.count == 1 ? .toggleRun(id: $0.runs[0].runId) : nil }
    case .toggleSidebar, .reload, .closeWindow: nil
    }
  }

  /// Has the page do it. What only picks or moves something shows at once, as the control that did it has already
  /// changed; the page then tells the same.
  public func perform(_ action: WindowAction) {
    switch action {
    case .toggleRepository(let cwd, let open):
      guard let index = sidebar?.repositories.firstIndex(where: { $0.cwd == cwd }) else { break }
      sidebar?.repositories[index].collapsed = !open
    case .renameRepository(let cwd, let name):
      guard let index = sidebar?.repositories.firstIndex(where: { $0.cwd == cwd }) else { break }
      // The page tells which one a blank name stands for.
      if !name.allSatisfy(\.isWhitespace) { sidebar?.repositories[index].name = name }
    case .renameProject(let id, let name):
      guard let index = sidebar?.projects.firstIndex(where: { $0.projectId == id }) else { break }
      sidebar?.projects[index].name = name
    case .newSidebarThread:
      sidebar?.isNewThread = true
      sidebar?.activePath = nil
      sidebar?.activeThreadId = nil
    case .selectWorktree(let path):
      sidebar?.isNewThread = false
      sidebar?.activePath = path
      sidebar?.activeThreadId = nil
    case .selectThread(let threadId):
      sidebar?.isNewThread = false
      sidebar?.activeThreadId = threadId
      if let path = sidebar?.threads.first(where: { $0.threadId == threadId })?.worktreePath {
        sidebar?.activePath = path
      }
    case .pickRepositoryIcon(let cwd, let icon):
      guard let index = sidebar?.repositories.firstIndex(where: { $0.cwd == cwd }) else { break }
      sidebar?.repositories[index].icon = icon
    case .focusPane(let pane):
      // The page has heard of it already.
      guard paneStates[pane]?.focused == false else { return }
      focus(pane)
    case .selectTab(let pane, let key):
      guard paneStates[pane]?.tabs.contains(where: { $0.key == key }) == true else { break }
      paneStates[pane]?.activeKey = key
      focus(pane)
    case .moveTab(let pane, let key, let to):
      guard paneStates[pane]?.move(key, to: to) == true else { return }
    case .closeGitPrompt(let id): gitPrompts.close(id)
    case .closeMenu(let id), .pickMenuItem(let id, _): menus.close(id)
    default:
      break
    }
    send(action)
  }

  private func focus(_ pane: String) {
    for id in paneStates.keys { paneStates[id]?.focused = id == pane }
  }
}
