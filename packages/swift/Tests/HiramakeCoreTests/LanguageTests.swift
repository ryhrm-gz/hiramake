import Testing

@testable import HiramakeCore

@Test(arguments: [
  (["en-US", "ja-JP"], AppLanguage.en),
  (["ja-JP", "en-US"], AppLanguage.ja),
  (["ja_JP"], AppLanguage.ja),
  (["fr-FR", "de-DE"], AppLanguage.en),
  (["fr-FR", "ja-JP"], AppLanguage.ja),
  ([], AppLanguage.en),
])
func systemPreferredLanguagesResolveToASupportedLanguage(preferred: [String], expected: AppLanguage) {
  #expect(AppLanguage.resolve(preferred) == expected)
}

@Test func eachLanguageDisplaysInItsNativeName() {
  #expect(AppLanguage.en.name == "English")
  #expect(AppLanguage.ja.name == "日本語")
}

@Test func pluralStringsFollowLanguageRules() {
  #expect(AppLanguage.en.strings.time.minutesAgo(count: 1) == "1 min ago")
  #expect(AppLanguage.en.strings.time.minutesAgo(count: 5) == "5 min ago")
  #expect(AppLanguage.en.strings.time.daysAgo(count: 1) == "1 day ago")
  #expect(AppLanguage.en.strings.time.daysAgo(count: 3) == "3 days ago")
  #expect(AppLanguage.ja.strings.time.daysAgo(count: 1) == "1 日前")
  #expect(AppLanguage.ja.strings.time.daysAgo(count: 3) == "3 日前")
  #expect(AppLanguage.en.strings.alerts.quitMessage(count: 1) == "Quitting hiramake will interrupt 1 running thread.")
  #expect(AppLanguage.en.strings.alerts.quitMessage(count: 2) == "Quitting hiramake will interrupt 2 running threads.")
  #expect(AppLanguage.ja.strings.alerts.quitMessage(count: 2) == "hiramake を終了すると、実行中の 2 件のスレッドが中断されます。")
}
