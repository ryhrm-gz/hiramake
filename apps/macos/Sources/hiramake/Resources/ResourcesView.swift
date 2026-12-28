import HiramakeCore
import SwiftUI

/// The use over time, and below it that of each worktree, tab and process.
struct ResourcesView: View {
  @Environment(ResourceStore.self) private var store
  @Environment(Preferences.self) private var preferences
  @State private var rowToStop: ResourceRow?

  var body: some View {
    @Bindable var store = store
    let language = preferences.language
    let s = language.strings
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
          Label(s.resources.loadFailed, icon: .alertTriangle, size: 32)
        } description: {
          Text(error).foregroundStyle(Flexoki.tx2)
        }
      } else {
        Text(s.resources.loading).foregroundStyle(Flexoki.tx2)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .font(.system(size: 13))
    .foregroundStyle(Flexoki.tx)
    .tint(Flexoki.tx)
    .background { Flexoki.bg.ignoresSafeArea() }
    .alert(
      rowToStop?.stopQuestion(in: language).title ?? "",
      isPresented: Binding(get: { rowToStop != nil }, set: { if !$0 { rowToStop = nil } }), presenting: rowToStop
    ) { row in
      Button(row.stopLabel(in: language), role: .destructive) { Task { await store.stop(row) } }
      Button(s.common.cancel, role: .cancel) {}
    } message: {
      Text($0.stopQuestion(in: language).message)
    }
    .alert(
      s.resources.terminateFailed,
      isPresented: Binding(get: { store.stopError != nil }, set: { if !$0 { store.stopError = nil } }),
      presenting: store.stopError
    ) { _ in
    } message: {
      Text($0)
    }
  }
}

private struct ChartLegend: View {
  @Environment(Preferences.self) private var preferences
  let selected: String?

  var body: some View {
    HStack(spacing: 18) {
      ChartKey(color: Flexoki.tx3, label: preferences.language.strings.resources.total)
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
  func stopLabel(in language: AppLanguage) -> String {
    let s = language.strings
    return provider != nil || isTerminal ? s.common.stop : s.resources.terminate
  }
}
