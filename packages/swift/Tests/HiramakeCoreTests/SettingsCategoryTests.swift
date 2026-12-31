import Foundation
import Testing

@testable import HiramakeCore

@Test(arguments: [
  ("", SettingsCategory.groups),
  ("  ", SettingsCategory.groups),
  ("送信キー", [[.general]]),
  ("使用量", [[.general, .agents]]),
  ("自動再開", [[.agents]]),
  ("サウンド", [[.notifications]]),
  ("CI", [[.notifications, .prompts]]),
  ("プルリクエスト", [[.notifications, .prompts], [.worktree]]),
  ("自動削除", [[.worktree]]),
  ("ショートカットキー", []),
  ("ショートカット", [[.shortcuts]]),
  ("再読み込み", [[.shortcuts]]),
  ("メイン", [[.git]]),
  ("アップデート", [[.agents]]),
  ("claude", [[.agents, .mcp]]),
  ("権限モード", [[.agents, .mcp]]),
  ("モデル", [[.agents]]),
  ("モデル 命名", [[.agents]]),
  ("命名モデル", [[.agents]]),
  ("タブ名", [[.agents, .prompts]]),
  ("ブランチ名", [[.agents, .prompts], [.git]]),
  ("プロンプト", [[.prompts]]),
  ("競合", [[.prompts]]),
  ("codex", [[.mcp]]),
  ("ほかのアプリ", [[.mcp]]),
  ("tailscale", [[.devices]]),
  ("QR", [[.devices]]),
  ("co-author", [[.git]]),
  ("run", [[.repositories]]),
  ("クリーンアップ", [[.repositories]]),
  ("ブランチ", [[.agents, .prompts], [.git, .worktree]]),
  ("ないもの", []),
])
func aSearchFindsTheCategoriesWithTheSetting(search: String, groups: [[SettingsCategory]]) {
  #expect(SettingsCategory.groups(matching: search, in: .ja) == groups)
}

@Test(arguments: [
  ("", SettingsCategory.groups),
  ("send key", [[.general]]),
  ("language", [[.general]]),
  ("日本語", [[.general]]),
  ("sound", [[.notifications]]),
  ("pull request", [[.notifications, .prompts], [.worktree]]),
  ("auto-delete", [[.worktree]]),
  ("auto-resume", [[.agents]]),
  ("reload", [[.shortcuts]]),
  ("claude", [[.agents, .mcp]]),
  ("other apps", [[.mcp]]),
  ("phone", [[.devices]]),
  ("co-author", [[.git]]),
  ("cleanup", [[.repositories]]),
  ("branch", [[.agents, .prompts], [.git, .worktree]]),
  ("nonexistent", []),
])
func aSearchInEnglishFindsTheCategoriesWithTheSetting(search: String, groups: [[SettingsCategory]]) {
  #expect(SettingsCategory.groups(matching: search, in: .en) == groups)
}

@Test func everyCategoryIsInTheSidebar() {
  #expect(SettingsCategory.groups.flatMap { $0 } == SettingsCategory.allCases)
}

@MainActor
@Test func theNavigationGoesBackAndForward() {
  let navigation = SettingsNavigation()
  #expect(!navigation.canGoBack && !navigation.canGoForward)
  navigation.show(.git)
  navigation.show(.git)
  navigation.show(.repositories)
  navigation.goBack()
  #expect(navigation.category == .git)
  navigation.goForward()
  #expect(navigation.category == .repositories)
  navigation.goBack()
  navigation.goBack()
  #expect(navigation.category == .general && !navigation.canGoBack)
  navigation.show(.prompts)
  navigation.show(.commit)
  #expect(navigation.category == .prompts && navigation.place.title(in: .en) == "Commit")
  navigation.goBack()
  #expect(navigation.place == .init(category: .prompts))
  navigation.goForward()
  #expect(navigation.place.prompt == .commit)
  navigation.goBack()
  navigation.goBack()
  // Another way from here on leaves nothing to go forward to.
  navigation.show(.agents)
  #expect(!navigation.canGoForward)
}

@MainActor
@Test func preferencesAreKept() async throws {
  try await withTemporaryDefaults { defaults in
    let preferences = Preferences(defaults)
    #expect(preferences.theme == .system && preferences.sendKey == .modEnter && preferences.followUp == .steer)
    #expect(preferences.usageDisplay == .used)
    #expect(preferences.notices == Dictionary(uniqueKeysWithValues: NoticeKind.allCases.map { ($0, .init()) }))
    var changes = 0
    preferences.onChange = { changes += 1 }
    preferences.theme = .dark
    preferences.language = preferences.language == .en ? .ja : .en
    preferences.sendKey = .enter
    preferences.followUp = .queue
    preferences.usageDisplay = .remaining
    preferences.shortcuts[.newTab] = []
    preferences.shortcuts[.newTab] = []
    preferences[.approval].sound = .file("Glass.aiff")
    preferences[.completed] = NoticeSetting(isOn: false, sound: .none)
    #expect(changes == 8)
    let read = Preferences(defaults)
    #expect(read.theme == .dark && read.language == preferences.language && read.sendKey == .enter && read.followUp == .queue)
    #expect(read.usageDisplay == .remaining)
    #expect(read.shortcuts == preferences.shortcuts && read.shortcuts[.newTab].isEmpty)
    #expect(read.notices == preferences.notices && read[.approval].sound == .file("Glass.aiff"))
  }
}
