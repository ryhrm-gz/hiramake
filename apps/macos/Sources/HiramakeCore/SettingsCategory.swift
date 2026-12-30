import Observation

/// The pages of the settings window.
public enum SettingsCategory: CaseIterable, Identifiable, Sendable {
  case general, notifications, shortcuts, agents, prompts, mcp, devices, git, worktree, repositories

  /// As the sidebar lists them.
  public static let groups: [[SettingsCategory]] = [
    [.general, .notifications, .shortcuts, .agents, .prompts, .mcp, .devices], [.git, .worktree, .repositories],
  ]

  public var id: Self { self }

  public func title(in language: AppLanguage) -> String {
    let s = language.strings.settings
    return switch self {
    case .general: s.categoryGeneral
    case .notifications: s.categoryNotifications
    case .shortcuts: s.categoryShortcuts
    case .agents: s.categoryAgents
    case .prompts: s.categoryPrompts
    case .mcp: s.categoryMcp
    case .devices: s.categoryDevices
    case .git: s.categoryGit
    case .worktree: s.categoryWorktree
    case .repositories: s.categoryRepositories
    }
  }

  /// What its settings are called, for the search.
  private func terms(in language: AppLanguage) -> [String] {
    let s = language.strings.settings
    return switch self {
    case .general: s.searchGeneral + AppLanguage.allCases.map(\.name)
    case .notifications: NoticeKind.allCases.map { $0.label(in: language) } + s.searchNotifications
    case .shortcuts: s.searchShortcuts + ShortcutCommand.allCases.map { $0.title(in: language) }
    case .agents: s.searchAgents
    case .prompts: s.searchPrompts + Prompt.allCases.map { $0.title(in: language) }
    case .mcp: s.searchMcp
    case .devices: s.searchDevices
    case .git: s.searchGit
    case .worktree: s.searchWorktree
    case .repositories: s.searchRepositories
    }
  }

  /// The groups with only the categories that have every word of `search`, without those left empty.
  public static func groups(matching search: String, in language: AppLanguage) -> [[SettingsCategory]] {
    let words = search.split(whereSeparator: \.isWhitespace)
    return
      groups
      .map { group in
        group.filter { category in
          let text = ([category.title(in: language)] + category.terms(in: language)).joined(separator: "\n")
          return words.allSatisfy { text.localizedCaseInsensitiveContains($0) }
        }
      }
      .filter { !$0.isEmpty }
  }
}

/// What the settings window shows, and what it showed before that.
@MainActor
@Observable
public final class SettingsNavigation {
  public struct Place: Hashable, Sendable {
    public var category: SettingsCategory
    /// The one that is open, of those on the page of the prompts.
    public var prompt: Prompt?
  }

  public private(set) var place = Place(category: .general)
  private var back: [Place] = []
  private var forward: [Place] = []

  public init() {}

  public var category: SettingsCategory { place.category }
  public var canGoBack: Bool { !back.isEmpty }
  public var canGoForward: Bool { !forward.isEmpty }

  public func show(_ category: SettingsCategory) { show(Place(category: category)) }
  public func show(_ prompt: Prompt) { show(Place(category: .prompts, prompt: prompt)) }

  private func show(_ next: Place) {
    guard next != place else { return }
    back.append(place)
    forward = []
    place = next
  }

  public func goBack() {
    guard let previous = back.popLast() else { return }
    forward.append(place)
    place = previous
  }

  public func goForward() {
    guard let next = forward.popLast() else { return }
    back.append(place)
    place = next
  }
}

extension SettingsNavigation.Place {
  public func title(in language: AppLanguage) -> String {
    prompt?.title(in: language) ?? category.title(in: language)
  }
}
