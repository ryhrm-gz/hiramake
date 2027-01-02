import HiramakeCore
import SwiftUI

/// What is used of the user's plans with all agents, in a card that a button in the sidebar's footer opens. The agents are
/// asked as it opens, and not again while it is there.
@MainActor
final class UsageOverviewPopup {
  let popup = MenuPopup()

  func toggle(usage: UsageStore, settings: SettingsStore, preferences: Preferences) {
    guard let place = popup.toggled() else { return }
    usage.ask(ProviderKind.allCases)
    let picking = UsageOverviewPicking()
    popup.open(
      UsageOverview(usage: usage, settings: settings, picking: picking).environment(preferences),
      area: UsageOverviewLayout(button: place.button, window: place.window, screen: place.screen).area,
      onKey: { [popup] event in
        guard let key = MenuKey(event) else { return false }
        switch key {
        case .up: picking.move(by: -1, in: usage.overview(by: settings))
        case .down: picking.move(by: 1, in: usage.overview(by: settings))
        case .left, .right: break
        case .pick: picking.pick(in: usage.overview(by: settings))
        case .close: popup.close()
        }
        return true
      },
      onPointer: { _, _ in })
  }
}

extension UsageStore {
  /// With what the settings know of the agents that are installed.
  fileprivate func overview(by settings: SettingsStore) -> [UsageOverviewRow] {
    overview(installed: Set(ProviderKind.allCases.filter { settings.agentClis[$0]?.version != nil }))
  }
}

private struct UsageOverview: View {
  @Environment(Preferences.self) private var preferences
  let usage: UsageStore
  let settings: SettingsStore
  let picking: UsageOverviewPicking
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    let language = preferences.language
    let rows = usage.overview(by: settings)
    VStack(spacing: 0) {
      UsageOverviewHeading(isWaiting: !usage.waiting.isEmpty, language: language)
      if rows.isEmpty {
        NoUsage(isConnected: usage.isConnected, isAsking: usage.isAsking, language: language)
      } else {
        UsageColumns(language: language)
        // They only scroll where there is little room above the button, as in a low window at the top of the screen.
        ViewThatFits(in: .vertical) {
          items(rows, language: language)
          ScrollView { items(rows, language: language) }
        }
      }
    }
    .padding(8)
    .foregroundStyle(Flexoki.tx)
    .frame(width: UsageOverviewLayout.width)
    .glassCard()
    .animation(reduceMotion ? nil : .smooth(duration: 0.2), value: picking.opened)
    // It was opened while there was no server to ask.
    .onChange(of: usage.isConnected) { if usage.isConnected { usage.ask(ProviderKind.allCases) } }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
    .padding(MenuPopup.margin)
  }

  private func items(_ rows: [UsageOverviewRow], language: AppLanguage) -> some View {
    // The time left goes on while it is open.
    TimelineView(.everyMinute) { timeline in
      VStack(spacing: 0) {
        ForEach(rows) { row in
          UsageOverviewItem(
            row: row, display: preferences.usageDisplay, language: language, now: timeline.date,
            isOpen: picking.opened == row.provider, isHighlighted: picking.highlighted == row.provider
          ) {
            picking.toggle(row.provider)
          }
          .onHover { if !row.details.isEmpty { picking.point(at: row.provider, isOn: $0) } }
        }
      }
    }
  }
}

private struct UsageOverviewHeading: View {
  let isWaiting: Bool
  let language: AppLanguage

  var body: some View {
    HStack {
      Text(language.strings.usage.title).font(.system(size: 13, weight: .medium)).accessibilityAddTraits(.isHeader)
      Spacer(minLength: 0)
      // What is there meanwhile may be from a while ago.
      if isWaiting { LoadingIcon().accessibilityLabel(language.strings.common.loading) }
    }
    .padding(.horizontal, 8)
    .frame(height: 28)
  }
}

private struct NoUsage: View {
  let isConnected: Bool
  let isAsking: Bool
  let language: AppLanguage

