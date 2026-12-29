import HiramakeCore
import SwiftUI

/// What is used of the user's plan with the agent that is written to, in the line below the card. A press tells more of
/// it. Empty for an agent without limits.
struct UsageLine: View {
  /// Of the line that the page has below the card (`ThreadFooter`).
  nonisolated static let height: CGFloat = 32

  let provider: ProviderKind
  let usage: ProviderUsage?
  let display: UsageDisplay
  /// Where the thread is to stop.
  let lines: [UsageStopLine]
  /// Without them only the numbers are there, as there is little room.
  let hasBars: Bool
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    ZStack {
      if let usage, !usage.isEmpty {
        UsageButton(provider: provider, usage: usage, display: display, lines: lines, hasBars: hasBars)
          .transition(.opacity)
      }
    }
    .frame(height: Self.height)
    .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: usage?.isEmpty ?? true)
  }
}

private struct UsageButton: View {
  @Environment(Preferences.self) private var preferences
  let provider: ProviderKind
  let usage: ProviderUsage
  let display: UsageDisplay
  let lines: [UsageStopLine]
  let hasBars: Bool
  @State private var isHovered = false
  @State private var isOpen = false

  var body: some View {
    let language = preferences.language
    let s = language.strings.usage
    let providerUsageLabel = s.providerUsage(provider: provider.label)
    Button {
      isOpen.toggle()
    } label: {
      HStack(spacing: 12) {
        if usage.windows.isEmpty {
          Text(s.unavailable)
        } else {
          ForEach(usage.tightest, id: \.kind) { window in
            HStack(spacing: 5) {
              Text(window.kind.label(in: language))
              if hasBars { UsageBar(window: window, display: display, line: lines.of(window)).frame(width: 32) }
              Text("\(display.percent(of: window))%").monospacedDigit()
                .foregroundStyle(window.level.textColor ?? Flexoki.tx2)
            }
          }
        }
      }
      .font(.system(size: 11))
      .foregroundStyle(Flexoki.tx2)
      .fixedSize()
      // The text ends where that at the line's other end begins.
      .padding(.horizontal, 8)
      .frame(height: 24)
      .background(isHovered || isOpen ? Flexoki.ui : .clear, in: .rect(cornerRadius: 8))
      .contentShape(.rect)
      .animation(.easeOut(duration: isHovered ? 0.12 : 0.2), value: isHovered)
    }
    .buttonStyle(.plain)
    .onHover { isHovered = $0 }
    .help(providerUsageLabel)
    .instantPopover(isPresented: $isOpen, edge: .maxY) {
      UsageDetails(provider: provider, usage: usage, display: display, lines: lines, language: language)
    }
    .accessibilityLabel(providerUsageLabel)
    .accessibilityValue(
      usage.windows.isEmpty
        ? s.unavailableShort
        : usage.tightest.map { window in
          let told = "\(window.kind.label(in: language)) \(display.text(of: window, in: language))"
          guard let line = lines.of(window) else { return told }
          return told + s.listSeparator + s.stopsAt(percent: "\(line.remaining)")
        }.joined(separator: s.listSeparator))
  }
}

extension [UsageStopLine] {
  fileprivate func of(_ window: UsageWindow) -> UsageStopLine? { first { $0.window == window.kind } }
}

private struct UsageBar: View {
  let window: UsageWindow
  let display: UsageDisplay
  /// Marked on the bar, a little taller than it.
  let line: UsageStopLine?

  var body: some View {
    Capsule()
      .fill(Flexoki.ui3)
      .frame(height: 3)
      .overlay(alignment: .leading) {
        GeometryReader { bar in
          // Never too short to be seen as one.
          let percent = display.percent(of: window)
          let width = percent == 0 ? 0 : max(3, bar.size.width * Double(percent) / 100)
          Capsule().fill(window.level.barColor).frame(width: width)
          if let line {
            Capsule()
              .fill(Flexoki.tx)
              .frame(width: 1.5, height: 9)
              .position(x: bar.size.width * Double(display.percent(of: line)) / 100, y: bar.size.height / 2)
          }
        }
      }
  }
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
  let provider: ProviderKind
  let usage: ProviderUsage
  let display: UsageDisplay
  let lines: [UsageStopLine]
  let language: AppLanguage

  var body: some View {
    let s = language.strings.usage
    VStack(alignment: .leading, spacing: 14) {
      HStack(spacing: 8) {
        ProviderLogo(provider: provider, size: 16)
        Text(s.providerUsage(provider: provider.label)).font(.system(size: 13, weight: .medium))
      }
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isHeader)
      ForEach(usage.groups, id: \.first?.models) { windows in
        // The time left goes on while it is open.
        TimelineView(.everyMinute) {
          UsageGroup(windows: windows, display: display, lines: lines, language: language, now: $0.date)
        }
      }
      if let error = usage.error {
        Text(usage.windows.isEmpty ? error : s.staleError(error: error))
          .font(.system(size: 12))
          .foregroundStyle(Flexoki.reTx)
          .fixedSize(horizontal: false, vertical: true)
          .textSelection(.enabled)
      }
    }
    .foregroundStyle(Flexoki.tx)
    .padding(16)
    .frame(width: 260, alignment: .leading)
    .popoverGround()
  }
}

/// The limits that some models share, under their name if they are not for all.
private struct UsageGroup: View {
  let windows: [UsageWindow]
  let display: UsageDisplay
  let lines: [UsageStopLine]
  let language: AppLanguage
  let now: Date

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if let models = windows.first?.models {
        Text(models).font(.system(size: 12)).foregroundStyle(Flexoki.tx2).accessibilityAddTraits(.isHeader)
      }
      ForEach(Array(windows.enumerated()), id: \.offset) { _, window in
        VStack(alignment: .leading, spacing: 5) {
          HStack(spacing: 4) {
            Text(window.kind.label(in: language)).foregroundStyle(Flexoki.tx2)
            Spacer(minLength: 0)
            Text(display.text(of: window, in: language)).monospacedDigit()
              .foregroundStyle(window.level.textColor ?? Flexoki.tx)
          }
          .font(.system(size: 12))
          UsageBar(window: window, display: display, line: lines.of(window))
          HStack(spacing: 8) {
            if let reset = window.resetText(now: now, in: language) { Text(reset) }
            Spacer(minLength: 0)
            if let line = lines.of(window) { Text(language.strings.usage.stopsAt(percent: "\(line.remaining)")) }
          }
          .font(.system(size: 11))
          .monospacedDigit()
          .foregroundStyle(Flexoki.tx2)
        }
        .accessibilityElement(children: .combine)
      }
    }
  }
}
