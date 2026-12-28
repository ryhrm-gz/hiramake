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

  var body: some View {
    HStack(spacing: 0) {
      Text("名前").padding(.leading, 10).frame(maxWidth: .infinity, alignment: .leading)
      heading(.cpu, "コア 1 つを使い切ると 100% です").frame(width: Column.cpu, alignment: .trailing)
      heading(.memory, "アクティビティモニタの「メモリ」と同じ値です").frame(width: Column.memory, alignment: .trailing)
      Color.clear.frame(width: Column.stop, height: 1)
    }
    .font(.system(size: 12))
    .foregroundStyle(Flexoki.tx2)
    .frame(height: 34)
  }

  private func heading(_ metric: ResourceMetric, _ tip: String) -> some View {
    let isActive = store.sort == metric
    return Button {
      store.sort(by: metric)
    } label: {
      HStack(spacing: 3) {
        if isActive { PageIcon.chevronDown.image(size: 12) }
        Text(metric.label)
      }
      .foregroundStyle(isActive ? Flexoki.tx : Flexoki.tx2)
      .frame(height: 24)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .help("\(tip)。クリックで多い順に並べます")
    .accessibilityLabel("\(metric.label)の多い順に並べる")
    .accessibilityAddTraits(isActive ? .isSelected : [])
  }
}

private struct ResourceRowView: View {
  let row: ResourceRow
  let isSelected: Bool
  let isStopping: Bool
  let mostCpu: Double
  let mostMemory: Double
  let onPress: () -> Void
  let onStop: () -> Void
  @State private var isHovered = false

  var body: some View {
    Button(action: onPress) {
      HStack(spacing: 0) {
        name.frame(maxWidth: .infinity, alignment: .leading)
        amount(.cpu, of: mostCpu).frame(width: Column.cpu, alignment: .trailing)
        amount(.memory, of: mostMemory).frame(width: Column.memory, alignment: .trailing)
        Color.clear.frame(width: Column.stop, height: 1)
      }
      .frame(height: 30)
      .background(isSelected ? Flexoki.side2 : isHovered ? Flexoki.bg2 : .clear, in: .rect(cornerRadius: 8))
      .contentShape(.rect)
    }
    .buttonStyle(ResourceRowStyle())
    .accessibilityLabel("\(row.label) \(row.detail)")
    .accessibilityValue(accessibilityValue)
    .accessibilityAddTraits(isSelected ? .isSelected : [])
    .overlay(alignment: .trailing) {
      if row.canStop {
        StopButton(label: "\(row.label)を\(row.stopLabel)", tip: row.stopLabel, isStopping: isStopping, action: onStop)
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

  private func amount(_ metric: ResourceMetric, of most: Double) -> some View {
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
    .help(value == nil ? "取得できません（別のユーザーのプロセスなど）" : "")
  }

  private var accessibilityValue: String {
    guard let usage = row.usage else { return "使用量は不明" }
    return ResourceMetric.allCases.map { "\($0.label) \($0.text($0.value(of: usage)))" }.joined(separator: "、")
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
    .help(isStopping ? "終了を待っています…" : tip)
    .accessibilityLabel(label)
  }
}

/// Does not dim what is pressed, as the sidebar's rows do not.
private struct ResourceRowStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View { configuration.label }
}
