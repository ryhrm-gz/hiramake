import SwiftUI

/// A shape that moves for as long as it is there. Core Animation moves it outside the app: SwiftUI would draw each
/// frame on the main thread, also with the window closed.
struct LoopingShape: NSViewRepresentable {
  let shape: any Shape
  let color: Color
  /// None leaves the shape as it is.
  let motion: LoopingMotion?

  func makeNSView(context: Context) -> LoopingShapeView { LoopingShapeView() }

  func updateNSView(_ view: LoopingShapeView, context: Context) {
    view.shape = shape
    view.color = color.resolve(in: context.environment).cgColor
    view.motion = motion
  }
}

enum LoopingMotion {
  /// Fades and comes back, just as the system's symbols do with the effect `pulse`.
  case pulse
  /// Goes around, clockwise.
  case turn

  fileprivate var animation: CAAnimation {
    let animation: CABasicAnimation
    switch self {
    case .pulse:
      animation = CABasicAnimation(keyPath: "opacity")
      animation.fromValue = 1
      animation.toValue = 0.3
      animation.duration = 1
      animation.autoreverses = true
      animation.timingFunction = CAMediaTimingFunction(controlPoints: 1 / 3, 0, 2 / 3, 1)
    case .turn:
      animation = CABasicAnimation(keyPath: "transform.rotation.z")
      animation.fromValue = 0
      animation.toValue = 2 * Double.pi
      animation.duration = 1.6
    }
    animation.repeatCount = .infinity
    // Else it is gone once the view was out of its window.
    animation.isRemovedOnCompletion = false
    return animation
  }
}

final class LoopingShapeView: NSView {
  var shape: (any Shape)? { didSet { needsLayout = true } }
  var color: CGColor? { didSet { needsLayout = true } }
  /// Only a change starts it anew, or it would jump back each time SwiftUI updates the view.
  var motion: LoopingMotion? {
    didSet {
      guard motion != oldValue else { return }
      drawing.removeAllAnimations()
      if let motion { drawing.add(motion.animation, forKey: "motion") }
    }
  }
  private let drawing = CAShapeLayer()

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
