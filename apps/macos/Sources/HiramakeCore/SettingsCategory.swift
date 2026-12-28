import Observation

/// The pages of the settings window.
public enum SettingsCategory: CaseIterable, Identifiable, Sendable {
  case general, notifications, shortcuts, agents, git, worktree, projects

  /// As the sidebar lists them.
  public static let groups: [[SettingsCategory]] = [
    [.general, .notifications, .shortcuts, .agents], [.git, .worktree, .projects],
  ]

  public var id: Self { self }

  public var title: String {
    switch self {
    case .general: "一般"
    case .notifications: "通知"
    case .shortcuts: "ショートカット"
    case .agents: "エージェント"
    case .git: "Git"
    case .worktree: "Worktree"
    case .projects: "プロジェクト"
    }
  }

  /// What its settings are called, for the search.
  private var terms: [String] {
    switch self {
    case .general:
      [
        "外観", "テーマ", "ライト", "ダーク", "システム", "使用量の表示", "使用済み", "残り", "動作", "送信キー", "Enter", "改行",
        "応答中", "追加指示", "キュー", "Tab",
      ]
    case .notifications:
      NoticeKind.allCases.map(\.label) + ["スレッド", "プルリクエスト", "PR", "CI", "サウンド", "音"]
    case .shortcuts: ["キーボード", "キー"] + ShortcutCommand.allCases.map(\.title)
    case .agents:
      [
        "Claude", "Antigravity", "権限モード", "デフォルトのモデル", "推論レベル", "Effort", "モデル", "命名モデル", "名前",
        "タブ名", "Worktree 名", "スレッド", "タイトル", "ブランチ名", "CLI", "バージョン", "アップデート", "更新",
      ]
    case .git: [
        "コミット", "Co-Author", "Co-Authored-By", "共同作成者", "ブランチ名", "プレフィックス", "prefix", "メイン Worktree", "ワークツリー",
        "リモート", "取り込む",
      ]
    case .worktree: ["ワークツリー", "フォルダ", "削除", "スレッド", "ローカルブランチ"]
    case .projects: ["セットアップコマンド", "実行コマンド", "クリーンアップコマンド", "スクリプト", "Run", "Setup", "Teardown"]
    }
  }

  /// The groups with only the categories that have every word of `search`, without those left empty.
  public static func groups(matching search: String) -> [[SettingsCategory]] {
    let words = search.split(whereSeparator: \.isWhitespace)
    return
      groups
      .map { group in
        group.filter { category in
          let text = ([category.title] + category.terms).joined(separator: "\n")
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
