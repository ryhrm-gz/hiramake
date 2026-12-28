import Observation

/// The pages of the settings window.
public enum SettingsCategory: CaseIterable, Identifiable, Sendable {
  case general, notifications, shortcuts, agents, git, worktree, projects

  /// As the sidebar lists them.
  public static let groups: [[SettingsCategory]] = [
    [.general, .notifications, .shortcuts, .agents], [.git, .worktree, .projects],
  ]

  public var id: Self { self }

  public func title(in language: AppLanguage) -> String {
    let s = language.strings.settings
    return switch self {
    case .general: s.categoryGeneral
    case .notifications: s.categoryNotifications
    case .shortcuts: s.categoryShortcuts
    case .agents: s.categoryAgents
    case .git: s.categoryGit
    case .worktree: s.categoryWorktree
    case .projects: s.categoryProjects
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
    case .git: s.searchGit
    case .worktree: s.searchWorktree
    case .projects: s.searchProjects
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

/// Which category the settings window shows, and those shown before it.
@MainActor
@Observable
public final class SettingsNavigation {
  public private(set) var category = SettingsCategory.general
  private var back: [SettingsCategory] = []
  private var forward: [SettingsCategory] = []

  public init() {}

  public var canGoBack: Bool { !back.isEmpty }
  public var canGoForward: Bool { !forward.isEmpty }

  public func show(_ next: SettingsCategory) {
    guard next != category else { return }
    back.append(category)
    forward = []
    category = next
  }

  public func goBack() {
    guard let previous = back.popLast() else { return }
    forward.append(category)
    category = previous
  }

  public func goForward() {
    guard let next = forward.popLast() else { return }
    back.append(category)
    category = next
  }
}
