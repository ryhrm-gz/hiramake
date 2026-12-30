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

  var threads: [FoundThread] = []
  /// The thread that was not to be found last.
  var own: String?

  func threads(matching query: String, except own: String) async throws -> [FoundThread] {
    self.own = own
    if fails { throw Failure() }
    return threads.filter { query.isEmpty || $0.title.contains(query) }
  }

  func files(in cwd: String, matching query: String) async throws -> [FileEntry] {
    if fails { throw Failure() }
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

  let models: [ModelMenu.Agent]
  let terminals: [TerminalName]

  init(models: [ModelMenu.Agent] = [], terminals: [TerminalName] = []) {
    self.models = models
    self.terminals = terminals
    completion.source = source
  }

  func type(_ text: String?) async {
    completion.typed(
      before: text, in: "own", provider: .claude, cwd: "/repo", terminals: terminals, models: models)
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

private let models = [
  ModelMenu.Agent(provider: .claude, models: [ModelMenu.Model(value: "opus", label: "Opus 5.5")]),
  ModelMenu.Agent(
    provider: .antigravity,
    models: [
      ModelMenu.Model(value: "gemini-4-neon", label: "Gemini 4 Neon"),
      ModelMenu.Model(value: "src-1", label: "Source"),
      ModelMenu.Model(value: "last", label: "Last"),
    ]),
]

@MainActor
@Test func modelsComeBeforeTheFilesAndDoNotWaitForThem() async {
  let menu = Menu(models: models)
  menu.source.holds = true
  await menu.type("@s")
  #expect(menu.picks == ["@model:antigravity/src-1"] && menu.completion.notice == nil)
  menu.source.release()
  await menu.settle()
  #expect(menu.picks == ["@model:antigravity/src-1", "@src/a.ts", "@src/b.ts", "@docs/c.md"])
  await menu.type("@zzz")
  #expect(menu.completion.notice == "No matching threads, terminals, models, files, or folders")
  await menu.type("/")
  #expect(menu.picks.allSatisfy { $0.hasPrefix("/") })

  let failing = Menu(models: models)
  failing.source.fails = true
  await failing.type("@op")
  #expect(failing.picks == ["@model:claude/opus"] && failing.completion.notice == nil)
}

private func thread(_ id: String, _ title: String, running: Bool = false, at: String? = nil) -> FoundThread {
  FoundThread(
    threadId: id, title: title, provider: .claude, repository: "app", branch: "main", running: running,
    lastReply: at.map { FoundThread.Reply(text: "Done", at: $0) })
}

@MainActor
@Test func threadsComeFirstAndOnlyAFewBeforeAnythingIsTyped() async {
  let menu = Menu(models: models)
  menu.source.threads = (1...7).map { thread("t-\($0)", "src \($0)") }
  await menu.type("@")
  #expect(menu.picks.prefix(4) == ["@thread:t-1", "@thread:t-2", "@thread:t-3", "@model:claude/opus"])
  #expect(menu.source.own == "own")
  await menu.type("@src")
  #expect(menu.picks.prefix(6).suffix(2) == ["@thread:t-5", "@model:antigravity/src-1"])
  #expect(menu.picks.suffix(2) == ["@src/a.ts", "@src/b.ts"])
}

private let terminals =
  (1...4).map { TerminalName(name: "terminal-\($0)", title: "ターミナル \($0)", run: nil) }
  + [TerminalName(name: "run-7f", title: "実行: dev", run: .running)]

@MainActor
@Test func terminalsAreBetweenTheThreadsAndTheModels() async {
  let menu = Menu(models: models, terminals: terminals)
  menu.source.threads = [thread("t-1", "Fix it")]
  await menu.type("@")
  #expect(
    menu.picks.prefix(5) == [
      "@thread:t-1", "@terminal:terminal-1", "@terminal:terminal-2", "@terminal:terminal-3", "@model:claude/opus",
    ])
  await menu.type("@dev")
  #expect(menu.picks == ["@terminal:run-7f"])
  // The agent's skills are not among them.
  await menu.type("/dev")
  #expect(menu.picks.isEmpty)
}

@MainActor
@Test(arguments: [
  ("", 3), ("ターミナル", 4), ("ターミナル2", 1), ("2", 1), ("terminal", 5), ("terminal-3", 1), ("run", 1), ("実行", 1), ("DEV", 1),
  ("ミナル", 0),
])
func aTerminalIsFoundByTheStartOfAWord(query: String, count: Int) {
  #expect(PromptCompletion.match(terminals, query).count == count)
}

@MainActor
@Test func theHighlightStaysOnTheModelThatThreadsComeInAbove() async {
  let menu = Menu(models: models)
  menu.source.threads = [thread("t-1", "Fix it")]
  menu.source.holds = true
  await menu.type("@")
  menu.completion.move(by: 1)
  menu.source.release()
  await menu.settle()
  #expect(menu.picks.first == "@thread:t-1")
  #expect(menu.completion.picked?.mention.text == "@model:antigravity/gemini-4-neon")
}

@Test(arguments: [
  ("2026-12-27T09:59:30.000Z", "Just now", "たった今"),
  ("2026-12-27T09:48:00.000Z", "12 min ago", "12 分前"),
  ("2026-12-27T07:00:00.000Z", "3 hr ago", "3 時間前"),
  ("2026-12-25T09:00:00.000Z", "2 days ago", "2 日前"),
  ("2026-12-10T12:00:00.000Z", "12/10", "12/10"),
])
func aThreadSaysWhenItWasLastAtWork(at: String, enLabel: String, jaLabel: String) throws {
  let now = try Date("2026-12-27T10:00:00.000Z", strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
  #expect(thread("t-1", "a", at: at).activity(at: now, in: .en) == enLabel)
  #expect(thread("t-1", "a", at: at).activity(at: now, in: .ja) == jaLabel)
  #expect(thread("t-1", "a", running: true, at: at).activity(at: now, in: .en) == "Running")
  #expect(thread("t-1", "a", running: true, at: at).activity(at: now, in: .ja) == "実行中")
  #expect(thread("t-1", "a").activity(at: now) == nil)
}

@MainActor
@Test(arguments: [
  ("", 3), ("GEM", 1), ("neon", 1), ("4", 1), ("gemini4n", 1), ("gemini-4-n", 1), ("model:claude/op", 1), ("emini", 0),
])
func aModelIsFoundByTheStartOfAWord(query: String, count: Int) {
  #expect(PromptCompletion.match(models, query).count == count)
}

@MainActor
@Test func whatWasFoundStaysUntilTheNextIs() async {
  let menu = Menu()
  menu.source.holds = true
  await menu.type("@")
  #expect(menu.completion.notice == "Loading…")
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
  #expect(menu.completion.notice == "No matching threads, terminals, models, files, or folders" && menu.completion.picked == nil)
  await menu.type("/zzz")
  #expect(menu.completion.notice == "No matching skills")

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
