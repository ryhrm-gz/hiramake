import SwiftUI

/// A shape that goes around, clockwise, for as long as it is there. Core Animation moves it outside the app:
/// SwiftUI would draw each frame on the main thread, also with the window closed.
struct LoopingShape: NSViewRepresentable {
  let shape: any Shape
  let color: Color
  let isTurning: Bool

  func makeNSView(context: Context) -> LoopingShapeView { LoopingShapeView() }

  func updateNSView(_ view: LoopingShapeView, context: Context) {
    view.shape = shape
    view.color = color.resolve(in: context.environment).cgColor
    view.isTurning = isTurning
  }
}

final class LoopingShapeView: NSView {
  var shape: (any Shape)? { didSet { needsLayout = true } }
  var color: CGColor? { didSet { needsLayout = true } }
  /// Only a change starts it anew, or it would jump back each time SwiftUI updates the view.
  var isTurning = false {
    didSet {
      guard isTurning != oldValue else { return }
      drawing.removeAllAnimations()
      if isTurning { drawing.add(Self.turn, forKey: "turn") }
    }
  }
  private let drawing = CAShapeLayer()

  private static var turn: CAAnimation {
    let animation = CABasicAnimation(keyPath: "transform.rotation.z")
    animation.fromValue = 0
    animation.toValue = 2 * Double.pi
    animation.duration = 1.6
    animation.repeatCount = .infinity
    // Else it is gone once the view was out of its window.
    animation.isRemovedOnCompletion = false
    return animation
  }

  init() {
    super.init(frame: .zero)
    wantsLayer = true
    layer?.addSublayer(drawing)
  }

  required init?(coder: NSCoder) { fatalError() }

  /// As SwiftUI's shapes are.
  override var isFlipped: Bool { true }

  /// A press is for what the shape lies on.
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override func layout() {
    super.layout()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    drawing.frame = bounds
    drawing.path = shape?.path(in: bounds).cgPath
    drawing.fillColor = color
    CATransaction.commit()
  }
}
