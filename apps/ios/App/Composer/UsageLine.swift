import HiramakeCore
import SwiftUI

/// What is used of the user's plan with the agent that is written to, in the line below the card. A press tells more of
/// it. Empty for an agent without limits.
struct UsageLine: View {
  /// Of the line that the page has below the card (`ThreadFooter`).
  static let height: CGFloat = 32

  @Environment(Preferences.self) private var preferences
  let provider: ProviderKind
  let usage: ProviderUsage?
  /// Where the thread is to stop.
  let lines: [UsageStopLine]
  @State private var isOpen = false

  var body: some View {
    ZStack {
      if let usage, !usage.isEmpty { button(usage) }
    }
    .frame(height: Self.height)
  }

  private func button(_ usage: ProviderUsage) -> some View {
    let language = preferences.language
    let s = language.strings.usage
    let display = preferences.usageDisplay
    return Button {
      isOpen = true
    } label: {
      HStack(spacing: 10) {
        if usage.windows.isEmpty {
          Text(s.unavailableShort)
        } else {
          ForEach(usage.tightest, id: \.kind) { window in
            HStack(spacing: 4) {
              Text(window.kind.label(in: language))
              Text("\(display.percent(of: window))%").monospacedDigit()
                .foregroundStyle(window.level.textColor ?? Flexoki.tx2)
            }
          }
        }
      }
      .font(.system(size: 11))
      .foregroundStyle(Flexoki.tx2)
      .fixedSize()
      .padding(.horizontal, 8)
      .frame(height: Self.height)
      .contentShape(.rect)
    }
    .popover(isPresented: $isOpen) {
      UsageDetails(provider: provider, usage: usage, lines: lines).presentationCompactAdaptation(.popover)
    }
    .accessibilityLabel(s.providerUsage(provider: provider.label))
    .accessibilityValue(
      usage.windows.isEmpty
        ? s.unavailableShort
        : usage.tightest.map { "\($0.kind.label(in: language)) \(display.text(of: $0, in: language))" }
          .joined(separator: s.listSeparator))
  }
}

extension [UsageStopLine] {
  fileprivate func of(_ window: UsageWindow) -> UsageStopLine? { first { $0.window == window.kind } }
}

extension UsageWindow.Level {
  /// Only once there is little left.
  fileprivate var textColor: Color? {
    switch self {
    case .normal: nil
    case .high: Flexoki.orTx
    case .critical: Flexoki.reTx
    }
  }

  fileprivate var barColor: Color {
    switch self {
    case .normal: Flexoki.tx2
    case .high: Flexoki.or
    case .critical: Flexoki.re
    }
  }
}

/// Every limit of the plan, with in how long it starts over.
private struct UsageDetails: View {
  @Environment(Preferences.self) private var preferences
  let provider: ProviderKind
  let usage: ProviderUsage
  let lines: [UsageStopLine]

  var body: some View {
    let s = preferences.language.strings.usage
    VStack(alignment: .leading, spacing: 16) {
      HStack(spacing: 8) {
        ProviderLogo(provider: provider)
        Text(s.providerUsage(provider: provider.label)).font(.subheadline.weight(.medium))
      }
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isHeader)
      ForEach(usage.groups, id: \.first?.models) { windows in
        // The time left goes on while it is open.
        TimelineView(.everyMinute) { context in
          VStack(alignment: .leading, spacing: 12) {
            if let models = windows.first?.models { Text(models).font(.footnote).foregroundStyle(Flexoki.tx2) }
            ForEach(Array(windows.enumerated()), id: \.offset) { row($0.element, now: context.date) }
          }
        }
      }
      if let error = usage.error {
        Text(usage.windows.isEmpty ? error : s.staleError(error: error))
          .font(.footnote)
          .foregroundStyle(Flexoki.reTx)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
    .foregroundStyle(Flexoki.tx)
    .padding(20)
    .frame(width: 300, alignment: .leading)
  }

  private func row(_ window: UsageWindow, now: Date) -> some View {
    let language = preferences.language
    let display = preferences.usageDisplay
    let line = lines.of(window)
    return VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text(window.kind.label(in: language)).foregroundStyle(Flexoki.tx2)
        Spacer(minLength: 8)
        Text(display.text(of: window, in: language)).foregroundStyle(window.level.textColor ?? Flexoki.tx)
      }
      .font(.footnote)
      bar(window, line)
      HStack {
        if let reset = window.resetText(now: now, in: language) { Text(reset) }
        Spacer(minLength: 8)
        if let line { Text(language.strings.usage.stopsAt(percent: "\(line.remaining)")) }
      }
      .font(.caption)
      .foregroundStyle(Flexoki.tx2)
    }
    .monospacedDigit()
    .accessibilityElement(children: .combine)
  }

  private func bar(_ window: UsageWindow, _ line: UsageStopLine?) -> some View {
    let display = preferences.usageDisplay
    let percent = display.percent(of: window)
    return Capsule().fill(Flexoki.ui3).frame(height: 4).overlay(alignment: .leading) {
      GeometryReader { bar in
        // Never too short to be seen as one.
        Capsule().fill(window.level.barColor)
          .frame(width: percent == 0 ? 0 : max(4, bar.size.width * Double(percent) / 100))
        if let line {
          Capsule().fill(Flexoki.tx).frame(width: 2, height: 10)
            .position(x: bar.size.width * Double(display.percent(of: line)) / 100, y: bar.size.height / 2)
        }
      }
    }
  }
}
