import Foundation
import Testing

@testable import HiramakeCore

@Test(arguments: [
  ("", SettingsCategory.groups),
  ("  ", SettingsCategory.groups),
  ("送信キー", [[.general]]),
  ("サウンド", [[.notifications]]),
  ("プッシュ", [[.git]]),
  ("claude", [[.agents]]),
  ("モデル", [[.agents], [.git, .worktree]]),
  ("モデル 命名", [[.worktree]]),
  ("ないもの", []),
])
func aSearchFindsTheCategoriesWithTheSetting(search: String, groups: [[SettingsCategory]]) {
  #expect(SettingsCategory.groups(matching: search) == groups)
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
  navigation.show(.projects)
  navigation.goBack()
  #expect(navigation.category == .git)
  navigation.goForward()
  #expect(navigation.category == .projects)
  navigation.goBack()
  navigation.goBack()
  #expect(navigation.category == .general && !navigation.canGoBack)
  // Another way from here on leaves nothing to go forward to.
  navigation.show(.agents)
  #expect(!navigation.canGoForward)
}

@MainActor
@Test func preferencesAreKept() throws {
  let name = "hiramake-tests-\(UUID().uuidString)"
  let defaults = try #require(UserDefaults(suiteName: name))
  defer { defaults.removePersistentDomain(forName: name) }
  let preferences = Preferences(defaults)
  #expect(preferences.theme == .system && preferences.sendKey == .modEnter)
  #expect(preferences.notices == [.approval: .init(), .question: .init(), .completed: .init(), .failed: .init()])
  var changes = 0
  preferences.onChange = { changes += 1 }
  preferences.theme = .dark
  preferences.sendKey = .enter
  preferences[.approval].sound = .file("Glass.aiff")
  preferences[.completed] = NoticeSetting(isOn: false, sound: .none)
  #expect(changes == 4)
  let read = Preferences(defaults)
  #expect(read.theme == .dark && read.sendKey == .enter)
  #expect(read.notices == preferences.notices && read[.approval].sound == .file("Glass.aiff"))
}
