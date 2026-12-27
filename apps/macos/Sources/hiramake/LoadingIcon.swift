import SwiftUI

/// The "h" of the app's icon, which folds out of a strip and away again for as long as something is under way, in cyan.
/// It is the page's own (`loading.svg`, and its motion in `theme.css`): change both together.
struct LoadingIcon: View {
  var size: CGFloat = 12
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    // This only keeps the room, and what VoiceOver says of it.
    Rectangle()
      .fill(.clear)
      .frame(width: size, height: size)
      .overlay {
        LoadingParts(size: size, color: Flexoki.cy, isMoving: !reduceMotion).accessibilityHidden(true)
      }
  }
}

/// Core Animation moves the parts outside the app, as it does a `LoopingShape`.
private struct LoadingParts: NSViewRepresentable {
  let size: CGFloat
  let color: Color
  let isMoving: Bool

  func makeNSView(context: Context) -> LoadingPartsView { LoadingPartsView(size: size) }

  func updateNSView(_ view: LoadingPartsView, context: Context) {
    view.color = color.resolve(in: context.environment).cgColor
    view.isMoving = isMoving
  }
}

/// A part of the "h", on a canvas of 16 by 16.
private struct LoadingPart {
  let polygons: [[CGPoint]]
  /// Where it unfolds from, and where it folds away to.
  let start: CGPoint
  let end: CGPoint
  /// How far ahead in the loop it begins.
  let offset: Double

  static let all = [
    // The stem, from the bottom to the top.
    LoadingPart(
      polygons: [polygon((3.12, 1.5), (5.8, 1.5), (5.8, 14.5), (3.12, 14.5))],
      start: CGPoint(x: 0, y: 14.5), end: CGPoint(x: 0, y: 1.5), offset: 0),
    // The shoulder, from the stem to the leg.
    LoadingPart(
      polygons: [polygon((6.76, 6.57), (9.72, 4.66), (11.35, 6.86), (6.76, 9.53))],
      start: CGPoint(x: 6.76, y: 0), end: CGPoint(x: 11.35, y: 0), offset: 1.914),
    // The leg, from the top to the bottom.
    LoadingPart(
      polygons: [
        polygon((10.2, 4.66), (12.88, 6.86), (11.82, 6.86)),
        polygon((10.2, 8), (12.88, 7.62), (12.88, 14.5), (10.2, 14.5)),
      ],
      start: CGPoint(x: 0, y: 4.66), end: CGPoint(x: 0, y: 14.5), offset: 1.628),
  ]

  private static func polygon(_ points: (Double, Double)...) -> [CGPoint] { points.map { CGPoint(x: $0, y: $1) } }

  func path(scale: CGFloat) -> CGPath {
    let path = CGMutablePath()
    for polygon in polygons {
      path.addLines(between: polygon, transform: CGAffineTransform(scaleX: scale, y: scale))
      path.closeSubpath()
    }
    return path
  }

  func animation(scale: CGFloat) -> CAAnimation {
    let animation = CAKeyframeAnimation(keyPath: "transform")
    let folded = [start, end].map { CATransform3DMakeAffineTransform(folded(at: $0, scale: scale)) }
    animation.values = [folded[0], CATransform3DIdentity, CATransform3DIdentity, folded[1], folded[1]]
    animation.keyTimes = [0, 0.18, 0.74, 0.92, 1]
    let curve = CAMediaTimingFunction(controlPoints: 0.4, 0, 0.2, 1)
    animation.timingFunctions = Array(repeating: curve, count: 4)
    animation.duration = 2.2
    animation.timeOffset = offset
    animation.repeatCount = .infinity
    // Else it is gone once the view was out of its window.
    animation.isRemovedOnCompletion = false
    return animation
  }

  /// Flat against the line through `edge`: an upright one for what unfolds sideways, else a level one. Not quite flat, as
  /// Core Animation can't go on from a transform that has no inverse.
  private func folded(at edge: CGPoint, scale: CGFloat) -> CGAffineTransform {
    let flat = 0.001
    let isSideways = start.x != end.x
    return CGAffineTransform(
      a: isSideways ? flat : 1, b: 0, c: 0, d: isSideways ? 1 : flat,
      tx: isSideways ? edge.x * scale * (1 - flat) : 0, ty: isSideways ? 0 : edge.y * scale * (1 - flat))
  }
}

private final class LoadingPartsView: NSView {
  var color: CGColor? {
    didSet {
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      for layer in parts { layer.fillColor = color }
      CATransaction.commit()
    }
  }
  /// Only a change starts it anew, or it would jump back each time SwiftUI updates the view.
  var isMoving = false {
    didSet {
      guard isMoving != oldValue else { return }
      for (layer, part) in zip(parts, LoadingPart.all) {
        layer.removeAllAnimations()
        if isMoving { layer.add(part.animation(scale: scale), forKey: "motion") }
      }
    }
  }
  private let scale: CGFloat
  private let parts: [CAShapeLayer]

  init(size: CGFloat) {
    let scale = size / 16
    self.scale = scale
    parts = LoadingPart.all.map { part in
      let layer = CAShapeLayer()
      // The parts turn about the canvas's corner, from which the places in `LoadingPart` are.
      layer.anchorPoint = .zero
      layer.path = part.path(scale: scale)
      return layer
    }
    super.init(frame: .zero)
    wantsLayer = true
    for part in parts { layer?.addSublayer(part) }
  }

  required init?(coder: NSCoder) { fatalError() }

  /// As the page's canvas is.
  override var isFlipped: Bool { true }

  /// A press is for what the icon lies on.
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}
