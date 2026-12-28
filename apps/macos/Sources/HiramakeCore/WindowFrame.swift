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
    case tabBar = "TabBar"
    case gitButton = "GitButton"
    case sidePanel = "SidePanel"
    case panelButtons = "PanelButtons"
    case composer = "Composer"
    case composerPlace = "ComposerPlace"
    case gitPrompt = "GitPrompt"
    case commentForm = "CommentForm"
    case menu = "Menu"
  }

  /// The shown tab's composer. There is room for it once the page has told its place too.
  public struct Composer: Equatable, Sendable {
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
  public private(set) var tabBar: TabBarState?
  public private(set) var gitButton: GitButtonState?
  public private(set) var sidePanel: SidePanelState?
  public private(set) var panelButtons: PanelButtonsState?
  public private(set) var composer: Composer?
  /// By the composer's id.
  public private(set) var composerPlaces: [String: ComposerPlace] = [:]

  private var gitPrompts = Opened<GitPromptState>()
  /// The prompt of a git action that is open.
  public var gitPrompt: Open<GitPromptState>? { gitPrompts.shown }

  private var menus = Opened<MenuState>()
  /// The menu of a button in the page that is open.
  public var menu: Open<MenuState>? { menus.shown }

  /// By their ids. There can be one in the timeline and one beside it, each with a comment half written. Only the page
  /// closes one.
  public private(set) var commentForms: [String: CommentFormState] = [:]

  /// By the composer's id, how often the page had asked for its message to be sent when that was last looked at.
  @ObservationIgnored private var submits: [String: Int] = [:]
  /// By the composer's id, how many passages its message quoted when that was last looked at.
  @ObservationIgnored private var quotes: [String: Int] = [:]

  /// The one the user was in last, for the shortcuts that act on a tab. The page and the composer tell of it too.
  @ObservationIgnored public var pane = WindowPane.main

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
    let decoder = JSONDecoder()
    func state<State: Decodable>() throws -> State? { try decoder.decode(Message<State>.self, from: json).state }
    let header = try decoder.decode(Header.self, from: json)
    switch header.part {
    case .sidebar: sidebar = try state()
    case .worktreeGit: git[header.id] = try state()
    case .tabBar: tabBar = try state()
    case .gitButton: gitButton = try state()
    case .sidePanel:
      let wasOpen = sidePanel?.open == true
      sidePanel = try state()
      if wasOpen && sidePanel?.open != true { pane = .main }
    case .panelButtons: panelButtons = try state()
    case .composer:
      if let state: ComposerState = try state() {
        composer = Composer(id: header.id, state: state)
      } else if composer?.id == header.id {
        // Another tab's may have come before this one is gone.
        composer = nil
      }
    case .composerPlace: composerPlaces[header.id] = try state()
    case .gitPrompt:
      if let before = gitPrompts.receive(try state(), of: header.id) { send(.closeGitPrompt(id: before)) }
    case .commentForm: commentForms[header.id] = try state()
    case .menu:
      if let before = menus.receive(try state(), of: header.id) { send(.closeMenu(id: before)) }
    }
  }

  /// The page is loaded anew, and has not told anything yet.
  public func reset() {
    sidebar = nil
    git = [:]
    tabBar = nil
    gitButton = nil
    sidePanel = nil
    panelButtons = nil
    composer = nil
    composerPlaces = [:]
    gitPrompts = Opened()
    commentForms = [:]
    menus = Opened()
    submits = [:]
    quotes = [:]
    pane = .main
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
    switch command {
    case .newTab: tabBar.map { _ in .newTab }
    case .replaceThread: tabBar?.canReplaceThread == true ? .replaceThread : nil
    case .closeTab:
      if pane == .panel, let sidePanel, sidePanel.open {
        .closePanelTab(sidePanel.tabs.active)
      } else {
        tabBar?.closesShown
      }
    case .nextTab: tabBar?.selects(1)
    case .previousTab: tabBar?.selects(-1)
    // As with the buttons: while the panel is full, its size is what there is to change.
    case .togglePanel: panelButtons?.full == false ? .togglePanel : nil
    case .toggleFullPanel: panelButtons?.open == true ? .toggleFullPanel : nil
    case .toggleTerminal: panelButtons.map { _ in .toggleTerminal }
    // With several the user picks one from the toolbar's menu.
    case .toggleRun: panelButtons.flatMap { $0.runs.count == 1 ? .toggleRun(id: $0.runs[0].runId) : nil }
    case .toggleSidebar, .reload, .closeWindow: nil
    }
  }

  /// Has the page do it. What only picks or moves something shows at once, as the control that did it has already
  /// changed; the page then tells the same.
  public func perform(_ action: WindowAction) {
    if let pane = action.pane { self.pane = pane }
    switch action {
    case .toggleProject(let cwd, let open):
      guard let index = sidebar?.projects.firstIndex(where: { $0.cwd == cwd }) else { break }
      sidebar?.projects[index].collapsed = !open
    case .renameProject(let cwd, let name):
      guard let index = sidebar?.projects.firstIndex(where: { $0.cwd == cwd }) else { break }
      // The page tells which one a blank name stands for.
      if !name.allSatisfy(\.isWhitespace) { sidebar?.projects[index].name = name }
    case .selectWorktree(let path):
      sidebar?.activePath = path
    case .pickProjectIcon(let cwd, let icon):
      guard let index = sidebar?.projects.firstIndex(where: { $0.cwd == cwd }) else { break }
      sidebar?.projects[index].icon = icon
    case .selectTab(let key):
      tabBar?.activeKey = key
      tabBar?.panel?.front = false
    case .moveTab(let key, let to):
      guard tabBar?.move(key, to: to) == true else { return }
    case .selectFullPanelTab(let tab) where tabBar?.panel?.tabs.shown.contains(tab) == true:
      tabBar?.panel?.tabs.active = tab
      tabBar?.panel?.front = true
    case .selectPanelTab(let tab?) where sidePanel?.tabs.items.contains(tab) == true:
      sidePanel?.tabs.active = tab
    case .closeGitPrompt(let id): gitPrompts.close(id)
    case .closeMenu(let id), .pickMenuItem(let id, _): menus.close(id)
    default:
      break
    }
    send(action)
  }
}
