import Foundation
import Testing

@testable import HiramakeCore

@Test func usageIsReadAsTheServerSendsIt() throws {
  let usage = try JSONDecoder().decode([ProviderUsage].self, from: fixtureData("usage"))
  #expect(
    usage == [
      ProviderUsage(windows: [
        UsageWindow(kind: .fiveHour, usedPercent: 76, resetsAt: Date(timeIntervalSince1970: 1_798_109_400)),
        UsageWindow(kind: .weekly, models: "Gemini", usedPercent: 0),
      ]),
      ProviderUsage(windows: [], error: "offline"),
    ])
  #expect(usage[0].windows.map(\.kind) == UsageWindow.Kind.allCases)
}

@Test func theLimitWithTheLeastLeftOfEachSpanIsTheOneToSee() {
  let gemini = [
    UsageWindow(kind: .weekly, models: "Gemini", usedPercent: 12),
    UsageWindow(kind: .fiveHour, models: "Gemini", usedPercent: 0),
  ]
  let others = [
    UsageWindow(kind: .weekly, models: "Claude and GPT", usedPercent: 40),
    UsageWindow(kind: .fiveHour, models: "Claude and GPT", usedPercent: 0),
  ]
  let usage = ProviderUsage(windows: gemini + others)
  #expect(usage.tightest == [gemini[1], others[0]])
  #expect(usage.groups == [gemini.reversed(), others.reversed()])
  #expect(ProviderUsage(windows: gemini.dropLast()).tightest == [gemini[0]])
}

@Test func onlyLittleLeftIsWarnedOf() {
  let levels = [0, 74, 75, 89, 90, 100].map { UsageWindow(kind: .weekly, usedPercent: $0).level }
  #expect(levels == [.normal, .normal, .high, .high, .critical, .critical])
}

