import Testing

@testable import HiramakeCore

private func context(_ percent: Int, autoCompact: Bool? = true) -> ContextUsage {
  ContextUsage(usedTokens: percent * 1000, maxTokens: 100_000, autoCompact: autoCompact, parts: nil)
}

@Test func theContextIsToldInPercentOnlyOnceMuchOfItIsUsed() {
  #expect([0, 74, 75, 120].map { context($0).percent } == [0, 74, 75, 100])
  #expect([0, 74, 75, 100].map { context($0).showsPercent } == [false, false, true, true])
  #expect(ContextUsage(usedTokens: 99_999, maxTokens: 100_000, autoCompact: true, parts: nil).percent == 99)
  #expect(ContextUsage(usedTokens: 5, maxTokens: 0, autoCompact: nil, parts: nil).percent == 0)
}

@Test func aFullContextIsCriticalOnlyIfItIsNotCompacted() {
  #expect([89, 90, 100].map { context($0).level } == [.normal, .high, .high])
  #expect(context(90, autoCompact: nil).level == .high)
  #expect([89, 90].map { context($0, autoCompact: false).level } == [.normal, .critical])
}

@Test func theContextSaysWhatItsLimitIs() {
  #expect(context(62).limitText(in: .en) == "Auto-compacts at 62k / 100k")
  #expect(context(62, autoCompact: false).limitText(in: .en) == "62k / 100k (auto-compact off)")
  #expect(context(62, autoCompact: nil).limitText(in: .en) == "62k / 100k tokens")
  #expect(context(62).limitText(in: .ja) == "62k / 100k で自動圧縮")
  #expect(context(62, autoCompact: false).limitText(in: .ja) == "62k / 100k（自動圧縮はオフ）")
  #expect(context(62, autoCompact: nil).limitText(in: .ja) == "62k / 100k トークン")
}

/// The same numbers as in `apps/web/test/timeline.test.ts`.
@Test func tokensAreToldInThousandsAndMillions() {
  let texts = [0, 950, 1000, 23_600, 999_600, 1_048_576, 1_260_000].map(ContextUsage.tokenText)
  #expect(texts == ["0", "950", "1k", "24k", "1M", "1M", "1.3M"])
}
