// Written by `packages/i18n/generate.ts` from `packages/i18n/locales/`. Do not edit by hand.
import Foundation

public enum AppLanguage: String, CaseIterable, Identifiable, Codable, Sendable {
  case en = "en"
  case ja = "ja"

  public static let fallback: AppLanguage = .en

  public var id: Self { self }

  /// Each language in its own script, so the user can always recognize it.
  public var name: String {
    switch self {
    case .en: "English"
    case .ja: "日本語"
    }
  }

  /// BCP-47 locale identifier for Foundation formatters.
  public var localeIdentifier: String {
    switch self {
    case .en: "en-US"
    case .ja: "ja-JP"
    }
  }

  public var locale: Locale { Locale(identifier: localeIdentifier) }

  public var strings: Strings { Strings(self) }

  /// Picks the first supported language from `preferred`, falling back to English.
  public static func resolve(_ preferred: [String]) -> AppLanguage {
    for tag in preferred {
      let normalized = tag.lowercased().replacingOccurrences(of: "_", with: "-")
      if let exact = allCases.first(where: { $0.rawValue.lowercased() == normalized }) { return exact }
      let primary = normalized.split(separator: "-").first.map(String.init) ?? normalized
      if let match = allCases.first(where: { $0.rawValue.lowercased() == primary }) { return match }
    }
    return fallback
  }

  public static var systemDefault: AppLanguage { resolve(Locale.preferredLanguages) }

  enum PluralCategory { case zero, one, two, few, many, other }

  func pluralCategory(for count: Int) -> PluralCategory {
    switch self {
    case .en: count == 1 ? .one : .other
    case .ja: .other
    }
  }
}

public struct Strings: Sendable {
  public let language: AppLanguage

  public init(_ language: AppLanguage) {
    self.language = language
  }

  public var agentCli: AgentCli { AgentCli(language) }
  public var alerts: Alerts { Alerts(language) }
  public var appUpdate: AppUpdate { AppUpdate(language) }
  public var comment: Comment { Comment(language) }
  public var common: Common { Common(language) }
  public var composer: Composer { Composer(language) }
  public var context: Context { Context(language) }
  public var devices: Devices { Devices(language) }
  public var git: Git { Git(language) }
  public var menu: Menu { Menu(language) }
  public var modelPicker: ModelPicker { ModelPicker(language) }
  public var notices: Notices { Notices(language) }
  public var onboarding: Onboarding { Onboarding(language) }
  public var phone: Phone { Phone(language) }
  public var preferences: Preferences { Preferences(language) }
  public var projectForm: ProjectForm { ProjectForm(language) }
  public var prompts: Prompts { Prompts(language) }
  public var repository: Repository { Repository(language) }
  public var repositoryIcon: RepositoryIcon { RepositoryIcon(language) }
  public var resources: Resources { Resources(language) }
  public var server: Server { Server(language) }
  public var settings: Settings { Settings(language) }
  public var shortcuts: Shortcuts { Shortcuts(language) }
  public var sidebar: Sidebar { Sidebar(language) }
  public var statusMenu: StatusMenu { StatusMenu(language) }
  public var tabs: Tabs { Tabs(language) }
  public var time: Time { Time(language) }
  public var toolbar: Toolbar { Toolbar(language) }
  public var usage: Usage { Usage(language) }

  public struct AgentCli: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var retry: String {
      switch _language {
      case .en: "Retry"
      case .ja: "再試行"
      }
    }

    public var runningThreadsNote: String {
      switch _language {
      case .en: "Running threads keep their current version."
      case .ja: "実行中のスレッドは現在のバージョンのまま続行します。"
      }
    }

    public var unchanged: String {
      switch _language {
      case .en: "Version did not change."
      case .ja: "バージョンに変更はありませんでした。"
      }
    }

    public var updateAll: String {
      switch _language {
      case .en: "Update All"
      case .ja: "すべてアップデート"
      }
    }

    public func updateAvailable(version: String) -> String {
      switch _language {
      case .en: "\(version) available"
      case .ja: "\(version) が利用可能"
      }
    }

    public var updateButtonFailed: String {
      switch _language {
      case .en: "CLI update failed"
      case .ja: "CLI のアップデートに失敗しました"
      }
    }