  var body: some View {
    let s = language.strings
    Text(!isConnected ? s.common.waitingForServer : isAsking ? s.common.loading : s.usage.nothingToShow)
      .font(.system(size: 12))
      .foregroundStyle(Flexoki.tx2)
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 8)
      .padding(.vertical, 6)
  }
}

/// The columns of the table: the agent, a span of time each, and the mark of a row that opens.
private struct UsageColumnsLayout<Name: View, Cell: View, Mark: View>: View {
  @ViewBuilder let name: Name
  @ViewBuilder let cell: (UsageWindow.Kind) -> Cell
  @ViewBuilder let mark: Mark

  var body: some View {
    HStack(spacing: 12) {
      name.frame(maxWidth: .infinity, alignment: .leading)
      // In a stack each keeps its room also without anything in it.
      ForEach(UsageWindow.Kind.allCases, id: \.self) { kind in
        ZStack { cell(kind) }.frame(width: 76, alignment: .trailing)
      }
      ZStack { mark }.frame(width: 12)
    }
    .padding(.horizontal, 8)
  }
}

private struct UsageColumns: View {
  let language: AppLanguage

  var body: some View {
    UsageColumnsLayout {
      Color.clear
    } cell: {
      Text($0.label(in: language)).font(.system(size: 11)).foregroundStyle(Flexoki.tx2)
    } mark: {
      Color.clear
    }
    .frame(height: 20)
    // Each row names them itself.
    .accessibilityHidden(true)
  }
}

/// An agent with the limit of each span that has the least left, and below it the others once it is opened. All of it is
/// the button: as it opens upwards, the pointer is then on the details.
private struct UsageOverviewItem: View {
  let row: UsageOverviewRow
  let display: UsageDisplay
  let language: AppLanguage
  let now: Date
  let isOpen: Bool
  let isHighlighted: Bool
  let onToggle: () -> Void

  var body: some View {
    let details = row.details
    if details.isEmpty {
      content(details: [])
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isStaticText)
        .modifier(Told(row: row, display: display, language: language, now: now))
    } else {
      let s = language.strings.sidebar
      Button(action: onToggle) {
        content(details: details)
          .background(isHighlighted ? Flexoki.tx.opacity(0.08) : .clear, in: .rect(cornerRadius: 8))
          .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityElement(children: .ignore)
      .accessibilityAddTraits(.isButton)
      .accessibilityAction(.default, onToggle)
      .modifier(
        Told(row: row, display: display, language: language, now: now, state: isOpen ? s.expanded : s.collapsed))
    }
  }

  private func content(details: [UsageWindow]) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      UsageColumnsLayout {
        HStack(spacing: 8) {
          ProviderLogo(provider: row.provider, size: 14)
          Text(row.provider.label).font(.system(size: 13, weight: .medium)).lineLimit(1)
        }
      } cell: { kind in
        if let usage = row.usage {
          if let window = usage.tightest.first(where: { $0.kind == kind }) {
            UsageCell(window: window, display: display, language: language, now: now)
          }
        } else if row.provider.usageWindows.contains(kind) {
          UsageCellPlaceholder()
        }
      } mark: {
        if !details.isEmpty {
          PageIcon.chevronRight.image(size: 12)
            .foregroundStyle(Flexoki.tx2)
            .rotationEffect(.degrees(isOpen ? 90 : 0))
        }
      }
      .padding(.vertical, 8)
      VStack(alignment: .leading, spacing: 0) {
        if isOpen {
          Grid(horizontalSpacing: 8, verticalSpacing: 0) {
            ForEach(Array(details.enumerated()), id: \.offset) { _, window in
              UsageDetailRow(window: window, display: display, language: language, now: now)
            }
          }
        }
        if let text = row.usage?.errorText(in: language) {
          Text(text)
            .font(.system(size: 11))
            .foregroundStyle(Flexoki.reTx)
            .lineLimit(3)
            .help(text)
        }
      }
      // In line with the agent's name.
      .padding(.leading, 30)
      .padding(.trailing, 8)
      .padding(.bottom, isOpen || row.usage?.error != nil ? 8 : 0)
    }
  }
}

