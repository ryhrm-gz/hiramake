import Foundation
import Testing

@testable import HiramakeCore

private struct Failure: LocalizedError {
  var errorDescription: String? { "claude not found" }
}

/// Answers when it is told to, to show what the menu has until then.
@MainActor
private final class Source: PromptSource {
  var fails = false
  private var held: CheckedContinuation<Void, Never>?
  var holds = false

  func release() {
    holds = false
    held?.resume()
    held = nil
  }

  func files(in cwd: String, matching query: String) async throws -> [FileEntry] {
    if holds { await withCheckedContinuation { held = $0 } }
    return ["src/a.ts", "src/b.ts", "docs/c.md"].filter { query.isEmpty || $0.contains(query) }
      .map { FileEntry(path: $0, kind: .file) }
  }

  func skills(of provider: ProviderKind, in cwd: String, current: Bool) async throws -> [ProviderSkill] {
    if current, holds { await withCheckedContinuation { held = $0 } }
    if fails { throw Failure() }
    return current ? currentSkills ?? skills : skills
  }

  /// What the agent has now, if that is not what the server remembers.
  var currentSkills: [ProviderSkill]?
  let skills = [
    ProviderSkill(name: "security-review", description: "", builtin: true),
    ProviderSkill(name: "simplify", description: "Review the changed code", builtin: true),
    ProviderSkill(name: "review", description: "", builtin: false),
  ]
}

@MainActor
private final class Menu {
  let source = Source()
  let completion = PromptCompletion()

  init() { completion.source = source }

  func type(_ text: String?) async {
    completion.typed(before: text, provider: .claude, cwd: "/repo")
    await settle()
  }

  func settle() async { for _ in 0..<20 { await Task.yield() } }

  var picks: [String] { completion.suggestions.map(\.mention.text) }
}

@MainActor
@Test func theMenuMovesAndWraps() async {
  let menu = Menu()
  await menu.type("見て @src")
  #expect(menu.picks == ["@src/a.ts", "@src/b.ts"])
  #expect(menu.completion.picked?.mention.text == "@src/a.ts")
  menu.completion.move(by: -1)
  #expect(menu.completion.picked?.mention.text == "@src/b.ts")
  menu.completion.move(by: 1)
  #expect(menu.completion.highlighted == 0)
  await menu.type("見て @src ")
  #expect(menu.completion.trigger == nil && menu.completion.picked == nil)
}

@MainActor
@Test func whatWasFoundStaysUntilTheNextIs() async {
  let menu = Menu()
  menu.source.holds = true
  await menu.type("@")
  #expect(menu.completion.notice == "読み込み中…")
  menu.source.release()
  await menu.settle()
  #expect(menu.picks.count == 3 && menu.completion.notice == nil)

  menu.source.holds = true
  await menu.type("@docs")
  #expect(menu.picks.count == 3)
  menu.source.release()
  await menu.settle()
  #expect(menu.picks == ["@docs/c.md"])
}

@MainActor
@Test func aMenuWithoutSuggestionsSaysWhy() async {
  let menu = Menu()
  await menu.type("@zzz")
  #expect(menu.completion.notice == "一致するファイルやフォルダはありません" && menu.completion.picked == nil)
  await menu.type("/zzz")
  #expect(menu.completion.notice == "一致するスキルはありません")

  let failing = Menu()
  failing.source.fails = true
  await failing.type("/")
  #expect(failing.completion.notice == "claude not found")
}

@MainActor
@Test func aDismissedMenuStaysClosedUntilAnotherStarts() async {
  let menu = Menu()
  await menu.type("/")
  menu.completion.dismiss()
  await menu.type("/s")
  #expect(menu.completion.trigger == nil)
  await menu.type("")
  await menu.type("/s")
  #expect(menu.completion.trigger != nil)
}

@MainActor
@Test func theMenuClosesWhenTheCaretLeaves() async {
  let menu = Menu()
  await menu.type("見て @src")
  menu.completion.movedCaret(before: "見て @src")
  #expect(menu.completion.trigger != nil)
  menu.completion.movedCaret(before: "見て")
  #expect(menu.completion.trigger == nil)
  menu.completion.movedCaret(before: "見て @src")
  #expect(menu.completion.trigger == nil)

  await menu.type("見て @src")
  menu.completion.movedCaret(before: nil)
  #expect(menu.completion.trigger == nil)
}

@MainActor
@Test func theOpenMenuGetsTheSkillsOfNowAfterThoseKnown() async {
  let menu = Menu()
  let added = ProviderSkill(name: "deploy", description: "", builtin: false)
  menu.source.currentSkills = [added] + menu.source.skills.filter { $0.name != "review" }
  menu.source.holds = true
  await menu.type("/")
  #expect(menu.picks == ["/security-review", "/simplify", "/review"] && menu.completion.notice == nil)
  menu.completion.move(by: 1)
  menu.source.release()
  await menu.settle()
  #expect(menu.picks == ["/deploy", "/security-review", "/simplify"])
  // It is still the one the user is about to pick.
  #expect(menu.completion.picked?.mention.text == "/simplify")

  // Another text starts from the top again.
  await menu.type("/s")
  #expect(menu.completion.highlighted == 0)
}

@MainActor
@Test func theKnownSkillsStayWhenTheyCannotBeReadAgain() async {
  let menu = Menu()
  menu.source.holds = true
  await menu.type("/")
  menu.source.fails = true
  menu.source.release()
  await menu.settle()
  #expect(menu.picks.count == 3 && menu.completion.notice == nil)
}

@MainActor
@Test func skillsAreRankedByNameThenByDescription() {
  let skills = Source().skills
  let names = { PromptCompletion.match(skills, $0).map(\.name) }
  #expect(names("") == ["security-review", "simplify", "review"])
  #expect(names("REVIEW") == ["review", "security-review", "simplify"])
  #expect(names("zzz") == [])
}
