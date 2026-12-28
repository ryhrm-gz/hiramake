import Charts
import HiramakeCore
import SwiftUI

/// What was used in the last minutes: all of it, and the part of the row that is selected.
struct ResourceChart: View {
  @Environment(ResourceStore.self) private var store
  let metric: ResourceMetric
  let latest: ResourceReading
  @State private var pointedAt: Date?

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        Text(metric.label)
        Text(metric.text(metric.value(of: latest.total))).font(.system(size: 26, weight: .semibold))
        if metric == .cpu {
          Text(String(format: "コア %.1f 個分", latest.total.cpuPercent / 100)).foregroundStyle(Flexoki.tx2)
        }
      }
      .lineLimit(1)
      chart.frame(height: 124)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private var chart: some View {
    let readings = store.readings
    let end = metric.scaleEnd(for: readings.map { metric.value(of: $0.total) }.max() ?? 0)
    let start = latest.at.addingTimeInterval(-ResourceStore.span)
    return Chart {
      ResourceLine(readings: readings, metric: metric, name: "全体", color: Flexoki.tx3) { $0.total }
      if let key = store.selected?.key {
        ResourceLine(readings: readings, metric: metric, name: "選択中", color: Flexoki.cy) { $0.usage(of: key) }
      }
      if let pointed {
        RuleMark(x: .value("時刻", pointed.at))
          .foregroundStyle(Flexoki.tx2)
          .lineStyle(StrokeStyle(lineWidth: 1))
      }
    }
    .chartLegend(.hidden)
    .chartXScale(domain: start...latest.at)
    .chartYScale(domain: 0...end)
    .chartXAxis {
      AxisMarks(values: [start, latest.at]) { value in
        AxisValueLabel(anchor: value.index == 0 ? .topLeading : .topTrailing) {
          Text(value.index == 0 ? "5分前" : "今").foregroundStyle(Flexoki.tx2)
        }
      }
    }
    .chartYAxis {
      AxisMarks(position: .trailing, values: [0, end / 2, end]) { value in
        AxisGridLine(stroke: StrokeStyle(lineWidth: 1)).foregroundStyle(Flexoki.ui)
        AxisValueLabel {
          Text(metric.scaleText(value.as(Double.self) ?? 0)).monospacedDigit().foregroundStyle(Flexoki.tx2)
            // Both charts keep the same room for it, whatever it says.
            .frame(width: 42, alignment: .leading)
        }
      }
    }
    .chartPlotStyle { $0.clipped() }
    .chartOverlay { proxy in
      GeometryReader { geometry in
        Color.clear.contentShape(.rect).onContinuousHover { phase in
          guard case .active(let place) = phase, let plot = proxy.plotFrame else { return pointedAt = nil }
          pointedAt = proxy.value(atX: place.x - geometry[plot].minX, as: Date.self)
        }
        // Not an annotation of the line, which would lie over the line at the end of the plot.
        if let pointed, let plot = proxy.plotFrame, let x = proxy.position(forX: pointed.at) {
          BesideLine(x: x, plot: geometry[plot]) {
            ReadingTip(metric: metric, reading: pointed, latest: latest, selected: store.selected?.key)
          }
          .allowsHitTesting(false)
        }
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("過去5分の\(metric.label)")
    .accessibilityValue(metric.text(metric.value(of: latest.total)))
  }

  /// The reading next to the pointer.
  private var pointed: ResourceReading? {
    guard let pointedAt else { return nil }
    return store.readings.min {
      abs($0.at.timeIntervalSince(pointedAt)) < abs($1.at.timeIntervalSince(pointedAt))
    }
  }
}

private struct ResourceLine: ChartContent {
  let readings: [ResourceReading]
  let metric: ResourceMetric
  let name: String
  let color: Color
  let usage: (ResourceReading) -> ResourceUsage

  var body: some ChartContent {
    ForEach(readings) { reading in
      let value = metric.value(of: usage(reading))
      AreaMark(
        x: .value("時刻", reading.at), y: .value(metric.label, value), series: .value("対象", name), stacking: .unstacked
      )
      .foregroundStyle(color.opacity(0.16))
      LineMark(x: .value("時刻", reading.at), y: .value(metric.label, value), series: .value("対象", name))
        .foregroundStyle(color)
        .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
    }
  }
}

/// Puts a tip right of a line in the plot, or left of it where there is no room.
private struct BesideLine: Layout {
  let x: CGFloat
  let plot: CGRect
  private static let gap: CGFloat = 8

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    proposal.replacingUnspecifiedDimensions()
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    guard let tip = subviews.first else { return }
    let room = tip.sizeThatFits(.unspecified).width + Self.gap
    let isLeft = x + room > plot.width && x >= room
    tip.place(
      at: CGPoint(x: bounds.minX + plot.minX + x + (isLeft ? -Self.gap : Self.gap), y: bounds.minY + plot.midY),
      anchor: isLeft ? .trailing : .leading, proposal: .unspecified)
  }
}

private struct ReadingTip: View {
  let metric: ResourceMetric
  let reading: ResourceReading
  let latest: ResourceReading
  let selected: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(ago).foregroundStyle(Flexoki.tx2).fixedSize()
      Grid(alignment: .leading, horizontalSpacing: 6, verticalSpacing: 2) {
        line(Flexoki.tx3, "全体", reading.total)
        if let selected { line(Flexoki.cy, "選択中", reading.usage(of: selected)) }
      }
    }
    .font(.system(size: 12))
    .padding(.vertical, 6)
    .padding(.horizontal, 9)
    .background(Flexoki.bg, in: .rect(cornerRadius: 8))
    .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Flexoki.ui2) }
  }

  private func line(_ color: Color, _ label: String, _ usage: ResourceUsage) -> some View {
    GridRow {
      ChartKeyLine(color: color)
      // Each text keeps its own width. With that set on the whole tip, the Japanese ones are still cut short.
      Text(label).fixedSize()
      Text(metric.text(metric.value(of: usage))).monospacedDigit().fontWeight(.semibold).fixedSize()
        .padding(.leading, 6)
        .gridColumnAlignment(.trailing)
    }
  }

  private var ago: String {
    let seconds = Int(latest.at.timeIntervalSince(reading.at).rounded())
    guard seconds > 0 else { return "今" }
    return (seconds >= 60 ? "\(seconds / 60)分" : "") + (seconds % 60 > 0 ? "\(seconds % 60)秒" : "") + "前"
  }
}
