import HiramakeCore
import SwiftUI

/// The worktrees, their tabs and the processes in these, the most used first.
struct ResourceList: View {
  @Environment(ResourceStore.self) private var store
  let onStop: (ResourceRow) -> Void

  var body: some View {
    VStack(spacing: 0) {
      ResourceHeadings()
      ScrollView {
        LazyVStack(spacing: 0) {
          ForEach(store.rows) { row in
            ResourceRowView(
              row: row, isSelected: store.selected?.key == row.id, isStopping: store.stopping.contains(row.id),
              mostCpu: store.most(.cpu), mostMemory: store.most(.memory), onPress: { store.press(row) },
              onStop: { onStop(row) })
          }
        }
        .padding(.bottom, 10)
        .onHover { store.holdsOrder = $0 }
      }
      .scrollBounceBehavior(.basedOnSize)
    }
    .padding(.horizontal, 8)
  }
}

/// The widths that the headings and the rows share.
private enum Column {
  static let cpu: CGFloat = 126
  static let memory: CGFloat = 142
  static let stop: CGFloat = 44
}

private struct ResourceHeadings: View {
  @Environment(ResourceStore.self) private var store
  @Environment(Preferences.self) private var preferences

  var body: some View {
    let language = preferences.language
    let s = language.strings.resources
    HStack(spacing: 0) {
      Text(s.colName).padding(.leading, 10).frame(maxWidth: .infinity, alignment: .leading)
      heading(.cpu, s.cpuHelp, in: language).frame(width: Column.cpu, alignment: .trailing)
      heading(.memory, s.memoryHelp, in: language).frame(width: Column.memory, alignment: .trailing)
      Color.clear.frame(width: Column.stop, height: 1)
    }
    .font(.system(size: 12))
    .foregroundStyle(Flexoki.tx2)
    .frame(height: 34)
  }

  private func heading(_ metric: ResourceMetric, _ tip: String, in language: AppLanguage) -> some View {
    let s = language.strings.resources
    let metricLabel = metric.label(in: language)
    let isActive = store.sort == metric
    return Button {
      store.sort(by: metric)
    } label: {
      HStack(spacing: 3) {
        if isActive { PageIcon.chevronDown.image(size: 12) }
        Text(metricLabel)
      }
      .foregroundStyle(isActive ? Flexoki.tx : Flexoki.tx2)
      .frame(height: 24)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .help(s.sortHelp(tip: tip))
    .accessibilityLabel(s.sortLabel(metric: metricLabel))
    .accessibilityAddTraits(isActive ? .isSelected : [])
  }
}

private struct ResourceRowView: View {
  @Environment(Preferences.self) private var preferences
  let row: ResourceRow
  let isSelected: Bool
  let isStopping: Bool
  let mostCpu: Double
  let mostMemory: Double
  let onPress: () -> Void
  let onStop: () -> Void
  @State private var isHovered = false

  var body: some View {
    let language = preferences.language
    let s = language.strings.resources
    let stopAction = row.stopLabel(in: language)
    Button(action: onPress) {
      HStack(spacing: 0) {
        name.frame(maxWidth: .infinity, alignment: .leading)
        amount(.cpu, of: mostCpu, in: language).frame(width: Column.cpu, alignment: .trailing)
        amount(.memory, of: mostMemory, in: language).frame(width: Column.memory, alignment: .trailing)
        Color.clear.frame(width: Column.stop, height: 1)
      }
      .frame(height: 30)
      .background(isSelected ? Flexoki.side2 : isHovered ? Flexoki.bg2 : .clear, in: .rect(cornerRadius: 8))
      .contentShape(.rect)
    }
    .buttonStyle(ResourceRowStyle())
    .accessibilityLabel("\(row.label) \(row.detail)")
    .accessibilityValue(accessibilityValue(in: language))
    .accessibilityAddTraits(isSelected ? .isSelected : [])
    .overlay(alignment: .trailing) {
      if row.canStop {
        StopButton(
          label: s.stopRowLabel(action: stopAction, label: row.label), tip: stopAction, isStopping: isStopping,
          action: onStop)
          .opacity(isHovered || isSelected || isStopping ? 1 : 0)
          .padding(.trailing, 8)
      }
    }
    .onHover { isHovered = $0 }
  }