/// What VoiceOver says of a row.
private struct Told: ViewModifier {
  let row: UsageOverviewRow
  let display: UsageDisplay
  let language: AppLanguage
  let now: Date
  /// Of one that opens.
  var state: String?

  func body(content: Content) -> some View {
    content
      .accessibilityLabel(language.strings.usage.providerUsage(provider: row.provider.label))
      .accessibilityValue((values + [row.usage?.errorText(in: language), state].compactMap(\.self)).joined(separator: separator))
  }

  private var separator: String { language.strings.usage.listSeparator }

  private var values: [String] {
    guard let usage = row.usage else { return [language.strings.common.loading] }
    // Those of the row are among the details, by their names.
    let isOpen = state == language.strings.sidebar.expanded
    return (isOpen ? Array(usage.groups.joined()) : usage.tightest).map { window in
      [
        window.name(in: language), display.text(of: window, in: language), window.resetText(now: now, in: language),
      ].compactMap(\.self).joined(separator: " ")
    }
  }
}

extension ProviderUsage {
  /// What went wrong, and that the limits are from before, if there are any.
  fileprivate func errorText(in language: AppLanguage) -> String? {
    error.map { windows.isEmpty ? $0 : language.strings.usage.staleError(error: $0) }
  }
}

extension UsageWindow {
  /// Its span, and the models if it is not for all.
  fileprivate func name(in language: AppLanguage) -> String {
    [models, kind.label(in: language)].compactMap(\.self).joined(separator: " ")
  }
}

private struct UsageCell: View {
  let window: UsageWindow
  let display: UsageDisplay
  let language: AppLanguage
  let now: Date

  var body: some View {
    VStack(alignment: .trailing, spacing: 4) {
      Text(display.text(of: window, in: language))
        .font(.system(size: 12))
        .foregroundStyle(window.level.textColor ?? Flexoki.tx)
      UsageBar(window: window, display: display, line: nil)
      // Keeps its room, so that the bars of a row are in line.
      Text(window.resetText(now: now, isShort: true, in: language) ?? " ")
        .font(.system(size: 11))
        .foregroundStyle(Flexoki.tx2)
    }
    .monospacedDigit()
    .lineLimit(1)
  }
}

/// The shape of a cell that is to come, which a slit goes through as in the line below the composer.
private struct UsageCellPlaceholder: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    shape.opacity(reduceMotion ? 1 : 0)
      .overlay {
        if !reduceMotion {
          Slit(panes: [.init(.both) { shape.opacity(0.7) }, .init(.trail) { shape }], isLooping: true)
        }
      }
  }

  private var shape: some View {
    VStack(alignment: .trailing, spacing: 4) {
      Text("––%").font(.system(size: 12)).foregroundStyle(Flexoki.tx3)
      Capsule().fill(Flexoki.ui3).frame(height: 3)
      Text(" ").font(.system(size: 11))
    }
    .monospacedDigit()
  }
}

/// A row of a `Grid`, as the times are wider in one language than in another.
private struct UsageDetailRow: View {
  let window: UsageWindow
  let display: UsageDisplay
  let language: AppLanguage
  let now: Date

  var body: some View {
    GridRow {
      Text(window.name(in: language))
        .foregroundStyle(Flexoki.tx2)
        .truncationMode(.middle)
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(height: 22)
      Text(display.text(of: window, in: language))
        .foregroundStyle(window.level.textColor ?? Flexoki.tx)
        .fixedSize()
        .gridColumnAlignment(.trailing)
      Text(window.resetText(now: now, isShort: true, in: language) ?? "")
        .font(.system(size: 11))
        .foregroundStyle(Flexoki.tx2)
        .fixedSize()
        .gridColumnAlignment(.trailing)
    }
    .font(.system(size: 12))
    .monospacedDigit()
    .lineLimit(1)
  }
}
