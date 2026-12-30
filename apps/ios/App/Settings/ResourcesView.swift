import Charts
import HiramakeCore
import SwiftUI

/// What hiramake uses of the Mac over time, and below it that of each worktree, tab and process. It is measured only
/// while this is open.
struct ResourcesView: View {
  @Environment(ResourceStore.self) private var store
  @Environment(Preferences.self) private var preferences

  var body: some View {
    let s = preferences.language.strings.resources
    Form {
      Group {
        if let latest = store.latest {
          Section { ForEach(ResourceMetric.allCases, id: \.self) { ResourceChart(metric: $0, latest: latest) } }
          Section {
            ForEach(store.rows) { ResourceRowView(row: $0) }
              .listRowInsets(EdgeInsets(top: 0, leading: 12, bottom: 0, trailing: 4))
          } header: {
            ResourceSort()
          }
        } else if let error = store.loadError {
          Section(s.loadFailed) { Notice(text: error) }
        } else {
          LoadingIcon(size: 22).frame(maxWidth: .infinity).listRowBackground(Color.clear)
        }
      }
      .listRowBackground(Flexoki.card)
    }
    .paper()
    .navigationTitle(s.windowTitle)
    .navigationBarTitleDisplayMode(.inline)
    .onAppear { store.open() }
    .onDisappear { store.close() }
    .onChange(of: store.stopError) {
      guard let error = store.stopError else { return }
      store.stopError = nil
      Task { await Dialogs.tell("\(s.terminateFailed)\n\n\(error)", in: preferences.language) }
    }
  }
}

/// The last minutes: all that is used, and the part of the row that is selected.
private struct ResourceChart: View {
  @Environment(ResourceStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let metric: ResourceMetric
  let latest: ResourceReading

  var body: some View {
    let language = preferences.language
    let s = language.strings.resources
    let label = metric.label(in: language)
    let total = metric.text(metric.value(of: latest.total))
    let end = metric.scaleEnd(for: store.readings.map { metric.value(of: $0.total) }.max() ?? 0)
    VStack(alignment: .leading, spacing: 8) {
      LabeledContent(label) { Text(total).font(.title3.weight(.semibold)).monospacedDigit().foregroundStyle(Flexoki.tx) }
      Chart {
        line(of: s.total, in: Flexoki.tx3) { $0.total }
        if let key = store.selected?.key { line(of: s.selected, in: Flexoki.cy) { $0.usage(of: key) } }
      }
      .chartLegend(.hidden)
      .chartXAxis(.hidden)
      .chartXScale(domain: latest.at.addingTimeInterval(-ResourceStore.span)...latest.at)
      .chartYScale(domain: 0...end)
      .chartYAxis {
        AxisMarks(position: .trailing, values: [0, end]) { value in
          AxisGridLine(stroke: StrokeStyle(lineWidth: 1)).foregroundStyle(Flexoki.ui)
          AxisValueLabel {
            Text(metric.scaleText(value.as(Double.self) ?? 0)).monospacedDigit().foregroundStyle(Flexoki.tx2)
              .frame(width: 42, alignment: .leading)
          }
        }
      }
      .chartPlotStyle { $0.clipped() }
      .frame(height: 72)
    }
    .padding(.vertical, 4)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(s.chartLabel(metric: label))
    .accessibilityValue(total)
  }

  private func line(
    of name: String, in color: Color, _ usage: @escaping (ResourceReading) -> ResourceUsage
  ) -> some ChartContent {
    let s = preferences.language.strings.resources
    let label = metric.label(in: preferences.language)
    return ForEach(store.readings) { reading in
      let value = metric.value(of: usage(reading))
      AreaMark(
        x: .value(s.axisTime, reading.at), y: .value(label, value), series: .value(s.axisSeries, name),
        stacking: .unstacked
      )
      .foregroundStyle(color.opacity(0.16))
      LineMark(x: .value(s.axisTime, reading.at), y: .value(label, value), series: .value(s.axisSeries, name))
        .foregroundStyle(color)
    }
  }
}

/// By which of the two the rows are in order.
private struct ResourceSort: View {
  @Environment(ResourceStore.self) private var store
  @Environment(Preferences.self) private var preferences

  var body: some View {
    let language = preferences.language
    HStack(spacing: 0) {
      Spacer()
      ForEach(ResourceMetric.allCases, id: \.self) { metric in
        let label = metric.label(in: language)
        let isPicked = store.sort == metric
        Button {
          store.sort(by: metric)
        } label: {
          HStack(spacing: 2) {
            if isPicked { PageIcon.chevronDown.image(size: 12) }
            Text(label)
          }
          .foregroundStyle(isPicked ? Flexoki.tx : Flexoki.tx2)
          .frame(width: ResourceRowView.width(of: metric), height: 32, alignment: .trailing)
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(language.strings.resources.sortLabel(metric: label))
        .accessibilityAddTraits(isPicked ? .isSelected : [])
      }
      Color.clear.frame(width: 28, height: 1)
    }
    .font(.footnote)
    .textCase(nil)
  }
}

private struct ResourceRowView: View {
  @Environment(ResourceStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let row: ResourceRow

  static func width(of metric: ResourceMetric) -> CGFloat { metric == .cpu ? 58 : 72 }

  var body: some View {
    let language = preferences.language
    let isSelected = store.selected?.key == row.id
    HStack(spacing: 0) {
      Button { store.press(row) } label: {
        HStack(spacing: 8) {
          if let isOpen = row.isOpen {
            PageIcon.chevronRight.image(size: 12).rotationEffect(.degrees(isOpen ? 90 : 0)).foregroundStyle(Flexoki.tx2)
          }
          VStack(alignment: .leading, spacing: 1) {
            Text(row.label).fontWeight(isSelected ? .semibold : .regular)
            if !row.detail.isEmpty { Text(row.detail).font(.caption).foregroundStyle(Flexoki.tx2) }
          }
          .lineLimit(1)
          .padding(.leading, row.isOpen == nil ? 20 : 0)
          Spacer(minLength: 4)
          HStack(spacing: 0) {
            ForEach(ResourceMetric.allCases, id: \.self) { metric in
              Text(row.usage.map { metric.text(metric.value(of: $0)) } ?? "—")
                .frame(width: Self.width(of: metric), alignment: .trailing)
            }
          }
          .font(.footnote)
          .monospacedDigit()
          .foregroundStyle(isSelected ? Flexoki.cyTx : Flexoki.tx2)
        }
        .padding(.leading, CGFloat(min(row.depth, 3)) * 14)
        .frame(minHeight: 48)
        .contentShape(.rect)
      }
      .accessibilityAddTraits(isSelected ? .isSelected : [])
      if row.canStop {
        IconButton(
          label: language.strings.resources.stopRowLabel(action: stopLabel, label: row.label), icon: .stop, size: 14
        ) { Task { await stop() } }
        .frame(width: 36)
        .disabled(store.stopping.contains(row.id))
      } else {
        Color.clear.frame(width: 36, height: 1)
      }
    }
    .font(.subheadline)
    .buttonStyle(.plain)
  }

  private var stopLabel: String {
    let s = preferences.language.strings
    return row.provider != nil || row.isTerminal ? s.common.stop : s.resources.terminate
  }

  private func stop() async {
    let language = preferences.language
    let question = row.stopQuestion(in: language)
    guard await Dialogs.confirm(question.title, question.message, action: stopLabel, isDestructive: true, in: language)
    else { return }
    await store.stop(row)
  }
}