  private var name: some View {
    HStack(spacing: 7) {
      // A process has neither, but the room for both, so that its name is not left of that of the tab it is in.
      ZStack {
        if let isOpen = row.isOpen { PageIcon.chevronRight.image(size: 14).rotationEffect(.degrees(isOpen ? 90 : 0)) }
      }
      .foregroundStyle(Flexoki.tx2)
      .frame(width: 14)
      ZStack { if row.isOpen != nil { icon } }
        .foregroundStyle(Flexoki.tx2)
        .frame(width: 14, height: 14)
      Text(row.label).layoutPriority(1)
      Text(row.detail).foregroundStyle(Flexoki.tx2).truncationMode(.tail)
    }
    .lineLimit(1)
    .padding(.leading, 8 + CGFloat(row.depth) * 18)
    .padding(.trailing, 12)
    .help(row.detail.isEmpty ? row.label : "\(row.label) \(row.detail)")
  }

  @ViewBuilder private var icon: some View {
    if let provider = row.provider {
      ProviderLogo(provider: provider, size: 14)
    } else if row.isWorktree {
      PageIcon.gitBranch.image(size: 14)
    } else if row.isTerminal {
      PageIcon.terminal.image(size: 14)
    } else if row.isApp {
      PageIcon.cube.image(size: 14)
    } else {
      PageIcon.stack.image(size: 14)
    }
  }

  private func amount(_ metric: ResourceMetric, of most: Double, in language: AppLanguage) -> some View {
    let value = row.usage.map(metric.value)
    return HStack(spacing: 10) {
      if let value {
        ShareBar(share: most > 0 ? min(1, value / most) : 0, color: isSelected ? Flexoki.cy : Flexoki.tx3)
      }
      Text(value.map(metric.text) ?? "—").monospacedDigit().lineLimit(1)
        .frame(width: metric == .cpu ? 52 : 66, alignment: .trailing)
    }
    // A process is only a part of the rows above it.
    .foregroundStyle(row.isOpen == nil ? Flexoki.tx2 : Flexoki.tx)
    .help(value == nil ? language.strings.resources.unavailableHelp : "")
  }

  private func accessibilityValue(in language: AppLanguage) -> String {
    guard let usage = row.usage else { return language.strings.resources.usageUnknown }
    return ResourceMetric.allCases
      .map { "\($0.label(in: language)) \($0.text($0.value(of: usage)))" }
      .joined(separator: language.strings.usage.listSeparator)
  }
}

private struct ShareBar: View {
  let share: Double
  let color: Color
  private static let width: CGFloat = 52

  var body: some View {
    Capsule().fill(Flexoki.ui)
      .overlay(alignment: .leading) { Capsule().fill(color).frame(width: Self.width * share) }
      .clipShape(.capsule)
      .frame(width: Self.width, height: 4)
      .accessibilityHidden(true)
  }
}

private struct StopButton: View {
  @Environment(Preferences.self) private var preferences
  let label: String
  let tip: String
  let isStopping: Bool
  let action: () -> Void
  @State private var isHovered = false

  var body: some View {
    Button(action: action) {
      PageIcon.stop.image(size: 14)
        .foregroundStyle(isHovered ? Flexoki.tx : Flexoki.tx2)
        .frame(width: 26, height: 26)
        .background(isHovered ? Flexoki.side3 : .clear, in: .rect(cornerRadius: 8))
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .disabled(isStopping)
    .opacity(isStopping ? 0.45 : 1)
    .onHover { isHovered = $0 }
    .help(isStopping ? preferences.language.strings.resources.waitingForExit : tip)
    .accessibilityLabel(label)
  }
}

/// Does not dim what is pressed, as the sidebar's rows do not.
private struct ResourceRowStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View { configuration.label }
}
