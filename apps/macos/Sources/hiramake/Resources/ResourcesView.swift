import HiramakeCore
import SwiftUI

/// The use over time, and below it that of each worktree, tab and process.
struct ResourcesView: View {
  @Environment(ResourceStore.self) private var store
  @State private var rowToStop: ResourceRow?

  var body: some View {
    @Bindable var store = store
    Group {
      if let latest = store.latest {
        VStack(spacing: 0) {
          VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 32) {
              ForEach(ResourceMetric.allCases, id: \.self) { ResourceChart(metric: $0, latest: latest) }
            }
            // With only the total there is nothing to tell apart. The room is kept.
            ChartLegend(selected: store.selected?.label).opacity(store.selected == nil ? 0 : 1)
          }
          .padding(EdgeInsets(top: 8, leading: 20, bottom: 12, trailing: 20))
          Flexoki.ui.frame(height: 1)
          ResourceList { rowToStop = $0 }
        }
      } else if let error = store.loadError {
        ContentUnavailableView {
          Label("リソースの使用状況を取得できませんでした", icon: .alertTriangle, size: 32)
        } description: {
          Text(error).foregroundStyle(Flexoki.tx2)
        }
      } else {
        Text("リソースの使用状況を取得中…").foregroundStyle(Flexoki.tx2)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .font(.system(size: 13))
    .foregroundStyle(Flexoki.tx)
    .tint(Flexoki.tx)
    .background { Flexoki.bg.ignoresSafeArea() }
    .alert(
      rowToStop?.stopQuestion.title ?? "",
      isPresented: Binding(get: { rowToStop != nil }, set: { if !$0 { rowToStop = nil } }), presenting: rowToStop
    ) { row in
      Button(row.stopLabel, role: .destructive) { Task { await store.stop(row) } }
      Button("キャンセル", role: .cancel) {}
    } message: {
      Text($0.stopQuestion.message)
    }
    .alert(
      "終了できませんでした",
      isPresented: Binding(get: { store.stopError != nil }, set: { if !$0 { store.stopError = nil } }),
      presenting: store.stopError
    ) { _ in
    } message: {
      Text($0)
    }
  }
}

private struct ChartLegend: View {
  let selected: String?

  var body: some View {
    HStack(spacing: 18) {
      ChartKey(color: Flexoki.tx3, label: "全体")
      ChartKey(color: Flexoki.cy, label: selected ?? " ")
    }
    .font(.system(size: 12))
    .foregroundStyle(Flexoki.tx2)
    .lineLimit(1)
  }
}

/// What a line of the chart is.
struct ChartKey: View {
  let color: Color
  let label: String

  var body: some View {
    HStack(spacing: 6) {
      ChartKeyLine(color: color)
      Text(label)
    }
  }
}

struct ChartKeyLine: View {
  let color: Color

  var body: some View { Capsule().fill(color).frame(width: 14, height: 2) }
}

extension ResourceRow {
  /// What the button that ends it does.
  var stopLabel: String { provider != nil || isTerminal ? "停止" : "終了" }
}
