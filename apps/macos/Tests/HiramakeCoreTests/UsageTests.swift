import Foundation
import Testing

@testable import HiramakeCore

@Test func usageIsReadAsTheServerSendsIt() throws {
  let file = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "Fixtures/usage.json")
  let usage = try JSONDecoder().decode([ProviderUsage].self, from: Data(contentsOf: file))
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

@Test func theResetIsToldWithItsDayUnlessItIsToday() throws {
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = try #require(TimeZone(identifier: "Asia/Tokyo"))
  let now = Date(timeIntervalSince1970: 1_798_095_000)  // 2026-12-24 15:50
  func text(after hours: Double, used: Int = 1) -> String? {
    UsageWindow(kind: .fiveHour, usedPercent: used, resetsAt: now + hours * 3600)
      .resetText(now: now, calendar: calendar)
  }
  #expect(text(after: 4) == "19:50 にリセット")
  #expect(text(after: 17) == "12月25日(金) 08:50 にリセット")
  #expect(UsageWindow(kind: .weekly, usedPercent: 0).resetText() == "未使用")
  #expect(UsageWindow(kind: .weekly, usedPercent: 3).resetText() == nil)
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

@MainActor
@Suite struct UsageStoreTests {
  private let used = ProviderUsage(windows: [UsageWindow(kind: .weekly, usedPercent: 22)])

  @Test func whatIsKnownStaysUntilThereIsSomethingNewer() async {
    let source = FakeSource([.claude: used])
    let store = UsageStore()
    store.connect(to: source)
    // They are on their way already.
    store.refresh()
    await store.settle()
    #expect(store.usage == [.claude: used])
    #expect(await source.reads.count == ProviderKind.allCases.count)

    await source.set(nil, for: .claude)
    await source.set(ProviderUsage(windows: []), for: .antigravity)
    store.refresh()
    await store.settle()
    #expect(store.usage == [.claude: used, .antigravity: ProviderUsage(windows: [])])
    #expect(store.usage[.antigravity]?.isEmpty == true)
  }

  @Test func withoutAServerNothingIsKnown() async {
    let store = UsageStore()
    store.connect(to: FakeSource([.claude: used]))
    await store.settle()
    store.connect(to: nil)
    store.refresh()
    await store.settle()
    #expect(store.usage.isEmpty)
  }
}