    public func updateButtonHelpMultiple(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "\(count) CLI update available"
        default: "\(count) CLI updates available"
        }
      case .ja: "\(count) 件の CLI アップデートがあります"
      }
    }

    public func updateButtonHelpSingle(provider: String, version: String) -> String {
      switch _language {
      case .en: "\(provider) \(version) is available"
      case .ja: "\(provider) を \(version) にアップデートできます"
      }
    }

    public var updateButtonRunning: String {
      switch _language {
      case .en: "Updating CLI…"
      case .ja: "CLI をアップデート中…"
      }
    }

    public var updated: String {
      switch _language {
      case .en: "Updated."
      case .ja: "更新しました。"
      }
    }

    public func updatedFrom(from: String) -> String {
      switch _language {
      case .en: "Updated from \(from)."
      case .ja: "\(from) から更新しました。"
      }
    }

    public var updatedShort: String {
      switch _language {
      case .en: "Updated"
      case .ja: "完了"
      }
    }

    public var updatesTitle: String {
      switch _language {
      case .en: "CLI Updates"
      case .ja: "CLI のアップデート"
      }
    }
  }

  public struct Alerts: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var agentsRunningTitle: String {
      switch _language {
      case .en: "Agents are running"
      case .ja: "エージェントが実行中です"
      }
    }

    public var couldNotOpen: String {
      switch _language {
      case .en: "Could not open hiramake"
      case .ja: "hiramake を開けませんでした"
      }
    }

    public var quit: String {
      switch _language {
      case .en: "Quit"
      case .ja: "終了"
      }
    }

    public func quitMessage(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "Quitting hiramake will interrupt \(count) running thread."
        default: "Quitting hiramake will interrupt \(count) running threads."
        }
      case .ja: "hiramake を終了すると、実行中の \(count) 件のスレッドが中断されます。"
      }
    }

    public var restart: String {
      switch _language {
      case .en: "Restart"
      case .ja: "再起動"
      }
    }

    public func restartMessage(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "Restarting hiramake will interrupt \(count) running thread."
        default: "Restarting hiramake will interrupt \(count) running threads."
        }
      case .ja: "hiramake を再起動すると、実行中の \(count) 件のスレッドが中断されます。"
      }
    }

    public var serverDidNotStart: String {
      switch _language {
      case .en: "Could not start server"
      case .ja: "サーバーを起動できませんでした"
      }
    }

    public var serverStopped: String {
      switch _language {
      case .en: "Server stopped"
      case .ja: "サーバーが停止しました"
      }
    }
  }

  public struct AppUpdate: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var buttonFailed: String {
      switch _language {
      case .en: "hiramake update failed"
      case .ja: "hiramake のアップデートに失敗しました"
      }
    }

    public func buttonReady(version: String) -> String {
      switch _language {
      case .en: "hiramake \(version) is ready to install"
      case .ja: "hiramake を \(version) にアップデートできます"
      }
    }

    public func buttonUpdated(version: String) -> String {
      switch _language {
      case .en: "hiramake was updated to \(version)"
      case .ja: "hiramake を \(version) にアップデートしました"
      }
    }

    public var buttonWaiting: String {
      switch _language {
      case .en: "hiramake will restart when running threads finish"
      case .ja: "スレッドが終わったら hiramake を再起動します"
      }
    }

    public var changes: String {
      switch _language {
      case .en: "Release Notes"
      case .ja: "リリースノート"
      }
    }

    public var checking: String {
      switch _language {
      case .en: "Checking for updates…"
      case .ja: "アップデートを確認中…"
      }
    }

    public var cliNote: String {
      switch _language {
      case .en: "Updating a CLI does not stop running threads."
      case .ja: "CLI のアップデートでは、実行中のスレッドは止まりません。"
      }
    }

    public func downloading(version: String) -> String {
      switch _language {
      case .en: "Downloading \(version)…"
      case .ja: "\(version) をダウンロード中…"
      }
    }

    public var draftIsLost: String {
      switch _language {
      case .en: "Restarting discards unsent drafts."
      case .ja: "書きかけの内容は、再起動すると消えます。"
      }
    }

    public var latest: String {
      switch _language {
      case .en: "Up to date"
      case .ja: "最新のバージョンです"
      }
    }

    public var restartNow: String {
      switch _language {
      case .en: "Restart Now"
      case .ja: "今すぐ再起動"
      }
    }

    public var restartWhenDone: String {
      switch _language {
      case .en: "Restart When Done"
      case .ja: "終わったら再起動"
      }
    }

    public var restarting: String {
      switch _language {
      case .en: "Restarting hiramake…"
      case .ja: "hiramake を再起動中…"
      }
    }

    public func runningThreads(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "\(count) thread is running."
        default: "\(count) threads are running."
        }
      case .ja: "\(count) 件のスレッドが実行中です。"
      }
    }

    public var stopWaiting: String {
      switch _language {
      case .en: "Stop Waiting"
      case .ja: "待つのをやめる"
      }
    }

    public var title: String {
      switch _language {
      case .en: "Updates"
      case .ja: "アップデート"
      }
    }

    public var waitingForDraft: String {
      switch _language {
      case .en: "Restarts once you send or clear your drafts."
      case .ja: "書きかけの内容を送るか消すと、再起動します。"
      }
    }

    public func waitingForThreads(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "Waiting for \(count) thread to finish before restarting."
        default: "Waiting for \(count) threads to finish before restarting."
        }
      case .ja: "\(count) 件のスレッドが終わったら再起動します。"
      }
    }

    public var waitingSoon: String {
      switch _language {
      case .en: "Restarting soon."
      case .ja: "まもなく再起動します。"
      }
    }
  }

  public struct Comment: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var accessibilityLabel: String {
      switch _language {
      case .en: "Comment on selection"
      case .ja: "選択範囲へのコメント"
      }
    }

    public var add: String {
      switch _language {
      case .en: "Add"
      case .ja: "追加"
      }
    }

    public var inputLabel: String {
      switch _language {
      case .en: "Comment"
      case .ja: "コメント"
      }
    }

    public var placeholder: String {
      switch _language {
      case .en: "Comment on this selection…"
      case .ja: "この選択範囲にコメント…"
      }
    }
  }

  public struct Common: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var cancel: String {
      switch _language {
      case .en: "Cancel"
      case .ja: "キャンセル"
      }
    }

    public var close: String {
      switch _language {
      case .en: "Close"
      case .ja: "閉じる"
      }
    }

    public var copy: String {
      switch _language {
      case .en: "Copy"
      case .ja: "コピー"
      }
    }

    public var `default`: String {
      switch _language {
      case .en: "Default"
      case .ja: "デフォルト"
      }
    }

    public var delete: String {
      switch _language {
      case .en: "Delete"
      case .ja: "削除"
      }
    }

    public var loading: String {
      switch _language {
      case .en: "Loading…"
      case .ja: "読み込み中…"
      }
    }

    public var newThread: String {
      switch _language {
      case .en: "New Thread"
      case .ja: "新しいスレッド"
      }
    }

    public var newWorktree: String {
      switch _language {
      case .en: "New Worktree"
      case .ja: "新しい Worktree"
      }
    }

    public var ok: String {
      switch _language {
      case .en: "OK"
      case .ja: "OK"
      }
    }

    public var other: String {
      switch _language {
      case .en: "Other"
      case .ja: "その他"
      }
    }

    public var projectCompleted: String {
      switch _language {
      case .en: "Done"
      case .ja: "完了"
      }
    }

    public var projectLead: String {
      switch _language {
      case .en: "Lead"
      case .ja: "リード"
      }
    }

    public var projectNeedsYou: String {
      switch _language {
      case .en: "Needs you"
      case .ja: "要対応"
      }
    }

    public var projectProposed: String {
      switch _language {
      case .en: "Proposed"
      case .ja: "提案中"
      }
    }

    public var projectReview: String {
      switch _language {
      case .en: "To review"
      case .ja: "確認待ち"
      }
    }

    public var projectWaiting: String {
      switch _language {
      case .en: "Queued"
      case .ja: "開始待ち"
      }
    }

    public var projectWorking: String {
      switch _language {
      case .en: "Working"
      case .ja: "作業中"
      }
    }

    public var refresh: String {
      switch _language {
      case .en: "Refresh"
      case .ja: "更新"
      }
    }

    public var retry: String {
      switch _language {
      case .en: "Retry"
      case .ja: "再試行"
      }
    }

    public var run: String {
      switch _language {
      case .en: "Run"
      case .ja: "実行"
      }
    }

    public var running: String {
      switch _language {
      case .en: "Running"
      case .ja: "実行中"
      }
    }

    public var send: String {
      switch _language {
      case .en: "Send"
      case .ja: "送信"
      }
    }

    public var stop: String {
      switch _language {
      case .en: "Stop"
      case .ja: "停止"
      }
    }

    public var thread: String {
      switch _language {
      case .en: "Thread"
      case .ja: "スレッド"
      }
    }

    public var toolChanges: String {
      switch _language {
      case .en: "Changes"
      case .ja: "変更"
      }
    }

    public var toolFiles: String {
      switch _language {
      case .en: "Files"
      case .ja: "ファイル"
      }
    }

    public var toolHistory: String {
      switch _language {
      case .en: "History"
      case .ja: "履歴"
      }
    }

    public var toolProjectMemos: String {
      switch _language {
      case .en: "Shared Notes"
      case .ja: "共有メモ"
      }
    }

    public var toolProjectSettings: String {
      switch _language {
      case .en: "Settings"
      case .ja: "設定"
      }
    }

    public var toolProjectThreads: String {
      switch _language {
      case .en: "Threads"
      case .ja: "スレッド"
      }
    }

    public var toolPullRequest: String {
      switch _language {
      case .en: "Pull Request"
      case .ja: "プルリクエスト"
      }
    }

    public var toolRun: String {
      switch _language {
      case .en: "Run"
      case .ja: "実行"
      }
    }

    public var toolTerminal: String {
      switch _language {
      case .en: "Terminal"
      case .ja: "ターミナル"
      }
    }

    public var waitingForServer: String {
      switch _language {
      case .en: "Waiting for server connection…"
      case .ja: "サーバー接続を待機中…"
      }
    }
  }

  public struct Composer: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var attachFiles: String {
      switch _language {
      case .en: "Attach files"
      case .ja: "ファイルを添付"
      }
    }

    public var attachments: String {
      switch _language {
      case .en: "Attachments"
      case .ja: "添付ファイル"
      }
    }

    public var builtin: String {
      switch _language {
      case .en: "Built-in"
      case .ja: "組み込み"
      }
    }

    public func closeEnlargedImage(name: String) -> String {
      switch _language {
      case .en: "Close enlarged \(name)"
      case .ja: "\(name) の拡大表示を閉じる"
      }
    }

    public var delegateHint: String {
      switch _language {
      case .en: "Delegates part of the task to this model. Once finished, the main agent receives the result and continues."
      case .ja: "作業の一部をこのモデルに委任します。完了すると、メインエージェントが結果を受け取って作業を続けます。"
      }
    }

    public var dropToAttach: String {
      switch _language {
      case .en: "Drop to attach"
      case .ja: "ドロップして添付"
      }
    }

    public var elapsed: String {
      switch _language {
      case .en: "Elapsed time"
      case .ja: "経過時間"
      }
    }

    public func enlargeImage(name: String) -> String {
      switch _language {
      case .en: "Enlarge \(name)"
      case .ja: "\(name) を拡大"
      }
    }

    public func fileReadFailed(name: String) -> String {
      switch _language {
      case .en: "Could not read \(name)"
      case .ja: "\(name) を読み込めませんでした"
      }
    }

    public func fileSaveFailed(error: String) -> String {
      switch _language {
      case .en: "Could not save attachment: \(error)"
      case .ja: "添付ファイルを保存できませんでした: \(error)"
      }
    }

    public func fileTooLarge(limit: String, names: String) -> String {
      switch _language {
      case .en: "Cannot attach files over \(limit) MB: \(names)"
      case .ja: "\(limit)MB を超えるファイルは添付できません: \(names)"
      }
    }

    public func followUpHint(action: String) -> String {
      switch _language {
      case .en: "to \(action)"
      case .ja: "で\(action)"
      }
    }

    public func forwardedFrom(reply: String, title: String) -> String {
      switch _language {
      case .en: "Forwarded from \"\(title)\"\n\n\(reply)"
      case .ja: "「\(title)」から転送\n\n\(reply)"
      }
    }

    public var inputLabel: String {
      switch _language {
      case .en: "Message input"
      case .ja: "メッセージ入力欄"
      }
    }

    public var interrupt: String {
      switch _language {
      case .en: "Stop"
      case .ja: "中断"
      }
    }

    public var menuAll: String {
      switch _language {
      case .en: "Threads, Terminals, Models, Files & Folders"
      case .ja: "スレッド、ターミナル、モデル、ファイル、フォルダ"
      }
    }

    public var menuFilesAndFolders: String {
      switch _language {
      case .en: "Files & Folders"
      case .ja: "ファイルとフォルダ"
      }
    }

    public var menuModels: String {
      switch _language {
      case .en: "Models"
      case .ja: "モデル"
      }
    }

    public var menuSkills: String {
      switch _language {
      case .en: "Skills"
      case .ja: "スキル"
      }
    }

    public var menuTerminals: String {
      switch _language {
      case .en: "Terminals"
      case .ja: "ターミナル"
      }
    }

    public var menuThreads: String {
      switch _language {
      case .en: "Threads"
      case .ja: "スレッド"
      }
    }

    public var messageLabel: String {
      switch _language {
      case .en: "Message"
      case .ja: "メッセージ"
      }
    }

    public var model: String {
      switch _language {
      case .en: "Model"
      case .ja: "モデル"
      }
    }

    public var noSkills: String {
      switch _language {
      case .en: "No matching skills"
      case .ja: "一致するスキルはありません"
      }
    }

    public var noSuggestions: String {
      switch _language {
      case .en: "No matching threads, terminals, models, files, or folders"
      case .ja: "一致するスレッド、ターミナル、モデル、ファイル、フォルダはありません"
      }
    }

    public var pasteFailed: String {
      switch _language {
      case .en: "Could not attach files"
      case .ja: "ファイルを添付できませんでした"
      }
    }

    public var placeholderLead: String {
      switch _language {
      case .en: "Message the lead…"
      case .ja: "リードに伝える…"
      }
    }

    public var placeholderMember: String {
      switch _language {
      case .en: "Message this thread directly…"
      case .ja: "このスレッドに直接伝える…"
      }
    }

    public func placeholderReply(provider: String) -> String {
      switch _language {
      case .en: "Ask \(provider)…"
      case .ja: "\(provider) に依頼…"
      }
    }

    public var placeholderRunning: String {
      switch _language {
      case .en: "Send a follow-up…"
      case .ja: "追加の指示を入力…"
      }
    }

    public var placeholderStart: String {
      switch _language {
      case .en: "Describe your task…"
      case .ja: "作業内容を入力…"
      }
    }

    public var remove: String {
      switch _language {
      case .en: "Remove"
      case .ja: "削除"
      }
    }

    public func removeAttachment(name: String) -> String {
      switch _language {
      case .en: "Remove \(name)"
      case .ja: "\(name) を削除"
      }
    }

    public var terminalHint: String {
      switch _language {
      case .en: "The agent reads the latest output of this terminal when it needs it."
      case .ja: "エージェントが、このターミナルの最新の出力を必要なときに読みます。"
      }
    }

    public func terminalLines(count: Int, title: String) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "\(title) · \(count) line"
        default: "\(title) · \(count) lines"
        }
      case .ja: "\(title) · \(count) 行"
      }
    }

    public var uploading: String {
      switch _language {
      case .en: "Uploading"
      case .ja: "アップロード中"
      }
    }
  }

  public struct Context: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public func autoCompactAt(amount: String) -> String {
      switch _language {
      case .en: "Auto-compacts at \(amount)"
      case .ja: "\(amount) で自動圧縮"
      }
    }

    public func autoCompactOff(amount: String) -> String {
      switch _language {
      case .en: "\(amount) (auto-compact off)"
      case .ja: "\(amount)（自動圧縮オフ）"
      }
    }

    public var compactDisabledHint: String {
      switch _language {
      case .en: "Cannot compact while responding"
      case .ja: "応答中は圧縮できません"
      }
    }

    public var compactHint: String {
      switch _language {
      case .en: "Replace the conversation so far with a summary"
      case .ja: "これまでの会話を要約に置き換えます"
      }
    }

    public var compactNow: String {
      switch _language {
      case .en: "Compact Now"
      case .ja: "今すぐ圧縮"
      }
    }

    public var label: String {
      switch _language {
      case .en: "Context"
      case .ja: "コンテキスト"
      }
    }

    public var partConversation: String {
      switch _language {
      case .en: "Conversation"
      case .ja: "会話"
      }
    }

    public var partMemory: String {
      switch _language {
      case .en: "Memory & skills"
      case .ja: "メモリとスキル"
      }
    }

    public var partSystem: String {
      switch _language {
      case .en: "System & tool definitions"
      case .ja: "システムとツール定義"
      }
    }

    public var partTools: String {
      switch _language {
      case .en: "Tool results"
      case .ja: "ツール実行結果"
      }
    }

    public func percent(percent: String) -> String {
      switch _language {
      case .en: "Context \(percent)%"
      case .ja: "コンテキスト \(percent)%"
      }
    }

    public func tokens(amount: String) -> String {
      switch _language {
      case .en: "\(amount) tokens"
      case .ja: "\(amount) トークン"
      }
    }
  }

  public struct Devices: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var computerName: String {
      switch _language {
      case .en: "Computer Name"
      case .ja: "コンピュータ名"
      }
    }

    public var connection: String {
      switch _language {
      case .en: "Connection"
      case .ja: "接続"
      }
    }

    public var connectionBoth: String {
      switch _language {
      case .en: "Local and remote"
      case .ja: "ローカルとリモート"
      }
    }

    public var connectionHeading: String {
      switch _language {
      case .en: "Connection & Notifications"
      case .ja: "接続と通知"
      }
    }

    public var connectionLocal: String {
      switch _language {
      case .en: "Local"
      case .ja: "ローカル"
      }
    }

    public var connectionNone: String {
      switch _language {
      case .en: "Not connected"
      case .ja: "未接続"
      }
    }

    public var connectionRemote: String {
      switch _language {
      case .en: "Remote"
      case .ja: "リモート"
      }
    }

    public var copied: String {
      switch _language {
      case .en: "Copied"
      case .ja: "コピーしました"
      }
    }

    public var copyLink: String {
      switch _language {
      case .en: "Copy Pairing Link"
      case .ja: "ペアリングリンクをコピー"
      }
    }

    public var deviceName: String {
      switch _language {
      case .en: "Device Name"
      case .ja: "デバイス名"
      }
    }

    public var failed: String {
      switch _language {
      case .en: "Error"
      case .ja: "エラー"
      }
    }

    public func lastSeen(time: String) -> String {
      switch _language {
      case .en: "Last seen: \(time)"
      case .ja: "最終接続: \(time)"
      }
    }

    public var localNetwork: String {
      switch _language {
      case .en: "Local Network"
      case .ja: "ローカルネットワーク"
      }
    }

    public var localNetworkMissing: String {
      switch _language {
      case .en: "Connect to Wi-Fi or Ethernet."
      case .ja: "Wi-Fi または Ethernet に接続してください。"
      }
    }

    public var mobileAccess: String {
      switch _language {
      case .en: "Mobile Access"
      case .ja: "モバイルアクセス"
      }
    }

    public var newCode: String {
      switch _language {
      case .en: "New Code"
      case .ja: "新しいコード"
      }
    }

    public var notify: String {
      switch _language {
      case .en: "Phone Notifications"
      case .ja: "スマートフォンへの通知"
      }
    }

    public func notifyAfter(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "After \(count) minute away"
        default: "After \(count) minutes away"
        }
      case .ja: "離席から \(count) 分後"
      }
    }

    public var notifyNow: String {
      switch _language {
      case .en: "Immediately"
      case .ja: "すぐに"
      }
    }

    public var notifyOff: String {
      switch _language {
      case .en: "Off"
      case .ja: "オフ"
      }
    }

    public var notifyWhen: String {
      switch _language {
      case .en: "When to Notify"
      case .ja: "通知するタイミング"
      }
    }

    public var pair: String {
      switch _language {
      case .en: "Pair Phone"
      case .ja: "スマートフォンをペアリング"
      }
    }

    public var pairCode: String {
      switch _language {
      case .en: "Pairing QR code"
      case .ja: "ペアリング用の QR コード"
      }
    }

    public var pairExpired: String {
      switch _language {
      case .en: "This code has expired."
      case .ja: "期限切れです。"
      }
    }

    public func pairExpires(time: String) -> String {
      switch _language {
      case .en: "Valid once. Expires in \(time)."
      case .ja: "1 回だけ使えます。あと \(time) で期限切れになります。"
      }
    }

    public var pairHint: String {
      switch _language {
      case .en: "Open hiramake on your phone and scan this code."
      case .ja: "スマートフォンで hiramake を開き、このコードをスキャンしてください。"
      }
    }

    public func pairedAt(time: String) -> String {
      switch _language {
      case .en: "Paired: \(time)"
      case .ja: "ペアリング: \(time)"
      }
    }

    public var pushKey: String {
      switch _language {
      case .en: "APNs Key"
      case .ja: "APNs キー"
      }
    }

    public var pushKeyAdd: String {
      switch _language {
      case .en: "Add…"
      case .ja: "追加…"
      }
    }

    public var pushKeyHint: String {
      switch _language {
      case .en: "To receive notifications while the phone app is closed, you need an APNs key (.p8) from Apple Developer."
      case .ja: "スマートフォンのアプリを閉じている間も通知を受け取るには、Apple Developer の APNs キー（.p8）が必要です。"
      }
    }

    public var pushKeyId: String {
      switch _language {
      case .en: "Key ID"
      case .ja: "キー ID"
      }
    }

    public var pushKeyUnreadable: String {
      switch _language {
      case .en: "Could not read the key file."
      case .ja: "キーファイルを読み込めませんでした。"
      }
    }

    public var pushTeamId: String {
      switch _language {
      case .en: "Team ID"
      case .ja: "チーム ID"
      }
    }

    public var ready: String {
      switch _language {
      case .en: "Ready"
      case .ja: "準備完了"
      }
    }

    public var removeMessage: String {
      switch _language {
      case .en: "You'll need to pair this device again to reconnect."
      case .ja: "もう一度接続するには、ペアリングし直す必要があります。"
      }
    }

    public func removeTitle(name: String) -> String {
      switch _language {
      case .en: "Remove \"\(name)\"?"
      case .ja: "「\(name)」を削除しますか？"
      }
    }

    public var rename: String {
      switch _language {
      case .en: "Rename"
      case .ja: "名前を変更"
      }
    }

    public var save: String {
      switch _language {
      case .en: "Save"
      case .ja: "保存"
      }
    }

    public var starting: String {
      switch _language {
      case .en: "Starting…"
      case .ja: "準備中…"
      }
    }

    public var tailscaleHint: String {
      switch _language {
      case .en: "Your phone must be on the same Tailscale network."
      case .ja: "スマートフォンも同じ Tailscale ネットワークに接続している必要があります。"
      }
    }

    public var tailscaleMissing: String {
      switch _language {
      case .en: "To connect remotely, sign in to Tailscale on this Mac and your phone."
      case .ja: "外出先から接続するには、この Mac とスマートフォンで Tailscale にサインインしてください。"
      }
    }
  }

  public struct Git: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var actions: String {
      switch _language {
      case .en: "Git actions"
      case .ja: "Git 操作"
      }
    }

    public var chooseAction: String {
      switch _language {
      case .en: "Choose Git action"
      case .ja: "Git 操作を選択"
      }
    }

    public var systemPrompt: String {
      switch _language {
      case .en: "System Prompt"
      case .ja: "システムプロンプト"
      }
    }
  }

  public struct Menu: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var about: String {
      switch _language {
      case .en: "About hiramake"
      case .ja: "hiramake について"
      }
    }

    public var checkForUpdates: String {
      switch _language {
      case .en: "Check for Updates…"
      case .ja: "アップデートを確認…"
      }
    }

    public var cut: String {
      switch _language {
      case .en: "Cut"
      case .ja: "カット"
      }
    }

    public var edit: String {
      switch _language {
      case .en: "Edit"
      case .ja: "編集"
      }
    }

    public var file: String {
      switch _language {
      case .en: "File"
      case .ja: "ファイル"
      }
    }

    public var fullScreen: String {
      switch _language {
      case .en: "Enter Full Screen"
      case .ja: "フルスクリーンにする"
      }
    }

    public var hide: String {
      switch _language {
      case .en: "Hide hiramake"
      case .ja: "hiramake を隠す"
      }
    }

    public var hideOthers: String {
      switch _language {
      case .en: "Hide Others"
      case .ja: "ほかを隠す"
      }
    }

    public var minimize: String {
      switch _language {
      case .en: "Minimize"
      case .ja: "しまう"
      }
    }

    public var onboarding: String {
      switch _language {
      case .en: "Initial Setup…"
      case .ja: "初期設定…"
      }
    }

    public var paste: String {
      switch _language {
      case .en: "Paste"
      case .ja: "ペースト"
      }
    }

    public var quit: String {
      switch _language {
      case .en: "Quit hiramake"
      case .ja: "hiramake を終了"
      }
    }

    public var redo: String {
      switch _language {
      case .en: "Redo"
      case .ja: "やり直す"
      }
    }

    public var selectAll: String {
      switch _language {
      case .en: "Select All"
      case .ja: "すべてを選択"
      }
    }

    public var settings: String {
      switch _language {
      case .en: "Settings…"
      case .ja: "設定…"
      }
    }

    public var showAll: String {
      switch _language {
      case .en: "Show All"
      case .ja: "すべてを表示"
      }
    }

    public var undo: String {
      switch _language {
      case .en: "Undo"
      case .ja: "取り消す"
      }
    }

    public var view: String {
      switch _language {
      case .en: "View"
      case .ja: "表示"
      }
    }

    public var window: String {
      switch _language {
      case .en: "Window"
      case .ja: "ウィンドウ"
      }
    }

    public var zoom: String {
      switch _language {
      case .en: "Zoom"
      case .ja: "拡大／縮小"
      }
    }
  }

  public struct ModelPicker: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var defaultModel: String {
      switch _language {
      case .en: "Default Model"
      case .ja: "デフォルトモデル"
      }
    }

    public var effort: String {
      switch _language {
      case .en: "Effort"
      case .ja: "推論レベル"
      }
    }

    public var model: String {
      switch _language {
      case .en: "Model"
      case .ja: "モデル"
      }
    }

    public var provider: String {
      switch _language {
      case .en: "Provider"
      case .ja: "プロバイダー"
      }
    }
  }

  public struct Notices: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var approval: String {
      switch _language {
      case .en: "Approval Required"
      case .ja: "承認待ち"
      }
    }

    public var approvalDescription: String {
      switch _language {
      case .en: "When an agent is waiting for tool approval."
      case .ja: "エージェントがツール実行の承認を待っているとき。"
      }
    }

    public var checksFailed: String {
      switch _language {
      case .en: "CI Failed"
      case .ja: "CI 失敗"
      }
    }

    public var checksFailedDescription: String {
      switch _language {
      case .en: "When a pull request CI check fails."
      case .ja: "プルリクエストの CI が失敗したとき。"
      }
    }

    public var checksPassed: String {
      switch _language {
      case .en: "CI Passed"
      case .ja: "CI 成功"
      }
    }

    public var checksPassedDescription: String {
      switch _language {
      case .en: "When all pull request CI checks pass."
      case .ja: "プルリクエストの CI がすべて成功したとき。"
      }
    }

    public var completed: String {
      switch _language {
      case .en: "Completed"
      case .ja: "完了"
      }
    }

    public var completedDescription: String {
      switch _language {
      case .en: "When an agent finishes responding."
      case .ja: "エージェントの応答が完了したとき。"
      }
    }

    public var failed: String {
      switch _language {
      case .en: "Error"
      case .ja: "エラー"
      }
    }

    public var failedDescription: String {
      switch _language {
      case .en: "When an agent stops with an error."
      case .ja: "エージェントの応答がエラーで停止したとき。"
      }
    }

    public var question: String {
      switch _language {
      case .en: "Question"
      case .ja: "質問"
      }
    }

    public var questionDescription: String {
      switch _language {
      case .en: "When an agent is waiting for an answer."
      case .ja: "エージェントが質問への回答を待っているとき。"
      }
    }

    public var soundNone: String {
      switch _language {
      case .en: "None"
      case .ja: "なし"
      }
    }
  }

  public struct Onboarding: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var addRepositoryDescription: String {
      switch _language {
      case .en: "Add an existing local repository."
      case .ja: "既存のローカルリポジトリを追加します。"
      }
    }

    public var agentAvailable: String {
      switch _language {
      case .en: "Available"
      case .ja: "利用可能"
      }
    }

    public var agentCheckFailed: String {
      switch _language {
      case .en: "Could not check"
      case .ja: "確認できませんでした"
      }
    }

    public var agentChecking: String {
      switch _language {
      case .en: "Checking…"
      case .ja: "確認中…"
      }
    }

    public var agentUnavailable: String {
      switch _language {
      case .en: "Unavailable"
      case .ja: "利用不可"
      }
    }

    public var agentsDescription: String {
      switch _language {
      case .en: "Uses the CLIs installed on this Mac."
      case .ja: "この Mac にインストールされている CLI を使用します。"
      }
    }

    public var agentsTitle: String {
      switch _language {
      case .en: "Providers"
      case .ja: "プロバイダー"
      }
    }

    public var appearance: String {
      switch _language {
      case .en: "Appearance"
      case .ja: "外観"
      }
    }

    public var createRepositoryDescription: String {
      switch _language {
      case .en: "Start from a new folder."
      case .ja: "新しいフォルダから始めます。"
      }
    }

    public var language: String {
      switch _language {
      case .en: "Language"
      case .ja: "言語"
      }
    }

    public var later: String {
      switch _language {
      case .en: "Later"
      case .ja: "後で"
      }
    }

    public var next: String {
      switch _language {
      case .en: "Next"
      case .ja: "次へ"
      }
    }

    public var notify: String {
      switch _language {
      case .en: "Notifications"
      case .ja: "通知"
      }
    }

    public var notifyDescription: String {
      switch _language {
      case .en: "Notify when waiting for approval or when a response finishes."
      case .ja: "承認待ちや応答完了時に通知します。"
      }
    }

    public var openApp: String {
      switch _language {
      case .en: "Open hiramake"
      case .ja: "hiramake を開く"
      }
    }

    public var readyDescription: String {
      switch _language {
      case .en: "hiramake stays in the menu bar even after you close the window."
      case .ja: "ウィンドウを閉じても、hiramake はメニューバーに常駐します。"
      }
    }

    public var readyTitle: String {
      switch _language {
      case .en: "All Set"
      case .ja: "準備ができました"
      }
    }

    public var repositoryDescription: String {
      switch _language {
      case .en: "You can add more anytime later."
      case .ja: "後からいつでも追加できます。"
      }
    }

    public var repositoryTitle: String {
      switch _language {
      case .en: "First Repository"
      case .ja: "最初のリポジトリ"
      }
    }

    public var welcomeTitle: String {
      switch _language {
      case .en: "Welcome"
      case .ja: "ようこそ"
      }
    }

    public var windowTitle: String {
      switch _language {
      case .en: "Welcome to hiramake"
      case .ja: "hiramake へようこそ"
      }
    }
  }

  public struct Phone: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var actions: String {
      switch _language {
      case .en: "More Actions"
      case .ja: "その他の操作"
      }
    }

    public var add: String {
      switch _language {
      case .en: "Add"
      case .ja: "追加"
      }
    }

    public var addFolder: String {
      switch _language {
      case .en: "Add This Folder"
      case .ja: "このフォルダを追加"
      }
    }

    public var cameraDenied: String {
      switch _language {
      case .en: "Camera access is disabled"
      case .ja: "カメラを使用できません"
      }
    }

    public var cameraDeniedHint: String {
      switch _language {
      case .en: "Allow camera access for hiramake in Settings."
      case .ja: "「設定」で hiramake のカメラへのアクセスを許可してください。"
      }
    }

    public var chooseFiles: String {
      switch _language {
      case .en: "Choose Files"
      case .ja: "ファイルを選択"
      }
    }

    public var chooseFolder: String {
      switch _language {
      case .en: "Choose Folder"
      case .ja: "フォルダを選択"
      }
    }

    public var choosePhotos: String {
      switch _language {
      case .en: "Choose Photos"
      case .ja: "写真を選択"
      }
    }

    public var codeUsed: String {
      switch _language {
      case .en: "This code has already been used or has expired. Generate a new one on your Mac."
      case .ja: "コードが使用済みか期限切れです。Mac で新しいコードを表示してください。"
      }
    }

    public var connectedTo: String {
      switch _language {
      case .en: "Connected to"
      case .ja: "接続先"
      }
    }

    public func connecting(name: String) -> String {
      switch _language {
      case .en: "Connecting to \(name)…"
      case .ja: "\(name) に接続中…"
      }
    }

    public var createHere: String {
      switch _language {
      case .en: "Create Here"
      case .ja: "ここに作成"
      }
    }

    public var done: String {
      switch _language {
      case .en: "Done"
      case .ja: "完了"
      }
    }

    public var hideKeyboard: String {
      switch _language {
      case .en: "Hide Keyboard"
      case .ja: "キーボードを閉じる"
      }
    }

    public var initGit: String {
      switch _language {
      case .en: "Initialize and Add"
      case .ja: "初期化して追加"
      }
    }

    public var invalidLink: String {
      switch _language {
      case .en: "This is not a valid pairing link."
      case .ja: "ペアリングリンクが正しくありません。"
      }
    }

    public var noFolders: String {
      switch _language {
      case .en: "No folders"
      case .ja: "フォルダはありません"
      }
    }

    public var noRepositories: String {
      switch _language {
      case .en: "No repositories yet"
      case .ja: "リポジトリがまだありません"
      }
    }

    public var notificationsDenied: String {
      switch _language {
      case .en: "Notifications are disabled"
      case .ja: "通知が許可されていません"
      }
    }

    public var openSettings: String {
      switch _language {
      case .en: "Open Settings"
      case .ja: "設定を開く"
      }
    }

    public var openTool: String {
      switch _language {
      case .en: "Open"
      case .ja: "開く"
      }
    }

    public var pairFailed: String {
      switch _language {
      case .en: "Could not pair"
      case .ja: "ペアリングできませんでした"
      }
    }

    public var pairing: String {
      switch _language {
      case .en: "Pairing…"
      case .ja: "ペアリング中…"
      }
    }

    public var parentFolder: String {
      switch _language {
      case .en: "Parent Folder"
      case .ja: "上のフォルダ"
      }
    }

    public var pasteLink: String {
      switch _language {
      case .en: "Paste Pairing Link"
      case .ja: "ペアリングリンクをペースト"
      }
    }

    public var scan: String {
      switch _language {
      case .en: "Scan QR Code"
      case .ja: "QR コードをスキャン"
      }
    }

    public var scanHint: String {
      switch _language {
      case .en: "Open Settings > Devices in hiramake on your Mac to show a code."
      case .ja: "Mac の hiramake で「設定」>「デバイス」を開き、コードを表示してください。"
      }
    }

    public var tabs: String {
      switch _language {
      case .en: "Tabs"
      case .ja: "タブ"
      }
    }

    public var takePhoto: String {
      switch _language {
      case .en: "Take Photo"
      case .ja: "写真を撮る"
      }
    }

    public var unpair: String {
      switch _language {
      case .en: "Unpair"
      case .ja: "ペアリングを解除"
      }
    }

    public var unpairConfirm: String {
      switch _language {
      case .en: "Unpair"
      case .ja: "解除"
      }
    }

    public func unpairTitle(name: String) -> String {
      switch _language {
      case .en: "Unpair from \(name)?"
      case .ja: "\(name) とのペアリングを解除しますか？"
      }
    }

    public var unpaired: String {
      switch _language {
      case .en: "This phone was unpaired"
      case .ja: "ペアリングが解除されました"
      }
    }

    public var unpairedHint: String {
      switch _language {
      case .en: "Pair again to continue."
      case .ja: "続けるには、もう一度ペアリングしてください。"
      }
    }

    public func unreachable(name: String) -> String {
      switch _language {
      case .en: "Cannot connect to \(name)"
      case .ja: "\(name) に接続できません"
      }
    }

    public var unreachableHint: String {
      switch _language {
      case .en: "Make sure hiramake is running on your Mac and both devices are on the same local or Tailscale network."
      case .ja: "Mac で hiramake が起動しており、同じローカルネットワークか Tailscale ネットワークに接続していることを確認してください。"
      }
    }

    public func waitingCount(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "\(count) waiting for approval"
        default: "\(count) waiting for approval"
        }
      case .ja: "承認待ち \(count) 件"
      }
    }
  }

  public struct Preferences: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var followUpQueue: String {
      switch _language {
      case .en: "Queue"
      case .ja: "キュー"
      }
    }

    public var followUpQueueAction: String {
      switch _language {
      case .en: "add to the queue"
      case .ja: "キューに追加する"
      }
    }

    public var followUpQueueEffect: String {
      switch _language {
      case .en: "adds to the queue"
      case .ja: "キューに追加します"
      }
    }

    public var followUpQueueTitle: String {
      switch _language {
      case .en: "queue"
      case .ja: "キューに追加"
      }
    }

    public var followUpSteer: String {
      switch _language {
      case .en: "Steer"
      case .ja: "割り込み送信"
      }
    }

    public var followUpSteerAction: String {
      switch _language {
      case .en: "steer the current response"
      case .ja: "割り込み送信する"
      }
    }

    public var followUpSteerEffect: String {
      switch _language {
      case .en: "steers the current response"
      case .ja: "応答に割り込んで送信します"
      }
    }

    public var followUpSteerTitle: String {
      switch _language {
      case .en: "steer"
      case .ja: "割り込み送信"
      }
    }

    public var themeDark: String {
      switch _language {
      case .en: "Dark"
      case .ja: "ダーク"
      }
    }

    public var themeLight: String {
      switch _language {
      case .en: "Light"
      case .ja: "ライト"
      }
    }

    public var themeSystem: String {
      switch _language {
      case .en: "System"
      case .ja: "システム"
      }
    }

    public var usageRemaining: String {
      switch _language {
      case .en: "Remaining"
      case .ja: "残り"
      }
    }

    public func usageRemainingText(percent: String) -> String {
      switch _language {
      case .en: "\(percent)% left"
      case .ja: "残り \(percent)%"
      }
    }

    public var usageUsed: String {
      switch _language {
      case .en: "Used"
      case .ja: "使用済み"
      }
    }
  }

  public struct ProjectForm: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var addAnother: String {
      switch _language {
      case .en: "Add Another Folder…"
      case .ja: "別のフォルダを追加…"
      }
    }

    public var addRepository: String {
      switch _language {
      case .en: "Add Repository…"
      case .ja: "リポジトリを追加…"
      }
    }

    public func andMore(count: Int, name: String) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "\(name) and \(count) more"
        default: "\(name) and \(count) more"
        }
      case .ja: "\(name) ほか \(count) 件"
      }
    }

    public var create: String {
      switch _language {
      case .en: "Create"
      case .ja: "作成"
      }
    }

    public var creating: String {
      switch _language {
      case .en: "Creating…"
      case .ja: "作成中…"
      }
    }

    public var goal: String {
      switch _language {
      case .en: "Goal"
      case .ja: "目標"
      }
    }

    public var goalPlaceholder: String {
      switch _language {
      case .en: "Goal (optional). With one, the lead proposes threads right away"
      case .ja: "目標（任意）。書くと、リードがすぐにスレッドを提案します"
      }
    }

    public var leadModel: String {
      switch _language {
      case .en: "Lead model"
      case .ja: "リードのモデル"
      }
    }

    public var name: String {
      switch _language {
      case .en: "Name"
      case .ja: "名前"
      }
    }

    public var namePlaceholder: String {
      switch _language {
      case .en: "Project name"
      case .ja: "プロジェクトの名前"
      }
    }

    public var pickRepository: String {
      switch _language {
      case .en: "Pick Repository"
      case .ja: "リポジトリを選ぶ"
      }
    }

    public var repositories: String {
      switch _language {
      case .en: "Repositories"
      case .ja: "対象のリポジトリ"
      }
    }
  }

  public struct Prompts: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var addedLine: String {
      switch _language {
      case .en: "Added"
      case .ja: "追加"
      }
    }

    public var addressReview: String {
      switch _language {
      case .en: "Address Review"
      case .ja: "レビューに対応"
      }
    }

    public var alwaysSent: String {
      switch _language {
      case .en: "Always sent"
      case .ja: "共通"
      }
    }

    public var appLanguage: String {
      switch _language {
      case .en: "App language"
      case .ja: "アプリの言語"
      }
    }

    public var branchName: String {
      switch _language {
      case .en: "Branch Name"
      case .ja: "ブランチ名"
      }
    }

    public var branchNameAnswer: String {
      switch _language {
      case .en: "The last line of the reply becomes the branch name, unless it is over 60 characters"
      case .ja: "返答の最後の行がブランチ名になります。60 文字を超えると使われません"
      }
    }

    public var branchNameDescription: String {
      switch _language {
      case .en: "Used for worktree branches."
      case .ja: "Worktree のブランチに付けられます。"
      }
    }

    public func builtIn(language: String) -> String {
      switch _language {
      case .en: "Built-in (\(language))"
      case .ja: "組み込み（\(language)）"
      }
    }

    public var changed: String {
      switch _language {
      case .en: "Changed"
      case .ja: "変更あり"
      }
    }

    public var choiceLabel: String {
      switch _language {
      case .en: "Prompt language"
      case .ja: "プロンプトの言語"
      }
    }

    public var commit: String {
      switch _language {
      case .en: "Commit"
      case .ja: "コミット"
      }
    }

    public var commitAndPush: String {
      switch _language {
      case .en: "Commit and Push"
      case .ja: "コミットしてプッシュ"
      }
    }

    public var compare: String {
      switch _language {
      case .en: "Compare"
      case .ja: "比較"
      }
    }

    public var compareUnavailable: String {
      switch _language {
      case .en: "Edit the prompt to compare it with the built-in one"
      case .ja: "編集すると、組み込みのプロンプトと比較できます"
      }
    }

    public var createPullRequest: String {
      switch _language {
      case .en: "Create PR"
      case .ja: "PR を作成"
      }
    }

    public var custom: String {
      switch _language {
      case .en: "Custom"
      case .ja: "カスタム"
      }
    }

    public var edit: String {
      switch _language {
      case .en: "Edit"
      case .ja: "編集"
      }
    }

    public var finish: String {
      switch _language {
      case .en: "Finish"
      case .ja: "仕上げ"
      }
    }

    public var finishNoPush: String {
      switch _language {
      case .en: "Don't push"
      case .ja: "プッシュしない"
      }
    }

    public var finishNoPushDescription: String {
      switch _language {
      case .en: "When there is no remote or no base branch, such as during a rebase"
      case .ja: "リモートがないとき、またはリベースの途中などベースブランチがないとき"
      }
    }

    public var finishPush: String {
      switch _language {
      case .en: "Push"
      case .ja: "プッシュする"
      }
    }

    public var finishPushDescription: String {
      switch _language {
      case .en: "When the branch has a push remote"
      case .ja: "ブランチにプッシュ先があるとき"
      }
    }

    public var fixChecks: String {
      switch _language {
      case .en: "Fix CI Failures"
      case .ja: "CI の失敗を修正"
      }
    }

    public var followsLanguage: String {
      switch _language {
      case .en: "Follows the app language"
      case .ja: "アプリの言語に合わせています"
      }
    }

    public var generatedSection: String {
      switch _language {
      case .en: "Auto-Naming"
      case .ja: "自動生成"
      }
    }

    public var gitSection: String {
      switch _language {
      case .en: "Git Actions"
      case .ja: "Git 操作"
      }
    }

    public func insertVariable(name: String) -> String {
      switch _language {
      case .en: "Insert \(name)"
      case .ja: "\(name) を挿入"
      }
    }

    public var listDescription: String {
      switch _language {
      case .en: "Prompts you haven't changed follow the app language."
      case .ja: "変更していないプロンプトは、アプリの言語に合わせて切り替わります。"
      }
    }

    public var mode: String {
      switch _language {
      case .en: "View"
      case .ja: "表示"
      }
    }

    public var nothingSent: String {
      switch _language {
      case .en: "Nothing is sent"
      case .ja: "何も送りません"
      }
    }

    public var oneIsSent: String {
      switch _language {
      case .en: "Only the one that applies is sent"
      case .ja: "状況に合う 1 つだけを送ります"
      }
    }

    public var prepare: String {
      switch _language {
      case .en: "Preparation"
      case .ja: "準備"
      }
    }

    public var prepareConflicted: String {
      switch _language {
      case .en: "Already conflicted"
      case .ja: "すでに競合中"
      }
    }

    public var prepareConflictedDescription: String {
      switch _language {
      case .en: "When there are conflicts already"
      case .ja: "すでに競合が起きているとき"
      }
    }

    public var prepareLocalMerge: String {
      switch _language {
      case .en: "Merging the base (no remote)"
      case .ja: "これから取り込む（リモートなし）"
      }
    }

    public var prepareLocalMergeDescription: String {
      switch _language {
      case .en: "When there is no remote and only the local base branch is merged in"
      case .ja: "リモートがなく、ローカルのベースブランチだけを取り込むとき"
      }
    }

    public var prepareMerge: String {
      switch _language {
      case .en: "Merging the base"
      case .ja: "これから取り込む"
      }
    }

    public var prepareMergeDescription: String {
      switch _language {
      case .en: "When there are no conflicts yet and the base branch is merged in first"
      case .ja: "まだ競合がなく、ベースブランチを取り込むところから始めるとき"
      }
    }

    public var removedLine: String {
      switch _language {
      case .en: "Removed"
      case .ja: "削除"
      }
    }

    public func requestMissing(name: String) -> String {
      switch _language {
      case .en: "Without \(name), the model can't see the request"
      case .ja: "\(name) がないと、依頼の内容が伝わりません"
      }
    }

    public var reset: String {
      switch _language {
      case .en: "Reset"
      case .ja: "リセット"
      }
    }

    public var resetConfirm: String {
      switch _language {
      case .en: "Reset to default?"
      case .ja: "デフォルトに戻しますか？"
      }
    }

    public var resetConfirmDescription: String {
      switch _language {
      case .en: "Your edits will be deleted."
      case .ja: "編集した内容は削除されます。"
      }
    }

    public var resetDescription: String {
      switch _language {
      case .en: "Reset to default"
      case .ja: "デフォルトに戻す"
      }
    }

    public var resolveConflicts: String {
      switch _language {
      case .en: "Resolve Conflicts"
      case .ja: "競合を解決"
      }
    }

    public var sameAsBuiltIn: String {
      switch _language {
      case .en: "Same as the built-in prompt"
      case .ja: "組み込みのプロンプトと同じです"
      }
    }

    public var staysInLanguage: String {
      switch _language {
      case .en: "Always in this language"
      case .ja: "この言語に固定しています"
      }
    }

    public var threadTitle: String {
      switch _language {
      case .en: "Thread Title"
      case .ja: "スレッドのタイトル"
      }
    }

    public var threadTitleAnswer: String {
      switch _language {
      case .en: "The last line of the reply becomes the title, unless it is over 60 characters"
      case .ja: "返答の最後の行がタイトルになります。60 文字を超えると使われません"
      }
    }

    public var threadTitleDescription: String {
      switch _language {
      case .en: "Shown in tabs, history, and the sidebar."
      case .ja: "タブ、履歴、サイドバーに表示されます。"
      }
    }

    public func unchangedLines(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "\(count) unchanged line"
        default: "\(count) unchanged lines"
        }
      case .ja: "変更のない \(count) 行"
      }
    }

    public var variableBase: String {
      switch _language {
      case .en: "Base branch"
      case .ja: "ベースブランチ"
      }
    }

    public var variableBranch: String {
      switch _language {
      case .en: "Current branch"
      case .ja: "現在のブランチ"
      }
    }

    public var variablePullRequest: String {
      switch _language {
      case .en: "PR URL"
      case .ja: "PR の URL"
      }
    }

    public var variableRemote: String {
      switch _language {
      case .en: "Push remote"
      case .ja: "プッシュ先のリモート"
      }
    }

    public var variableRequest: String {
      switch _language {
      case .en: "First message"
      case .ja: "最初のメッセージ"
      }
    }

    public var variables: String {
      switch _language {
      case .en: "Variables"
      case .ja: "変数"
      }
    }
  }

  public struct Repository: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var addExisting: String {
      switch _language {
      case .en: "Add Existing Folder…"
      case .ja: "既存のフォルダを追加…"
      }
    }

    public func confirmInitGitDetail(outerNote: String) -> String {
      switch _language {
      case .en: "Only Git repositories can be added. Initializing creates one empty commit and leaves existing files untouched and uncommitted.\(outerNote)"
      case .ja: "追加するには Git リポジトリである必要があります。空のコミットを 1 つ作成しますが、フォルダ内のファイルは変更されず、未コミットのまま残ります。\(outerNote)"
      }
    }

    public func confirmInitGitOuterNote(outerRepository: String) -> String {
      switch _language {
      case .en: "\nThis folder is inside another Git repository (\(outerRepository)). Continuing will create an independent Git repository inside it."
      case .ja: "\nこのフォルダは別の Git リポジトリ（\(outerRepository)）の中にあります。このまま進めると、その中に独立した Git リポジトリが作成されます。"
      }
    }

    public func confirmInitGitTitle(name: String) -> String {
      switch _language {
      case .en: "Initialize \"\(name)\" as a Git repository?"
      case .ja: "「\(name)」を Git リポジトリとして初期化しますか？"
      }
    }

    public var create: String {
      switch _language {
      case .en: "Create Repository…"
      case .ja: "リポジトリを作成…"
      }
    }

    public var createDialogMessage: String {
      switch _language {
      case .en: "Choose a name and location for the repository"
      case .ja: "リポジトリの名前と作成場所を指定してください"
      }
    }

    public var createDialogNameLabel: String {
      switch _language {
      case .en: "Repository Name:"
      case .ja: "リポジトリ名:"
      }
    }

    public var createDialogPrompt: String {
      switch _language {
      case .en: "Create"
      case .ja: "作成"
      }
    }

    public var createDialogTitle: String {
      switch _language {
      case .en: "Create Repository"
      case .ja: "リポジトリを作成"
      }
    }

    public func errorFolderExists(cwd: String) -> String {
      switch _language {
      case .en: "A folder or file with this name already exists. Choose another name or use \"Add Existing Folder\" (\(cwd))"
      case .ja: "同じ名前のフォルダまたはファイルがすでに存在します。別の名前を指定するか、「既存のフォルダを追加」から追加してください (\(cwd))"
      }
    }

    public func errorInvalidPath(cwd: String) -> String {
      switch _language {
      case .en: "Invalid repository folder (\(cwd))"
      case .ja: "無効なリポジトリフォルダです (\(cwd))"
      }
    }

    public func errorNeedsGit(cwd: String) -> String {
      switch _language {
      case .en: "Not a Git repository (\(cwd))"
      case .ja: "Git リポジトリではありません (\(cwd))"
      }
    }

    public func errorSetupFailed(message: String) -> String {
      switch _language {
      case .en: "Could not add repository: \(message)"
      case .ja: "リポジトリを追加できませんでした: \(message)"
      }
    }

    public var pickFolderMessage: String {
      switch _language {
      case .en: "Choose a folder"
      case .ja: "フォルダを選択してください"
      }
    }

    public var pickFolderPrompt: String {
      switch _language {
      case .en: "Choose"
      case .ja: "選択"
      }
    }
  }

  public struct RepositoryIcon: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var chooseImage: String {
      switch _language {
      case .en: "Choose Image…"
      case .ja: "画像を選択…"
      }
    }

    public var emoji: String {
      switch _language {
      case .en: "Emoji"
      case .ja: "絵文字"
      }
    }

    public var emojiPrompt: String {
      switch _language {
      case .en: "Enter emoji"
      case .ja: "絵文字を入力"
      }
    }

    public var loadFailed: String {
      switch _language {
      case .en: "Could not load this image."
      case .ja: "この画像は読み込めませんでした。"
      }
    }

    public var picker: String {
      switch _language {
      case .en: "Browse…"
      case .ja: "選択…"
      }
    }

    public var pickerHelp: String {
      switch _language {
      case .en: "Emoji & Symbols"
      case .ja: "絵文字と記号"
      }
    }

    public var reset: String {
      switch _language {
      case .en: "Reset to Folder"
      case .ja: "フォルダアイコンに戻す"
      }
    }
  }

  public struct Resources: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var agentIdle: String {
      switch _language {
      case .en: "Idle"
      case .ja: "待機中"
      }
    }

    public var agentRunning: String {
      switch _language {
      case .en: "Responding"
      case .ja: "応答中"
      }
    }

    public var agentStopped: String {
      switch _language {
      case .en: "Background processes"
      case .ja: "残存プロセス"
      }
    }

    public var appSelf: String {
      switch _language {
      case .en: "hiramake"
      case .ja: "hiramake 本体"
      }
    }

    public var appSelfDetail: String {
      switch _language {
      case .en: "App, server, and web rendering"
      case .ja: "アプリ、サーバー、Web レンダリング"
      }
    }

    public var appServer: String {
      switch _language {
      case .en: "Server"
      case .ja: "サーバー"
      }
    }

    public var appWindow: String {
      switch _language {
      case .en: "App"
      case .ja: "アプリ"
      }
    }

    public var axisSeries: String {
      switch _language {
      case .en: "Target"
      case .ja: "対象"
      }
    }

    public var axisTime: String {
      switch _language {
      case .en: "Time"
      case .ja: "時刻"
      }
    }

    public func chartLabel(metric: String) -> String {
      switch _language {
      case .en: "\(metric) over the last 5 minutes"
      case .ja: "過去5分の\(metric)"
      }
    }

    public var colName: String {
      switch _language {
      case .en: "Name"
      case .ja: "名前"
      }
    }

    public var confirmStopAgentBody: String {
      switch _language {
      case .en: "Processes started by the agent will also terminate. Sending another message will resume where it left off."
      case .ja: "エージェントが起動したプロセスも終了します。次にメッセージを送ると、続きから再開します。"
      }
    }

    public var confirmStopAgentRunningBody: String {
      switch _language {
      case .en: "The current response will be interrupted. Processes started by the agent will also terminate. Sending another message will resume where it left off."
      case .ja: "応答は中断されます。エージェントが起動したプロセスも終了します。次にメッセージを送ると、続きから再開します。"
      }
    }

    public func confirmStopAgentTitle(label: String) -> String {
      switch _language {
      case .en: "Stop agent for \"\(label)\"?"
      case .ja: "「\(label)」のエージェントを停止しますか？"
      }
    }

    public var confirmStopTerminalBody: String {
      switch _language {
      case .en: "Commands running inside will also terminate."
      case .ja: "実行中のコマンドも終了します。"
      }
    }

    public func confirmStopTerminalTitle(label: String) -> String {
      switch _language {
      case .en: "Stop \"\(label)\"?"
      case .ja: "「\(label)」を停止しますか？"
      }
    }

    public var confirmTerminateBody: String {
      switch _language {
      case .en: "Child processes will also terminate. Unsaved work may be lost."
      case .ja: "子プロセスも終了します。保存されていない作業内容は失われる可能性があります。"
      }
    }

    public func confirmTerminateTitle(label: String) -> String {
      switch _language {
      case .en: "Terminate \"\(label)\"?"
      case .ja: "「\(label)」を終了しますか？"
      }
    }

    public func cores(cores: String) -> String {
      switch _language {
      case .en: "\(cores) cores"
      case .ja: "\(cores) コア分"
      }
    }

    public var cpuHelp: String {
      switch _language {
      case .en: "100% equals one full CPU core"
      case .ja: "100% = CPU 1 コア分"
      }
    }

    public var fiveMinAgo: String {
      switch _language {
      case .en: "5m ago"
      case .ja: "5分前"
      }
    }

    public var gpuProcess: String {
      switch _language {
      case .en: "GPU Rendering"
      case .ja: "GPU 描画"
      }
    }

    public var loadFailed: String {
      switch _language {
      case .en: "Could not load resource usage"
      case .ja: "リソースの使用状況を取得できませんでした"
      }
    }

    public var loading: String {
      switch _language {
      case .en: "Loading resource usage…"
      case .ja: "リソースの使用状況を取得中…"
      }
    }

    public var memory: String {
      switch _language {
      case .en: "Memory"
      case .ja: "メモリ"
      }
    }

    public var memoryHelp: String {
      switch _language {
      case .en: "Matches \"Memory\" in Activity Monitor"
      case .ja: "アクティビティモニタの「メモリ」と同じ値です"
      }
    }

    public func minutesAgo(minutes: String) -> String {
      switch _language {
      case .en: "\(minutes)m ago"
      case .ja: "\(minutes)分前"
      }
    }

    public func minutesSecondsAgo(minutes: String, seconds: String) -> String {
      switch _language {
      case .en: "\(minutes)m \(seconds)s ago"
      case .ja: "\(minutes)分\(seconds)秒前"
      }
    }

    public var networking: String {
      switch _language {
      case .en: "Networking"
      case .ja: "ネットワーク"
      }
    }

    public var now: String {
      switch _language {
      case .en: "Now"
      case .ja: "現在"
      }
    }

    public var otherProcesses: String {
      switch _language {
      case .en: "Other Processes"
      case .ja: "その他のプロセス"
      }
    }

    public var otherWorktrees: String {
      switch _language {
      case .en: "Other Worktrees"
      case .ja: "その他の Worktree"
      }
    }

    public func secondsAgo(seconds: String) -> String {
      switch _language {
      case .en: "\(seconds)s ago"
      case .ja: "\(seconds)秒前"
      }
    }

    public var selected: String {
      switch _language {
      case .en: "Selected"
      case .ja: "選択中"
      }
    }

    public func sortHelp(tip: String) -> String {
      switch _language {
      case .en: "\(tip). Click to sort descending"
      case .ja: "\(tip)。クリックして降順で並べ替え"
      }
    }

    public func sortLabel(metric: String) -> String {
      switch _language {
      case .en: "Sort by \(metric) descending"
      case .ja: "\(metric)の降順で並べ替え"
      }
    }

    public func stopRowLabel(action: String, label: String) -> String {
      switch _language {
      case .en: "\(action) \(label)"
      case .ja: "\(label)を\(action)"
      }
    }

    public var terminate: String {
      switch _language {
      case .en: "Terminate"
      case .ja: "終了"
      }
    }

    public var terminateFailed: String {
      switch _language {
      case .en: "Could not terminate"
      case .ja: "終了できませんでした"
      }
    }

    public var total: String {
      switch _language {
      case .en: "Total"
      case .ja: "全体"
      }
    }

    public var unavailableHelp: String {
      switch _language {
      case .en: "Unavailable (e.g., process owned by another user)"
      case .ja: "取得できません（別のユーザーのプロセスなど）"
      }
    }

    public var usageUnknown: String {
      switch _language {
      case .en: "Usage unknown"
      case .ja: "使用量は不明"
      }
    }

    public var waitingForExit: String {
      switch _language {
      case .en: "Waiting to terminate…"
      case .ja: "終了を待っています…"
      }
    }

    public var webContent: String {
      switch _language {
      case .en: "Web Content"
      case .ja: "Web コンテンツ"
      }
    }

    public var windowTitle: String {
      switch _language {
      case .en: "Resources"
      case .ja: "リソース"
      }
    }
  }

  public struct Server: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public func exitCode(code: String) -> String {
      switch _language {
      case .en: "Exit code \(code)"
      case .ja: "終了コード \(code)"
      }
    }

    public var terminatedBySignal: String {
      switch _language {
      case .en: "Terminated by signal"
      case .ja: "シグナルで終了しました"
      }
    }
  }

  public struct Settings: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var agentsAutoResumeOnUsageReset: String {
      switch _language {
      case .en: "Auto-resume on usage reset"
      case .ja: "使用量リセット時に自動再開"
      }
    }

    public var agentsAutoResumeOnUsageResetDescription: String {
      switch _language {
      case .en: "Automatically resumes threads and projects paused by a provider usage limit once the limit resets."
      case .ja: "プロバイダの使用量上限で中断したスレッドやプロジェクトを、上限のリセット時刻に自動で再開します。"
      }
    }

    public var agentsChecking: String {
      switch _language {
      case .en: "Checking…"
      case .ja: "確認中…"
      }
    }

    public var agentsCliVersion: String {
      switch _language {
      case .en: "CLI Version"
      case .ja: "CLI のバージョン"
      }
    }

    public var agentsDefaultModel: String {
      switch _language {
      case .en: "Default Model"
      case .ja: "デフォルトモデル"
      }
    }

    public var agentsDeselectAll: String {
      switch _language {
      case .en: "Deselect All"
      case .ja: "すべて解除"
      }
    }

    public var agentsModelsList: String {
      switch _language {
      case .en: "Models & Permission Modes"
      case .ja: "モデルと権限モードの一覧"
      }
    }

    public var agentsModelsListDescription: String {
      switch _language {
      case .en: "Reload available models and permission modes from each provider."
      case .ja: "各プロバイダーで利用可能なモデルと権限モードを再読み込みします。"
      }
    }

    public var agentsNamingModel: String {
      switch _language {
      case .en: "Naming Model"
      case .ja: "自動命名モデル"
      }
    }

    public var agentsNamingModelDescription: String {
      switch _language {
      case .en: "Automatically names thread titles and worktree branches from your first prompt. Titles appear in tabs and history, and the first title in a worktree also appears in the sidebar."
      case .ja: "最初のプロンプトからスレッドのタイトルと Worktree のブランチ名を自動生成します。タイトルはタブと履歴に表示され、Worktree で最初に生成されたタイトルはサイドバーにも表示されます。"
      }
    }

    public var agentsNoModels: String {
      switch _language {
      case .en: "No models available"
      case .ja: "利用可能なモデルがありません"
      }
    }

    public var agentsNoneSelectedDescription: String {
      switch _language {
      case .en: "None selected; the provider's default will be used."
      case .ja: "未選択のため、プロバイダーのデフォルトが使用されます。"
      }
    }

    public var agentsPermissionMode: String {
      switch _language {
      case .en: "Permission Mode"
      case .ja: "権限モード"
      }
    }

    public func agentsProviderDefaultModel(provider: String) -> String {
      switch _language {
      case .en: "\(provider) Default Model"
      case .ja: "\(provider) のデフォルトモデル"
      }
    }

    public func agentsProviderPermissionMode(provider: String) -> String {
      switch _language {
      case .en: "\(provider) Permission Mode"
      case .ja: "\(provider) の権限モード"
      }
    }

    public var agentsRefreshing: String {
      switch _language {
      case .en: "Refreshing…"
      case .ja: "更新中…"
      }
    }

    public var agentsSameAsThread: String {
      switch _language {
      case .en: "Same as thread"
      case .ja: "スレッドと同じ"
      }
    }

    public var agentsSelectAll: String {
      switch _language {
      case .en: "Select All"
      case .ja: "すべて選択"
      }
    }

    public func agentsSelectedCount(selected: String, total: String) -> String {
      switch _language {
      case .en: "\(selected) / \(total)"
      case .ja: "\(selected) / \(total) 件"
      }
    }

    public var agentsUpdate: String {
      switch _language {
      case .en: "Update"
      case .ja: "アップデート"
      }
    }

    public func agentsUpdateCliLabel(provider: String) -> String {
      switch _language {
      case .en: "Update \(provider) CLI"
      case .ja: "\(provider) の CLI をアップデート"
      }
    }

    public var agentsUpdating: String {
      switch _language {
      case .en: "Updating…"
      case .ja: "アップデート中…"
      }
    }

    public var agentsVisibleModels: String {
      switch _language {
      case .en: "Models Shown in Composer"
      case .ja: "入力欄に表示するモデル"
      }
    }

    public var back: String {
      switch _language {
      case .en: "Back"
      case .ja: "戻る"
      }
    }

    public var categoryAgents: String {
      switch _language {
      case .en: "Providers"
      case .ja: "プロバイダー"
      }
    }

    public var categoryDevices: String {
      switch _language {
      case .en: "Devices"
      case .ja: "デバイス"
      }
    }

    public var categoryGeneral: String {
      switch _language {
      case .en: "General"
      case .ja: "一般"
      }
    }

    public var categoryGit: String {
      switch _language {
      case .en: "Git"
      case .ja: "Git"
      }
    }

    public var categoryMcp: String {
      switch _language {
      case .en: "MCP"
      case .ja: "MCP"
      }
    }

    public var categoryNotifications: String {
      switch _language {
      case .en: "Notifications"
      case .ja: "通知"
      }
    }

    public var categoryPrompts: String {
      switch _language {
      case .en: "Prompts"
      case .ja: "プロンプト"
      }
    }

    public var categoryRepositories: String {
      switch _language {
      case .en: "Repositories"
      case .ja: "リポジトリ"
      }
    }

    public var categoryShortcuts: String {
      switch _language {
      case .en: "Shortcuts"
      case .ja: "ショートカット"
      }
    }

    public var categoryWorktree: String {
      switch _language {
      case .en: "Worktree"
      case .ja: "Worktree"
      }
    }

    public var connecting: String {
      switch _language {
      case .en: "Connecting to server…"
      case .ja: "サーバーに接続しています…"
      }
    }

    public var forward: String {
      switch _language {
      case .en: "Forward"
      case .ja: "進む"
      }
    }

    public var generalAppearance: String {
      switch _language {
      case .en: "Appearance"
      case .ja: "外観"
      }
    }

    public var generalBehavior: String {
      switch _language {
      case .en: "Behavior"
      case .ja: "動作"
      }
    }

    public var generalFollowUp: String {
      switch _language {
      case .en: "Send While Responding"
      case .ja: "応答中の送信"
      }
    }

    public func generalFollowUpDescription(effect: String, otherAction: String, sendKey: String) -> String {
      switch _language {
      case .en: "Pressing \(sendKey) while an agent is responding \(effect). Press Tab to \(otherAction)."
      case .ja: "エージェントの応答中に \(sendKey) を押すと、\(effect)。\(otherAction)には Tab を押します。"
      }
    }

    public var generalLanguage: String {
      switch _language {
      case .en: "Language"
      case .ja: "言語"
      }
    }

    public var generalLanguageDescription: String {
      switch _language {
      case .en: "Display language for menus, settings, and UI. Prompts you haven't changed follow it too."
      case .ja: "メニュー、設定、画面表示に使う言語です。変更していないプロンプトもこの言語になります。"
      }
    }

    public var generalSendKey: String {
      switch _language {
      case .en: "Send Key"
      case .ja: "送信キー"
      }
    }

    public func generalSendKeyDescription(lineBreak: String) -> String {
      switch _language {
      case .en: "Key used to send messages. Use \(lineBreak) for a new line."
      case .ja: "メッセージの送信に使うキーです。改行は \(lineBreak) です。"
      }
    }

    public var generalTheme: String {
      switch _language {
      case .en: "Theme"
      case .ja: "テーマ"
      }
    }

    public var generalUsageDescription: String {
      switch _language {
      case .en: "Show used or remaining percentage of your plan limits below the composer and under Usage in the sidebar."
      case .ja: "入力欄の下とサイドバーの「使用量」に、プランの上限に対する使用済みまたは残りの割合を表示します。"
      }
    }

    public var generalUsageDisplay: String {
      switch _language {
      case .en: "Usage Display"
      case .ja: "使用量の表示"
      }
    }

    public var gitBranchPrefix: String {
      switch _language {
      case .en: "Branch Prefix"
      case .ja: "ブランチ名のプレフィックス"
      }
    }

    public var gitBranchPrefixDescription: String {
      switch _language {
      case .en: "Prepended to auto-generated branch names. For example, \"hiramake\" produces hiramake/feat/export-csv."
      case .ja: "自動生成されるブランチ名の先頭に付与します。たとえば「hiramake」を指定すると hiramake/feat/export-csv になります。"
      }
    }

    public var gitBranchPrefixNone: String {
      switch _language {
      case .en: "None"
      case .ja: "なし"
      }
    }

    public var gitBranchSection: String {
      switch _language {
      case .en: "Branches"
      case .ja: "ブランチ"
      }
    }

    public var gitCoAuthor: String {
      switch _language {
      case .en: "Include hiramake as Co-Author"
      case .ja: "Co-Author に hiramake を含める"
      }
    }

    public var gitCoAuthorDescription: String {
      switch _language {
      case .en: "Adds a hiramake Co-Authored-By line to agent commits. When off, the agent's own name is omitted too. Applies to new threads."
      case .ja: "エージェントのコミットメッセージに hiramake の Co-Authored-By 行を追加します。オフの場合、エージェント自身の名前も記載されません。新しいスレッドから適用されます。"
      }
    }

    public var gitCommitSection: String {
      switch _language {
      case .en: "Commits"
      case .ja: "コミット"
      }
    }

    public var gitMainWorktreeSection: String {
      switch _language {
      case .en: "Main Worktree"
      case .ja: "メイン Worktree"
      }
    }

    public var gitPullMainWorktree: String {
      switch _language {
      case .en: "Auto-pull remote changes"
      case .ja: "リモートの変更を自動プル"
      }
    }

    public var gitPullMainWorktreeDescription: String {
      switch _language {
      case .en: "Fast-forwards the branch checked out in each repository's main worktree on launch, every 5 minutes, and when returning to the window. Skipped if there are local commits or uncommitted changes."
      case .ja: "起動時、5 分ごと、およびウィンドウ復帰時に、各リポジトリのメイン Worktree でチェックアウト中のブランチをリモートに合わせて fast-forward で更新します。ローカルコミットや未コミットの変更がある場合はスキップされます。"
      }
    }

    public var loadFailed: String {
      switch _language {
      case .en: "Could not load settings"
      case .ja: "設定を読み込めませんでした"
      }
    }

    public var mcpAppsDescription: String {
      switch _language {
      case .en: "Allow agents in other apps on this Mac to control hiramake threads and worktrees via MCP. Restart apps that are already open to use it there."
      case .ja: "この Mac のほかのアプリのエージェントから、MCP 経由で hiramake のスレッドや Worktree を操作できるようにします。起動中のアプリは、そのアプリを再起動すると使えるようになります。"
      }
    }

    public var mcpAppsHeading: String {
      switch _language {
      case .en: "Use from Other Apps"
      case .ja: "ほかのアプリから使用"
      }
    }

    public var mcpConnect: String {
      switch _language {
      case .en: "Connect"
      case .ja: "接続"
      }
    }

    public func mcpConnectLabel(app: String) -> String {
      switch _language {
      case .en: "Connect \(app)"
      case .ja: "\(app) を接続"
      }
    }

    public var mcpConnectedJustUsed: String {
      switch _language {
      case .en: "Connected · Used just now"
      case .ja: "接続済み・たった今使用"
      }
    }

    public var mcpConnectedUnused: String {
      switch _language {
      case .en: "Connected · Unused"
      case .ja: "接続済み・未使用"
      }
    }

    public func mcpConnectedUsed(time: String) -> String {
      switch _language {
      case .en: "Connected · Used \(time)"
      case .ja: "接続済み・\(time)に使用"
      }
    }

    public var mcpCopied: String {
      switch _language {
      case .en: "Copied"
      case .ja: "コピーしました"
      }
    }

    public var mcpCopyCommand: String {
      switch _language {
      case .en: "Copy Command"
      case .ja: "コマンドをコピー"
      }
    }

    public var mcpDisconnect: String {
      switch _language {
      case .en: "Disconnect"
      case .ja: "解除"
      }
    }

    public func mcpDisconnectLabel(app: String) -> String {
      switch _language {
      case .en: "Disconnect \(app)"
      case .ja: "\(app) の接続を解除"
      }
    }

    public var mcpModeAcceptEdits: String {
      switch _language {
      case .en: "Allow Edits"
      case .ja: "編集を許可"
      }
    }

    public var mcpModeAcceptEditsDescription: String {
      switch _language {
      case .en: "Runs file edits without confirmation and asks for approval for commands and other operations."
      case .ja: "ファイルの編集は確認なしで実行し、コマンド実行などは承認を求めます。"
      }
    }

    public var mcpModeAuto: String {
      switch _language {
      case .en: "Auto"
      case .ja: "自動"
      }
    }

    public var mcpModeAutoDescription: String {
      switch _language {
      case .en: "Runs most operations without confirmation and asks for approval only when needed."
      case .ja: "多くの操作を確認なしで実行し、必要な場合のみ承認を求めます。"
      }
    }

    public var mcpModeBypass: String {
      switch _language {
      case .en: "Allow All"
      case .ja: "すべて許可"
      }
    }

    public var mcpModeBypassDescription: String {
      switch _language {
      case .en: "Runs all operations without asking for approval."
      case .ja: "承認を求めず、すべての操作を実行します。"
      }
    }

    public var mcpNotConnected: String {
      switch _language {
      case .en: "Not connected"
      case .ja: "未接続"
      }
    }

    public var mcpOtherApps: String {
      switch _language {
      case .en: "Other Apps"
      case .ja: "その他のアプリ"
      }
    }

    public var mcpOtherAppsDescription: String {
      switch _language {
      case .en: "Copy the command and add it to the app's MCP settings."
      case .ja: "コマンドをコピーして、アプリの MCP 設定に追加してください。"
      }
    }

    public var mcpPermissionMode: String {
      switch _language {
      case .en: "Permission Mode"
      case .ja: "権限モード"
      }
    }

    public var mcpThreadsHeading: String {
      switch _language {
      case .en: "Threads Started via MCP"
      case .ja: "MCP 経由で開始したスレッド"
      }
    }

    public var noMatchingSettings: String {
      switch _language {
      case .en: "No matching settings"
      case .ja: "一致する設定がありません"
      }
    }

    public var notificationsBackgroundHint: String {
      switch _language {
      case .en: "Only delivered when the hiramake window is not focused."
      case .ja: "hiramake のウィンドウが非アクティブな場合のみ通知されます。"
      }
    }

    public var notificationsDeniedDescription: String {
      switch _language {
      case .en: "Allow notifications for hiramake in macOS System Settings."
      case .ja: "macOS のシステム設定で hiramake の通知を許可してください。"
      }
    }

    public var notificationsDeniedTitle: String {
      switch _language {
      case .en: "Notifications are disabled"
      case .ja: "通知が許可されていません"
      }
    }

    public var notificationsOpenSystemSettings: String {
      switch _language {
      case .en: "Open System Settings"
      case .ja: "システム設定を開く"
      }
    }

    public var notificationsPlay: String {
      switch _language {
      case .en: "Play"
      case .ja: "再生"
      }
    }

    public func notificationsPlaySound(title: String) -> String {
      switch _language {
      case .en: "Play \(title)"
      case .ja: "\(title)を再生"
      }
    }

    public var notificationsPullRequestHeading: String {
      switch _language {
      case .en: "Pull Request Notifications"
      case .ja: "プルリクエストの通知"
      }
    }

    public func notificationsSoundLabel(kind: String) -> String {
      switch _language {
      case .en: "\(kind) sound"
      case .ja: "\(kind)のサウンド"
      }
    }

    public var notificationsThreadHeading: String {
      switch _language {
      case .en: "Thread Notifications"
      case .ja: "スレッドの通知"
      }
    }

    public var repositoriesAddRun: String {
      switch _language {
      case .en: "Add Run Command"
      case .ja: "実行コマンドを追加"
      }
    }

    public var repositoriesDeleteRun: String {
      switch _language {
      case .en: "Delete run command"
      case .ja: "実行コマンドを削除"
      }
    }

    public var repositoriesEmptyDescription: String {
      switch _language {
      case .en: "Add a repository from the main window's sidebar to configure setup, run, and cleanup commands for its worktrees."
      case .ja: "メインウィンドウのサイドバーからリポジトリを追加すると、Worktree のセットアップ・実行・クリーンアップのコマンドをここで設定できます。"
      }
    }

    public var repositoriesEmptyTitle: String {
      switch _language {
      case .en: "No repositories yet"
      case .ja: "リポジトリがまだありません"
      }
    }

    public var repositoriesRunCommandLabel: String {
      switch _language {
      case .en: "Run command"
      case .ja: "実行コマンド"
      }
    }

    public var repositoriesRunCommands: String {
      switch _language {
      case .en: "Run Commands"
      case .ja: "実行コマンド"
      }
    }

    public var repositoriesRunDescription: String {
      switch _language {
      case .en: "For starting dev servers and similar tasks. Add as many as you like and start or stop each from the toolbar's Run button. Output appears in the Run tab."
      case .ja: "開発サーバーの起動などに使います。いくつでも設定でき、ツールバーの実行ボタンで 1 つずつ開始・停止します。出力は「実行」タブに表示されます。"
      }
    }

    public var repositoriesRunNameLabel: String {
      switch _language {
      case .en: "Run command name"
      case .ja: "実行コマンドの名前"
      }
    }

    public var repositoriesRunNamePrompt: String {
      switch _language {
      case .en: "Name (optional; defaults to command)"
      case .ja: "名前（省略するとコマンドを表示）"
      }
    }

    public var repositoriesSetupCommand: String {
      switch _language {
      case .en: "Setup Command"
      case .ja: "セットアップコマンド"
      }
    }

    public var repositoriesSetupDescription: String {
      switch _language {
      case .en: "Runs in the folder right after a worktree is created. Environment variables HIRAMAKE_REPO_DIR, HIRAMAKE_WORKTREE_DIR, and HIRAMAKE_WORKTREE_BRANCH are available in all commands."
      case .ja: "Worktree を作成した直後に、そのフォルダで実行します。環境変数 HIRAMAKE_REPO_DIR・HIRAMAKE_WORKTREE_DIR・HIRAMAKE_WORKTREE_BRANCH は、どのコマンドでも使えます。"
      }
    }

    public var repositoriesTeardownCommand: String {
      switch _language {
      case .en: "Cleanup Command"
      case .ja: "クリーンアップコマンド"
      }
    }

    public var repositoriesTeardownDescription: String {
      switch _language {
      case .en: "Runs in the folder right before a worktree is deleted. If it fails or takes over 5 minutes, you'll be asked whether to delete anyway."
      case .ja: "Worktree を削除する直前に、そのフォルダで実行します。失敗したときや 5 分以内に終わらないときは、そのまま削除するかを確認します。"
      }
    }

    public var saveFailed: String {
      switch _language {
      case .en: "Could not save settings"
      case .ja: "設定を保存できませんでした"
      }
    }

    public var searchAgents: [String] {
      switch _language {
      case .en: ["Agent", "Claude", "Antigravity", "Grok", "Permission Mode", "Default Model", "Effort", "Model", "Naming Model", "Name", "Tab Name", "Worktree Name", "Thread", "Title", "Branch Name", "CLI", "Version", "Update", "Usage", "Limit", "Reset", "Auto-resume", "Resume"]
      case .ja: ["エージェント", "Claude", "Antigravity", "Grok", "権限モード", "デフォルトモデル", "推論レベル", "Effort", "モデル", "自動命名モデル", "命名モデル", "名前", "タブ名", "Worktree 名", "スレッド", "タイトル", "ブランチ名", "CLI", "バージョン", "アップデート", "更新", "使用量", "上限", "リセット", "自動再開", "再開"]
      }
    }

    public var searchDevices: [String] {
      switch _language {
      case .en: ["Mobile Access", "Phone", "iPhone", "Pair", "QR Code", "Tailscale", "Local Network", "Connection", "Computer Name", "Notifications", "Push", "APNs"]
      case .ja: ["モバイルアクセス", "スマートフォン", "iPhone", "ペアリング", "QR コード", "Tailscale", "ローカルネットワーク", "接続", "コンピュータ名", "通知", "プッシュ", "APNs"]
      }
    }

    public var searchGeneral: [String] {
      switch _language {
      case .en: ["Appearance", "Theme", "Light", "Dark", "System", "Language", "English", "Japanese", "Usage Display", "Used", "Remaining", "Behavior", "Send Key", "Enter", "New Line", "Follow-up", "Steer", "Queue", "Tab"]
      case .ja: ["外観", "テーマ", "ライト", "ダーク", "システム", "言語", "英語", "日本語", "Language", "使用量の表示", "使用済み", "残り", "動作", "送信キー", "Enter", "改行", "応答中", "割り込み送信", "割り込み", "ステア", "追加指示", "キュー", "Tab"]
      }
    }

    public var searchGit: [String] {
      switch _language {
      case .en: ["Commit", "Co-Author", "Co-Authored-By", "Branch Name", "Prefix", "Main Worktree", "Worktree", "Remote", "Pull"]
      case .ja: ["コミット", "Co-Author", "Co-Authored-By", "共同作成者", "ブランチ名", "プレフィックス", "prefix", "メイン Worktree", "ワークツリー", "リモート", "プル", "pull", "取り込む"]
      }
    }

    public var searchMcp: [String] {
      switch _language {
      case .en: ["Claude Code", "Codex", "Cursor", "Claude Desktop", "External", "Other Apps", "Connect", "Integration", "Permission Mode"]
      case .ja: ["Claude Code", "Codex", "Cursor", "Claude Desktop", "外部", "ほかのアプリ", "他のアプリ", "接続", "連携", "権限モード"]
      }
    }

    public var searchNotifications: [String] {
      switch _language {
      case .en: ["Thread", "Pull Request", "PR", "CI", "Sound", "Audio", "Notification"]
      case .ja: ["スレッド", "プルリクエスト", "PR", "CI", "サウンド", "音"]
      }
    }

    public var searchPrompt: String {
      switch _language {
      case .en: "Search Settings"
      case .ja: "設定を検索"
      }
    }

    public var searchPrompts: [String] {
      switch _language {
      case .en: ["Prompt", "Instructions", "English", "Japanese", "Custom", "Tab Name", "Worktree Name", "Pull Request", "Review", "Conflict", "Push"]
      case .ja: ["プロンプト", "指示", "英語", "日本語", "カスタム", "タブ名", "Worktree 名", "プルリクエスト", "レビュー", "競合", "プッシュ"]
      }
    }

    public var searchRepositories: [String] {
      switch _language {
      case .en: ["Setup Command", "Run Command", "Cleanup Command", "Teardown", "Script", "Run", "Setup"]
      case .ja: ["セットアップコマンド", "実行コマンド", "クリーンアップコマンド", "スクリプト", "Run", "Setup", "Teardown"]
      }
    }

    public var searchShortcuts: [String] {
      switch _language {
      case .en: ["Keyboard", "Key", "Shortcut"]
      case .ja: ["キーボード", "キー"]
      }
    }

    public var searchWorktree: [String] {
      switch _language {
      case .en: ["Worktree", "Folder", "Delete", "Auto-delete", "Merged", "Pull Request", "PR", "Thread", "Local Branch"]
      case .ja: ["ワークツリー", "フォルダ", "削除", "自動削除", "マージ済み", "プルリクエスト", "PR", "スレッド", "ローカルブランチ"]
      }
    }

    public var shortcutsAdd: String {
      switch _language {
      case .en: "Add shortcut"
      case .ja: "ショートカットを追加"
      }
    }

    public func shortcutsAddForCommand(command: String) -> String {
      switch _language {
      case .en: "Add shortcut for \(command)"
      case .ja: "\(command)のショートカットを追加"
      }
    }

    public var shortcutsAll: String {
      switch _language {
      case .en: "All Shortcuts"
      case .ja: "すべてのショートカット"
      }
    }

    public var shortcutsClickToChange: String {
      switch _language {
      case .en: "Click to change"
      case .ja: "クリックして変更"
      }
    }

    public func shortcutsCommandShortcut(command: String) -> String {
      switch _language {
      case .en: "Shortcut for \(command)"
      case .ja: "\(command)のショートカット"
      }
    }

    public func shortcutsConflict(owner: String, shortcut: String) -> String {
      switch _language {
      case .en: "\(shortcut) is already used by \"\(owner)\"."
      case .ja: "\(shortcut) は「\(owner)」に使われています。"
      }
    }

    public func shortcutsConflictReset(owner: String, shortcut: String) -> String {
      switch _language {
      case .en: "Cannot reset to default because \(shortcut) is used by \"\(owner)\"."
      case .ja: "\(shortcut) は「\(owner)」に使われているため、デフォルトに戻せません。"
      }
    }

    public var shortcutsHint: String {
      switch _language {
      case .en: "Click a shortcut, then press a new key combination. Press Delete to remove, or Esc to cancel."
      case .ja: "ショートカットをクリックし、新しいキーの組み合わせを押してください。Delete で削除、Esc でキャンセルできます。"
      }
    }

    public var shortcutsNeedModifier: String {
      switch _language {
      case .en: "Combine with ⌘ or ⌃."
      case .ja: "⌘ または ⌃ と組み合わせてください。"
      }
    }

    public var shortcutsRemove: String {
      switch _language {
      case .en: "Remove shortcut"
      case .ja: "ショートカットを削除"
      }
    }

    public var shortcutsReset: String {
      switch _language {
      case .en: "Reset to default"
      case .ja: "デフォルトに戻す"
      }
    }

    public var shortcutsResetAll: String {
      switch _language {
      case .en: "Reset to Defaults"
      case .ja: "デフォルトに戻す"
      }
    }

    public var shortcutsResetAllConfirm: String {
      switch _language {
      case .en: "Reset all shortcuts to their defaults?"
      case .ja: "すべてのショートカットをデフォルトに戻しますか？"
      }
    }

    public var shortcutsResetAllPrompt: String {
      switch _language {
      case .en: "Reset to Defaults…"
      case .ja: "デフォルトに戻す…"
      }
    }

    public func shortcutsResetForCommand(command: String) -> String {
      switch _language {
      case .en: "Reset shortcut for \(command)"
      case .ja: "\(command)のショートカットをデフォルトに戻す"
      }
    }

    public var shortcutsTypeKey: String {
      switch _language {
      case .en: "Type shortcut…"
      case .ja: "キーを入力…"
      }
    }

    public var shortcutsUnsupportedKey: String {
      switch _language {
      case .en: "This key cannot be used."
      case .ja: "このキーは使えません。"
      }
    }

    public var worktreeAutoDelete: String {
      switch _language {
      case .en: "Auto-delete merged worktrees"
      case .ja: "マージ済み Worktree の自動削除"
      }
    }

    public var worktreeAutoDeleteAfter24Hours: String {
      switch _language {
      case .en: "After 24 hours"
      case .ja: "24 時間後"
      }
    }

    public var worktreeAutoDeleteAfter7Days: String {
      switch _language {
      case .en: "After 7 days"
      case .ja: "7 日後"
      }
    }

    public var worktreeAutoDeleteDescription: String {
      switch _language {
      case .en: "Automatically removes worktrees whose pull request is merged, with no uncommitted changes, unread or active threads, or running terminals. Shown worktrees and project worktrees are kept."
      case .ja: "プルリクエストがマージ済みで、未コミットの変更・未読や実行中のスレッド・稼働中のターミナルがない Worktree を自動で削除します。表示中の Worktree とプロジェクトの Worktree は対象外です。"
      }
    }

    public var worktreeAutoDeleteOff: String {
      switch _language {
      case .en: "Off"
      case .ja: "オフ"
      }
    }

    public var worktreeAutoDeleteOnLeave: String {
      switch _language {
      case .en: "When left"
      case .ja: "離れたとき"
      }
    }

    public var worktreeDeleteBranch: String {
      switch _language {
      case .en: "Also delete local worktree branch"
      case .ja: "Worktree のローカルブランチも削除する"
      }
    }

    public var worktreeDeleteBranchDescription: String {
      switch _language {
      case .en: "Force-deletes the branch even if it has unmerged or unpushed commits."
      case .ja: "未マージや未プッシュのコミットがある場合も、ブランチは強制削除されます。"
      }
    }

    public var worktreeDeleteSection: String {
      switch _language {
      case .en: "Deleting Worktrees"
      case .ja: "Worktree の削除"
      }
    }

    public var worktreeDeleteThreads: String {
      switch _language {
      case .en: "Also delete worktree threads"
      case .ja: "Worktree のスレッドも削除する"
      }
    }

    public var worktreeDeleteThreadsDescription: String {
      switch _language {
      case .en: "When off, threads from deleted worktrees remain read-only in the repository folder's history."
      case .ja: "オフのときは、削除した Worktree のスレッドはリポジトリフォルダの履歴に読み取り専用として残ります。"
      }
    }

    public var worktreeFolderSection: String {
      switch _language {
      case .en: "Worktree Folder"
      case .ja: "Worktree フォルダ"
      }
    }

    public var worktreeLocation: String {
      switch _language {
      case .en: "Location"
      case .ja: "保存先"
      }
    }

    public func worktreeLocationDescription(root: String) -> String {
      switch _language {
      case .en: "New worktrees are created in \(root)/<repository>/<worktree>. Existing worktrees are not moved."
      case .ja: "新しい Worktree は \(root)/<リポジトリ>/<worktree> に作成されます。既存の Worktree は移動されません。"
      }
    }

    public var worktreeOtherFolder: String {
      switch _language {
      case .en: "Other…"
      case .ja: "その他…"
      }
    }
  }

  public struct Shortcuts: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var closeTab: String {
      switch _language {
      case .en: "Close Tab"
      case .ja: "タブを閉じる"
      }
    }

    public var closeWindow: String {
      switch _language {
      case .en: "Close Window"
      case .ja: "ウィンドウを閉じる"
      }
    }

    public var groupTabs: String {
      switch _language {
      case .en: "Tabs"
      case .ja: "タブ"
      }
    }

    public var groupView: String {
      switch _language {
      case .en: "View"
      case .ja: "表示"
      }
    }

    public var newTab: String {
      switch _language {
      case .en: "New Tab"
      case .ja: "新しいタブ"
      }
    }

    public var nextTab: String {
      switch _language {
      case .en: "Next Tab"
      case .ja: "次のタブ"
      }
    }

    public var previousTab: String {
      switch _language {
      case .en: "Previous Tab"
      case .ja: "前のタブ"
      }
    }

    public var reload: String {
      switch _language {
      case .en: "Reload"
      case .ja: "再読み込み"
      }
    }

    public var replaceThread: String {
      switch _language {
      case .en: "Switch to New Thread"
      case .ja: "新しいスレッドに切り替える"
      }
    }

    public func tipFormat(shortcut: String, title: String) -> String {
      switch _language {
      case .en: "\(title) (\(shortcut))"
      case .ja: "\(title)（\(shortcut)）"
      }
    }

    public var toggleRun: String {
      switch _language {
      case .en: "Start / Stop Run Command"
      case .ja: "実行コマンドを開始／停止"
      }
    }

    public var toggleSidebar: String {
      switch _language {
      case .en: "Toggle Sidebar"
      case .ja: "サイドバーを表示／非表示"
      }
    }

    public var toggleTerminal: String {
      switch _language {
      case .en: "Toggle Terminal"
      case .ja: "ターミナルを表示／非表示"
      }
    }
  }

  public struct Sidebar: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var addRepository: String {
      switch _language {
      case .en: "Add Repository"
      case .ja: "リポジトリを追加"
      }
    }

    public var addingRepository: String {
      switch _language {
      case .en: "Adding repository…"
      case .ja: "リポジトリを追加中…"
      }
    }

    public var changeIcon: String {
      switch _language {
      case .en: "Change Icon…"
      case .ja: "アイコンを変更…"
      }
    }

    public func changedFiles(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "\(count) changed file"
        default: "\(count) changed files"
        }
      case .ja: "変更ファイル \(count) 件"
      }
    }

    public var changesRequested: String {
      switch _language {
      case .en: "Needs changes"
      case .ja: "要修正"
      }
    }

    public var changesRequestedTip: String {
      switch _language {
      case .en: "A review requested changes"
      case .ja: "レビューで変更がリクエストされています"
      }
    }

    public var ciFailed: String {
      switch _language {
      case .en: "CI failed"
      case .ja: "CI 失敗"
      }
    }

    public var clearFilters: String {
      switch _language {
      case .en: "Clear Filters"
      case .ja: "フィルターを解除"
      }
    }

    public var collapsed: String {
      switch _language {
      case .en: "Collapsed"
      case .ja: "折りたたまれています"
      }
    }

    public func commitsAhead(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "\(count) commit ahead of remote"
        default: "\(count) commits ahead of remote"
        }
      case .ja: "リモートより \(count) コミット進んでいます"
      }
    }

    public func commitsBehind(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "\(count) commit behind remote"
        default: "\(count) commits behind remote"
        }
      case .ja: "リモートより \(count) コミット遅れています"
      }
    }

    public var conflicts: String {
      switch _language {
      case .en: "Conflicts"
      case .ja: "競合"
      }
    }

    public var conflictsTip: String {
      switch _language {
      case .en: "There are conflicts to resolve"
      case .ja: "解決が必要な競合があります"
      }
    }

    public var copyPath: String {
      switch _language {
      case .en: "Copy Path"
      case .ja: "パスをコピー"
      }
    }

    public var creatingWorktree: String {
      switch _language {
      case .en: "Creating worktree…"
      case .ja: "Worktree を作成中…"
      }
    }

    public var deleteProject: String {
      switch _language {
      case .en: "Delete Project…"
      case .ja: "プロジェクトを削除…"
      }
    }

    public var deleting: String {
      switch _language {
      case .en: "Deleting…"
      case .ja: "削除中…"
      }
    }

    public var display: String {
      switch _language {
      case .en: "Display"
      case .ja: "表示"
      }
    }

    public var displayBranch: String {
      switch _language {
      case .en: "Branch"
      case .ja: "ブランチ"
      }
    }

    public var displayProject: String {
      switch _language {
      case .en: "Project"
      case .ja: "プロジェクト"
      }
    }

    public var displayPullRequest: String {
      switch _language {
      case .en: "PR"
      case .ja: "PR"
      }
    }

    public var displayRepository: String {
      switch _language {
      case .en: "Repository"
      case .ja: "リポジトリ"
      }
    }

    public var displayUpdatedAt: String {
      switch _language {
      case .en: "Updated time"
      case .ja: "更新日時"
      }
    }

    public var empty: String {
      switch _language {
      case .en: "No repositories yet. Create one or add an existing folder."
      case .ja: "リポジトリがまだありません。新規作成するか、既存のフォルダを追加してください。"
      }
    }

    public var expanded: String {
      switch _language {
      case .en: "Expanded"
      case .ja: "展開されています"
      }
    }

    public func failedCount(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "\(count) failed"
        default: "\(count) failed"
        }
      case .ja: "失敗 \(count) 件"
      }
    }

    public var filterArchived: String {
      switch _language {
      case .en: "Archived"
      case .ja: "アーカイブ済み"
      }
    }

    public func filterCount(count: String) -> String {
      switch _language {
      case .en: "\(count)"
      case .ja: "\(count) 件"
      }
    }

    public var filterHeading: String {
      switch _language {
      case .en: "Filter"
      case .ja: "フィルター"
      }
    }

    public var filterProvider: String {
      switch _language {
      case .en: "Provider"
      case .ja: "プロバイダー"
      }
    }

    public var filterRepository: String {
      switch _language {
      case .en: "Repository"
      case .ja: "リポジトリ"
      }
    }

    public var filterStatus: String {
      switch _language {
      case .en: "Status"
      case .ja: "ステータス"
      }
    }

    public var groupBy: String {
      switch _language {
      case .en: "Group by"
      case .ja: "グループ化"
      }
    }

    public var groupNone: String {
      switch _language {
      case .en: "None"
      case .ja: "なし"
      }
    }

    public var groupRepository: String {
      switch _language {
      case .en: "Repository"
      case .ja: "リポジトリ"
      }
    }

    public var groupStatus: String {
      switch _language {
      case .en: "Status"
      case .ja: "ステータス"
      }
    }

    public var groupUpdated: String {
      switch _language {
      case .en: "Updated"
      case .ja: "更新日時"
      }
    }

    public var mainWorktree: String {
      switch _language {
      case .en: "Main Worktree"
      case .ja: "メイン Worktree"
      }
    }

    public var mergeable: String {
      switch _language {
      case .en: "Mergeable"
      case .ja: "マージ可"
      }
    }

    public var mergeableTip: String {
      switch _language {
      case .en: "The pull request can be merged"
      case .ja: "プルリクエストをマージできます"
      }
    }

    public func needsYouCount(count: String) -> String {
      switch _language {
      case .en: "Needs you \(count)"
      case .ja: "要対応 \(count)"
      }
    }

    public var newProject: String {
      switch _language {
      case .en: "New Project"
      case .ja: "新しいプロジェクト"
      }
    }

    public var newThread: String {
      switch _language {
      case .en: "New Thread"
      case .ja: "新しいスレッド"
      }
    }

    public func newWorktreeForRepository(name: String) -> String {
      switch _language {
      case .en: "Create new worktree in \(name)"
      case .ja: "\(name) に新しい Worktree を作成"
      }
    }

    public var noMatchingThreads: String {
      switch _language {
      case .en: "No matching threads"
      case .ja: "条件に一致するスレッドはありません"
      }
    }

    public var openInEditor: String {
      switch _language {
      case .en: "Open in Editor"
      case .ja: "エディターで開く"
      }
    }

    public var openInTerminal: String {
      switch _language {
      case .en: "Open in Terminal"
      case .ja: "ターミナルで開く"
      }
    }

    public var pauseProject: String {
      switch _language {
      case .en: "Pause"
      case .ja: "一時停止"
      }
    }

    public func prDraft(number: String) -> String {
      switch _language {
      case .en: "Pull Request #\(number) (Draft)"
      case .ja: "プルリクエスト #\(number)（ドラフト）"
      }
    }

    public func prLabel(number: String) -> String {
      switch _language {
      case .en: "Pull Request #\(number)"
      case .ja: "プルリクエスト #\(number)"
      }
    }

    public func prMerged(number: String) -> String {
      switch _language {
      case .en: "Pull Request #\(number) (Merged)"
      case .ja: "プルリクエスト #\(number)（マージ済み）"
      }
    }

    public var projectName: String {
      switch _language {
      case .en: "Project Name"
      case .ja: "プロジェクト名"
      }
    }

    public var projectPaused: String {
      switch _language {
      case .en: "Paused"
      case .ja: "一時停止中"
      }
    }

    public var projects: String {
      switch _language {
      case .en: "Projects"
      case .ja: "プロジェクト"
      }
    }

    public var removable: String {
      switch _language {
      case .en: "Removable"
      case .ja: "削除可"
      }
    }

    public var removableTip: String {
      switch _language {
      case .en: "Everything is merged, so the worktree can be removed"
      case .ja: "すべてマージ済みなので、Worktree を削除できます"
      }
    }

    public var removeRepository: String {
      switch _language {
      case .en: "Remove from List"
      case .ja: "一覧から外す"
      }
    }

    public var removeRepositoryEllipsis: String {
      switch _language {
      case .en: "Remove from List…"
      case .ja: "一覧から外す…"
      }
    }

    public func removeRepositoryLabel(name: String) -> String {
      switch _language {
      case .en: "Remove \(name) from list"
      case .ja: "\(name) を一覧から外す"
      }
    }

    public var removeWorktree: String {
      switch _language {
      case .en: "Delete Worktree"
      case .ja: "Worktree を削除"
      }
    }

    public var removeWorktreeEllipsis: String {
      switch _language {
      case .en: "Delete Worktree…"
      case .ja: "Worktree を削除…"
      }
    }

    public func removeWorktreeLabel(name: String) -> String {
      switch _language {
      case .en: "Delete worktree \(name)"
      case .ja: "Worktree \(name) を削除"
      }
    }

    public var rename: String {
      switch _language {
      case .en: "Change Display Name"
      case .ja: "表示名を変更"
      }
    }

    public var renameProject: String {
      switch _language {
      case .en: "Rename"
      case .ja: "名前を変更"
      }
    }

    public var repositories: String {
      switch _language {
      case .en: "Repositories"
      case .ja: "リポジトリ"
      }
    }

    public var repositoryName: String {
      switch _language {
      case .en: "Display Name"
      case .ja: "表示名"
      }
    }

    public var repositoryNamePrompt: String {
      switch _language {
      case .en: "Use folder name"
      case .ja: "フォルダ名を使用"
      }
    }

    public var resources: String {
      switch _language {
      case .en: "Resources"
      case .ja: "リソース"
      }
    }

    public var resumeProject: String {
      switch _language {
      case .en: "Resume"
      case .ja: "再開"
      }
    }

    public func resumesAt(time: String) -> String {
      switch _language {
      case .en: "Resumes \(time)"
      case .ja: "\(time) に再開"
      }
    }

    public var runSetup: String {
      switch _language {
      case .en: "Run Setup"
      case .ja: "セットアップを実行"
      }
    }

    public func runs(names: String) -> String {
      switch _language {
      case .en: "Running: \(names)"
      case .ja: "実行中: \(names)"
      }
    }

    public var settingUp: String {
      switch _language {
      case .en: "Setting up…"
      case .ja: "セットアップ中…"
      }
    }

    public var settings: String {
      switch _language {
      case .en: "Settings"
      case .ja: "設定"
      }
    }

    public var setupFailed: String {
      switch _language {
      case .en: "Setup failed"
      case .ja: "セットアップ失敗"
      }
    }

    public var sortAdded: String {
      switch _language {
      case .en: "Order added"
      case .ja: "追加順"
      }
    }

    public var sortBy: String {
      switch _language {
      case .en: "Sort by"
      case .ja: "並び順"
      }
    }

    public var sortGroups: String {
      switch _language {
      case .en: "Groups"
      case .ja: "グループ"
      }
    }

    public var sortStatus: String {
      switch _language {
      case .en: "Status"
      case .ja: "ステータス"
      }
    }

    public var sortThreads: String {
      switch _language {
      case .en: "Threads"
      case .ja: "スレッド"
      }
    }

    public var sortUpdated: String {
      switch _language {
      case .en: "Updated"
      case .ja: "更新日時"
      }
    }

    public var statusDone: String {
      switch _language {
      case .en: "Done"
      case .ja: "完了"
      }
    }

    public var statusError: String {
      switch _language {
      case .en: "Error"
      case .ja: "エラー"
      }
    }

    public var statusNeedsYou: String {
      switch _language {
      case .en: "Needs you"
      case .ja: "対応待ち"
      }
    }

    public var statusRunning: String {
      switch _language {
      case .en: "Running"
      case .ja: "実行中"
      }
    }

    public var statusUnread: String {
      switch _language {
      case .en: "Unread"
      case .ja: "未読"
      }
    }

    public var statusWaiting: String {
      switch _language {
      case .en: "Waiting"
      case .ja: "待機中"
      }
    }

    public var stopped: String {
      switch _language {
      case .en: "Stopped"
      case .ja: "停止中"
      }
    }

    public var stoppedTip: String {
      switch _language {
      case .en: "Stopped before your plan is used up"
      case .ja: "使用量の上限に近づいたため停止しています"
      }
    }

    public var threads: String {
      switch _language {
      case .en: "Threads"
      case .ja: "スレッド"
      }
    }

    public func unreadCount(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "\(count) unread"
        default: "\(count) unread"
        }
      case .ja: "未読 \(count) 件"
      }
    }

    public var updatedLast7Days: String {
      switch _language {
      case .en: "Last 7 Days"
      case .ja: "過去 7 日間"
      }
    }

    public var updatedOlder: String {
      switch _language {
      case .en: "Older"
      case .ja: "それ以前"
      }
    }

    public var updatedToday: String {
      switch _language {
      case .en: "Today"
      case .ja: "今日"
      }
    }

    public var updatedYesterday: String {
      switch _language {
      case .en: "Yesterday"
      case .ja: "昨日"
      }
    }

    public var viewOptions: String {
      switch _language {
      case .en: "View & Filter"
      case .ja: "表示とフィルター"
      }
    }

    public func waitingApproval(count: String) -> String {
      switch _language {
      case .en: "Approval \(count)"
      case .ja: "承認待ち \(count)"
      }
    }
  }

  public struct StatusMenu: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var checkingThreads: String {
      switch _language {
      case .en: "Checking running threads…"
      case .ja: "実行中のスレッドを確認中…"
      }
    }

    public var hint: String {
      switch _language {
      case .en: "You can reopen the window from here anytime"
      case .ja: "ウィンドウを閉じても、ここからいつでも開けます"
      }
    }

    public func `open`(appName: String) -> String {
      switch _language {
      case .en: "Open \(appName)"
      case .ja: "\(appName) を開く"
      }
    }

    public func quit(appName: String) -> String {
      switch _language {
      case .en: "Quit \(appName)"
      case .ja: "\(appName) を終了"
      }
    }

    public func runningThreads(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "Running threads: \(count)"
        default: "Running threads: \(count)"
        }
      case .ja: "実行中のスレッド: \(count) 件"
      }
    }

    public var serverUnresponsive: String {
      switch _language {
      case .en: "Server is not responding"
      case .ja: "サーバーが応答していません"
      }
    }

    public var starting: String {
      switch _language {
      case .en: "Starting…"
      case .ja: "起動中…"
      }
    }

    public var waitingHeader: String {
      switch _language {
      case .en: "Waiting for Approval"
      case .ja: "承認待ち"
      }
    }

    public func waitingLabel(count: Int, appName: String) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "\(appName), \(count) waiting for approval"
        default: "\(appName), \(count) waiting for approval"
        }
      case .ja: "\(appName)、承認待ち \(count) 件"
      }
    }
  }

  public struct Tabs: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public func accessibilityApprovals(count: String, title: String) -> String {
      switch _language {
      case .en: "\(title), \(count) waiting for approval"
      case .ja: "\(title)、承認待ち \(count)"
      }
    }

    public func accessibilityFailed(title: String) -> String {
      switch _language {
      case .en: "\(title), failed"
      case .ja: "\(title)、失敗"
      }
    }

    public func accessibilityRunning(title: String) -> String {
      switch _language {
      case .en: "\(title), running"
      case .ja: "\(title)、実行中"
      }
    }

    public func accessibilityUnread(title: String) -> String {
      switch _language {
      case .en: "\(title), unread"
      case .ja: "\(title)、未読"
      }
    }
  }

  public struct Time: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public func daysAgo(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "\(count) day ago"
        default: "\(count) days ago"
        }
      case .ja: "\(count) 日前"
      }
    }

    public func hoursAgo(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "\(count) hr ago"
        default: "\(count) hr ago"
        }
      case .ja: "\(count) 時間前"
      }
    }

    public var justNow: String {
      switch _language {
      case .en: "Just now"
      case .ja: "たった今"
      }
    }

    public func minutesAgo(count: Int) -> String {
      switch _language {
      case .en:
        switch _language.pluralCategory(for: count) {
        case .one: "\(count) min ago"
        default: "\(count) min ago"
        }
      case .ja: "\(count) 分前"
      }
    }
  }

  public struct Toolbar: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public var runCommands: String {
      switch _language {
      case .en: "Run Commands"
      case .ja: "実行コマンド"
      }
    }

    public var runCommandsRunning: String {
      switch _language {
      case .en: "Run Commands (Running)"
      case .ja: "実行コマンド（実行中）"
      }
    }

    public func startRun(name: String) -> String {
      switch _language {
      case .en: "Run \"\(name)\""
      case .ja: "「\(name)」を実行"
      }
    }

    public func stopRun(name: String) -> String {
      switch _language {
      case .en: "Stop \"\(name)\""
      case .ja: "「\(name)」を停止"
      }
    }
  }

  public struct Usage: Sendable {
    let _language: AppLanguage
    init(_ language: AppLanguage) { self._language = language }

    public func daysHours(days: String, hours: String) -> String {
      switch _language {
      case .en: "\(days)d \(hours)h"
      case .ja: "\(days)日\(hours)時間"
      }
    }

    public func daysOnly(days: String) -> String {
      switch _language {
      case .en: "\(days)d"
      case .ja: "\(days)日"
      }
    }

    public var fiveHour: String {
      switch _language {
      case .en: "5h"
      case .ja: "5時間"
      }
    }

    public func hoursMinutes(hours: String, minutes: String) -> String {
      switch _language {
      case .en: "\(hours)h \(minutes)m"
      case .ja: "\(hours)時間\(minutes)分"
      }
    }

    public func hoursOnly(hours: String) -> String {
      switch _language {
      case .en: "\(hours)h"
      case .ja: "\(hours)時間"
      }
    }

    public var listSeparator: String {
      switch _language {
      case .en: ", "
      case .ja: "、"
      }
    }

    public func minutesOnly(minutes: String) -> String {
      switch _language {
      case .en: "\(minutes)m"
      case .ja: "\(minutes)分"
      }
    }

    public var nothingToShow: String {
      switch _language {
      case .en: "No provider has usage to show"
      case .ja: "使用量を確認できるプロバイダーがありません"
      }
    }

    public func providerUsage(provider: String) -> String {
      switch _language {
      case .en: "\(provider) Usage"
      case .ja: "\(provider) の使用量"
      }
    }

    public func resetsIn(duration: String) -> String {
      switch _language {
      case .en: "Resets in \(duration)"
      case .ja: "\(duration)後にリセット"
      }
    }

    public func resetsInShort(duration: String) -> String {
      switch _language {
      case .en: "in \(duration)"
      case .ja: "\(duration)後"
      }
    }

    public var resetsSoon: String {
      switch _language {
      case .en: "Resets soon"
      case .ja: "まもなくリセット"
      }
    }

    public var resetsSoonShort: String {
      switch _language {
      case .en: "Soon"
      case .ja: "まもなく"
      }
    }

    public func staleError(error: String) -> String {
      switch _language {
      case .en: "Could not fetch latest usage. \(error)"
      case .ja: "最新の使用量を取得できませんでした。\(error)"
      }
    }

    public func stopsAt(percent: String) -> String {
      switch _language {
      case .en: "Pause at \(percent)% left"
      case .ja: "残り \(percent)% で中断"
      }
    }

    public var title: String {
      switch _language {
      case .en: "Usage"
      case .ja: "使用量"
      }
    }

    public var unavailable: String {
      switch _language {
      case .en: "Usage unavailable"
      case .ja: "使用量を取得できません"
      }
    }

    public var unavailableShort: String {
      switch _language {
      case .en: "Unavailable"
      case .ja: "取得できません"
      }
    }

    public var unused: String {
      switch _language {
      case .en: "Unused"
      case .ja: "未使用"
      }
    }

    public var weekly: String {
      switch _language {
      case .en: "Weekly"
      case .ja: "週間"
      }
    }
  }
}