@Test func aLineIsOnTheBarWhereTheThreadStops() {
  let line = UsageStopLine(window: .fiveHour, remaining: 10)
  let window = UsageWindow(kind: .fiveHour, usedPercent: 90)
  for display in UsageDisplay.allCases { #expect(display.percent(of: line) == display.percent(of: window)) }
  #expect(UsageDisplay.used.percent(of: line) == 90)
}

@Test func aLimitIsToldByWhatIsUsedOrLeft() {
  let windows = [0, 22, 100].map { UsageWindow(kind: .weekly, usedPercent: $0) }
  #expect(windows.map { UsageDisplay.used.text(of: $0, in: .en) } == ["0%", "22%", "100%"])
  #expect(windows.map { UsageDisplay.remaining.text(of: $0, in: .en) } == ["100% left", "78% left", "0% left"])
  #expect(windows.map { UsageDisplay.remaining.text(of: $0, in: .ja) } == ["残り 100%", "残り 78%", "残り 0%"])
  #expect(windows.map(UsageDisplay.remaining.percent) == [100, 78, 0])
}

@Test func theResetIsToldByTheTimeLeft() {
  let now = Date(timeIntervalSince1970: 1_798_095_000)
  func text(after minutes: Double, in language: AppLanguage) -> String? {
    UsageWindow(kind: .fiveHour, usedPercent: 1, resetsAt: now + minutes * 60).resetText(now: now, in: language)
  }
  #expect(text(after: -1, in: .ja) == "まもなくリセット")
  #expect(text(after: 0, in: .ja) == "まもなくリセット")
  #expect(text(after: 0.5, in: .ja) == "1分後にリセット")
  #expect(text(after: 59, in: .ja) == "59分後にリセット")
  #expect(text(after: 59.5, in: .ja) == "1時間後にリセット")
  #expect(text(after: 3 * 60 + 20, in: .ja) == "3時間20分後にリセット")
  #expect(text(after: 24 * 60, in: .ja) == "1日後にリセット")
  #expect(text(after: (2 * 24 + 4) * 60 + 30, in: .ja) == "2日4時間後にリセット")
  #expect(UsageWindow(kind: .weekly, usedPercent: 0).resetText(in: .ja) == "未使用")
  #expect(UsageWindow(kind: .weekly, usedPercent: 3).resetText(in: .ja) == nil)
  let window = UsageWindow(kind: .fiveHour, usedPercent: 1, resetsAt: now + 200 * 60)
  #expect(window.resetText(now: now, isShort: true, in: .ja) == "3時間20分後")
  #expect(window.resetText(now: now + 200 * 60, isShort: true, in: .ja) == "まもなく")
  #expect(window.resetText(now: now, isShort: true, in: .en) == "in 3h 20m")
  #expect(window.resetText(now: now + 200 * 60, isShort: true, in: .en) == "Soon")

  #expect(text(after: 0, in: .en) == "Resets soon")
  #expect(text(after: 0.5, in: .en) == "Resets in 1m")
  #expect(text(after: 3 * 60 + 20, in: .en) == "Resets in 3h 20m")
  #expect(text(after: (2 * 24 + 4) * 60 + 30, in: .en) == "Resets in 2d 4h")
  #expect(UsageWindow(kind: .weekly, usedPercent: 0).resetText(in: .en) == "Unused")
}

@Test func aRowOpensOnlyForWhatItDoesNotTell() {
  func details(_ windows: [UsageWindow]) -> [UsageWindow] {
    UsageOverviewRow(provider: .claude, usage: ProviderUsage(windows: windows)).details
  }
  let fiveHour = UsageWindow(kind: .fiveHour, usedPercent: 42)
  let weekly = UsageWindow(kind: .weekly, usedPercent: 61)
  let fable = UsageWindow(kind: .weekly, models: "Fable", usedPercent: 18)
  let tighter = UsageWindow(kind: .weekly, models: "Fable", usedPercent: 80)
  #expect(details([fiveHour, weekly]) == [])
  #expect(details([fiveHour, weekly, fable]) == [fable])
  // The row tells of the tighter one, without its name.
  #expect(details([fiveHour, weekly, tighter]) == [weekly, tighter])
  // Nor does it name the models where there are no others.
  let gemini = UsageWindow(kind: .weekly, models: "Gemini", usedPercent: 12)
  #expect(details([gemini]) == [gemini])
  #expect(details([gemini, fable]) == [gemini, fable])
  #expect(UsageOverviewRow(provider: .claude, usage: nil).details.isEmpty)
}

@MainActor
@Test func theKeysGoThroughTheRowsThatOpen() {
  func row(_ provider: ProviderKind, models: String?) -> UsageOverviewRow {
    let windows = [UsageWindow(kind: .weekly, models: models, usedPercent: 12)]
    return UsageOverviewRow(provider: provider, usage: ProviderUsage(windows: windows))
  }
  let rows = [row(.claude, models: "Fable"), row(.antigravity, models: "Gemini"), row(.grok, models: nil)]
  let picking = UsageOverviewPicking()
  picking.pick(in: rows)
  #expect(picking.opened == nil)

  picking.move(by: -1, in: rows)
  #expect(picking.highlighted == .antigravity)
  picking.move(by: 1, in: rows)
  #expect(picking.highlighted == .claude)
  picking.pick(in: rows)
  #expect(picking.opened == .claude)
  picking.move(by: 1, in: rows)
  picking.pick(in: rows)
  #expect(picking.opened == .antigravity)
  picking.pick(in: rows)
  #expect(picking.opened == nil)

  // The pointer leaves a row after it has come to the next.
  picking.point(at: .claude, isOn: true)
  picking.point(at: .antigravity, isOn: false)
  #expect(picking.highlighted == .claude)
  picking.point(at: .claude, isOn: false)
  #expect(picking.highlighted == nil)

  picking.move(by: 1, in: [rows[2]])
  #expect(picking.highlighted == nil)
}

@Test func theListOpensAboveItsButtonAndOnTheScreen() {
  let screen = CGRect(x: 0, y: 30, width: 1400, height: 870)
  let button = CGRect(x: 176, y: 780, width: 28, height: 28)
  let area = UsageOverviewLayout(
    button: button, window: CGRect(x: 100, y: 100, width: 1000, height: 700), screen: screen
  ).area
  #expect(area.minX == 108)
  #expect(area.maxY == button.minY - 6)
  #expect(area.width == UsageOverviewLayout.width)

  // A window that is partly off the screen, on either side, and one that is at its top.
  let left = CGRect(x: -60, y: 30, width: 1000, height: 400)
  let top = UsageOverviewLayout(button: CGRect(x: 16, y: 390, width: 28, height: 28), window: left, screen: screen).area
  #expect(top.minX == 8)
  #expect(top.minY == 38)
  let right = CGRect(x: 1300, y: 100, width: 1000, height: 700)
  #expect(UsageOverviewLayout(button: button, window: right, screen: screen).area.maxX == 1392)
}

private actor FakeSource: UsageSource {
  private(set) var reads: [ProviderKind] = []
  private var answers: [ProviderKind: ProviderUsage]

  init(_ answers: [ProviderKind: ProviderUsage]) { self.answers = answers }

  func set(_ answer: ProviderUsage?, for provider: ProviderKind) { answers[provider] = answer }

  func usage(of provider: ProviderKind) throws -> ProviderUsage {
    reads.append(provider)
    guard let answer = answers[provider] else { throw URLError(.cannotConnectToHost) }
    return answer
  }
}

/// Answers only once it is told what.
private actor SlowSource: UsageSource {
  private var waiting: [ProviderKind: CheckedContinuation<ProviderUsage, any Error>] = [:]

  func usage(of provider: ProviderKind) async throws -> ProviderUsage {
    try await withCheckedThrowingContinuation { waiting[provider] = $0 }
  }

  func answer(_ provider: ProviderKind, _ result: Result<ProviderUsage, any Error>) async {
    while waiting[provider] == nil { await Task.yield() }
    waiting.removeValue(forKey: provider)?.resume(with: result)
  }
}

@MainActor
@Suite struct UsageStoreTests {
  private let used = ProviderUsage(windows: [UsageWindow(kind: .weekly, usedPercent: 22)])

  @Test func onlyTheShownAgentIsAskedAndWhatIsKnownStays() async {
    let source = FakeSource([.claude: used])
    let store = UsageStore()
    store.connect(to: source)
    store.refresh()
    await store.settle()
    #expect(await source.reads.isEmpty)

    store.show([.claude])
    // Already on its way, and showing the same agent again does not ask twice.
    store.show([.claude])
    store.refresh()
    await store.settle()
    #expect(store.usage == [.claude: used])
    #expect(await source.reads == [.claude])

    await source.set(nil, for: .claude)
    await source.set(ProviderUsage(windows: []), for: .antigravity)
    store.refresh()
    await store.settle()
    #expect(store.usage == [.claude: used])
    #expect(await source.reads == [.claude, .claude])

    store.show([.antigravity])
    await store.settle()
    #expect(store.usage == [.claude: used, .antigravity: ProviderUsage(windows: [])])
    #expect(store.usage[.antigravity]?.isEmpty == true)
    #expect(await source.reads == [.claude, .claude, .antigravity])
  }

  @Test func showingInTheBackgroundWaitsForARefresh() async {
    let source = FakeSource([.claude: used])
    let store = UsageStore()
    store.connect(to: source, refresh: false)
    store.show([.claude], refresh: false)
    await store.settle()
    #expect(await source.reads.isEmpty)

    store.refresh()
    await store.settle()
    #expect(store.usage == [.claude: used])
    #expect(await source.reads == [.claude])
  }

  @Test func theListOfAllAsksOnlyOnce() async {
    let source = FakeSource([.claude: used, .antigravity: used, .grok: ProviderUsage(windows: [])])
    let store = UsageStore()
    store.connect(to: source)
    store.show([.claude])
    store.ask(ProviderKind.allCases)
    #expect(store.isAsking)
    await store.settle()
    #expect(!store.isAsking)
    #expect(await source.reads.sorted { $0.rawValue < $1.rawValue } == [.antigravity, .claude, .grok])

    store.refresh()
    await store.settle()
    #expect(await source.reads.count == 4)
    #expect(await source.reads.last == .claude)
    // Without limits there is nothing to tell.
    #expect(store.overview(installed: []).map(\.provider) == [.claude, .antigravity])
  }

  @Test func theListHasAnInstalledAgentFromTheStart() async {
    let source = SlowSource()
    let store = UsageStore(moment: .zero)
    store.connect(to: source)
    #expect(store.overview(installed: [.claude, .grok]).isEmpty)
    store.ask(ProviderKind.allCases)
    #expect(
      store.overview(installed: [.claude, .grok]) == [
        UsageOverviewRow(provider: .claude, usage: nil), UsageOverviewRow(provider: .grok, usage: nil),
      ])

    await source.answer(.claude, .success(used))
    await source.answer(.antigravity, .success(used))
    await source.answer(.grok, .failure(URLError(.cannotConnectToHost)))
    await store.settle()
    #expect(
      store.overview(installed: [.claude, .grok]) == [
        UsageOverviewRow(provider: .claude, usage: used), UsageOverviewRow(provider: .antigravity, usage: used),
      ])
  }

  @Test func anAgentThatCouldNotBeAskedIsInTheList() async {
    let failed = ProviderUsage(windows: [], error: "offline")
    let store = UsageStore()
    store.connect(to: FakeSource([.claude: used, .grok: failed]))
    store.ask(ProviderKind.allCases)
    await store.settle()
    #expect(
      store.overview(installed: []) == [
        UsageOverviewRow(provider: .claude, usage: used), UsageOverviewRow(provider: .grok, usage: failed),
      ])
  }

  @Test func whatIsKnownIsWaitedForToo() async {
    let source = SlowSource()
    let store = UsageStore(moment: .zero)
    store.connect(to: source)
    store.ask([.claude])
    await source.answer(.claude, .success(used))
    await store.settle()
    #expect(store.waiting.isEmpty)

    store.ask([.claude])
    while store.waiting.isEmpty { await Task.yield() }
    #expect(store.waiting == [.claude])
    #expect(store.loading.isEmpty)
    #expect(store.usage == [.claude: used])
    await source.answer(.claude, .success(used))
    await store.settle()
    #expect(store.waiting.isEmpty)
  }

  @Test func withoutAServerNothingIsKnownAndReconnectAsksTheShownAgent() async {
    let source = FakeSource([.claude: used])
    let store = UsageStore()
    store.show([.claude])
    store.connect(to: source)
    await store.settle()
    #expect(store.usage == [.claude: used])

    store.connect(to: nil)
    store.refresh()
    await store.settle()
    #expect(store.usage.isEmpty)

    store.connect(to: source)
    await store.settle()
    #expect(store.usage == [.claude: used])
    #expect(await source.reads == [.claude, .claude])
  }

  @Test func anAgentIsLoadingUntilItsFirstAnswer() async {
    let source = SlowSource()
    let store = UsageStore(moment: .zero)
    store.connect(to: source)
    store.show([.claude])
    #expect(store.loading.isEmpty)
    while store.loading.isEmpty { await Task.yield() }
    #expect(store.loading == [.claude])

    // Without an answer there is nothing to wait for until it is asked again.
    await source.answer(.claude, .failure(URLError(.cannotConnectToHost)))
    await store.settle()
    #expect(store.loading.isEmpty)
    #expect(store.usage.isEmpty)

    store.refresh()
    while store.loading.isEmpty { await Task.yield() }
    await source.answer(.claude, .success(used))
    await store.settle()
    #expect(store.loading.isEmpty)
    #expect(store.usage == [.claude: used])
  }

  /// Also one without limits, or its line would come and go with each read.
  @Test(arguments: [[UsageWindow(kind: .weekly, usedPercent: 22)], []])
  func anAgentThatHasAnsweredIsNotLoadingAgain(windows: [UsageWindow]) async {
    let source = SlowSource()
    let store = UsageStore(moment: .zero)
    store.connect(to: source)
    store.show([.claude])
    await source.answer(.claude, .success(ProviderUsage(windows: windows)))
    await store.settle()

    // The other one tells when both would be.
    store.show([.claude, .grok])
    while !store.loading.contains(.grok) { await Task.yield() }
    for _ in 0..<100 { await Task.yield() }
    #expect(store.loading == [.grok])
    for provider in [ProviderKind.claude, .grok] { await source.answer(provider, .success(used)) }
    await store.settle()
  }

  @Test func aQuickAnswerIsNotWaitedFor() async {
    let source = SlowSource()
    let store = UsageStore(moment: .seconds(60))
    store.connect(to: source)
    store.show([.claude])
    await source.answer(.claude, .success(used))
    await store.settle()
    #expect(store.loading.isEmpty)
    #expect(store.usage == [.claude: used])
  }

  /// Whether it was told to be loading before, or only would have been.
  @Test(arguments: [Duration.zero, .seconds(60)])
  func nothingIsLoadingOnceTheServerIsGone(moment: Duration) async {
    let source = SlowSource()
    let store = UsageStore(moment: moment)
    store.connect(to: source)
    store.show([.claude])
    while moment == .zero && store.loading.isEmpty { await Task.yield() }
    let read = store.reads[.claude]
    store.connect(to: nil)
    #expect(!store.isConnected)
    #expect(!store.isAsking)
    #expect(store.waiting.isEmpty)
    await source.answer(.claude, .success(used))
    await read?.value
    #expect(!store.isAsking)
    #expect(store.waiting.isEmpty)
    #expect(store.usage.isEmpty)
  }
}
