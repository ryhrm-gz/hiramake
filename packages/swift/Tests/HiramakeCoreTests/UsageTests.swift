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

  #expect(text(after: 0, in: .en) == "Resets soon")
  #expect(text(after: 0.5, in: .en) == "Resets in 1m")
  #expect(text(after: 3 * 60 + 20, in: .en) == "Resets in 3h 20m")
  #expect(text(after: (2 * 24 + 4) * 60 + 30, in: .en) == "Resets in 2d 4h")
  #expect(UsageWindow(kind: .weekly, usedPercent: 0).resetText(in: .en) == "Unused")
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
    #expect(store.loading.isEmpty)
    await source.answer(.claude, .success(used))
    await read?.value
    #expect(store.loading.isEmpty)
    #expect(store.usage.isEmpty)
  }
}
