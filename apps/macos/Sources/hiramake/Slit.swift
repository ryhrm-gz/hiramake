import SwiftUI

/// Views that lie over each other, each shown only on its side of a slit that goes through them: what is under way
/// (`isLooping`), or what comes of it as it takes the other's place. Core Animation moves the slit outside the app, as it
/// does a `LoopingShape`.
struct Slit: NSViewRepresentable {
  /// Where a view is shown, by the slit.
  enum Side { case ahead, behind, both, trail }

  struct Pane {
    let side: Side
    let content: AnyView

    init(_ side: Side, @ViewBuilder content: () -> some View) {
      self.side = side
      self.content = AnyView(content())
    }
  }

  let panes: [Pane]
  let isLooping: Bool
  var alignment = Alignment.leading

  /// How long the slit takes that does not come again.
  static let reveal = 0.75

  func makeNSView(context: Context) -> SlitView { SlitView() }

  func updateNSView(_ view: SlitView, context: Context) {
    let font = context.environment.font
    view.show(
      panes.map { pane in
        let content = pane.content.font(font)
        return (pane.side, AnyView(content.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: alignment)))
      }, isLooping: isLooping)
  }
}

final class SlitView: NSView {
  private var sides: [Slit.Side] = []
  private var views: [NSHostingView<AnyView>] = []
  private var isLooping = false
  /// The size that the masks are for.
  private var maskedSize: CGSize?

  /// Across, for a slit of 4 points along "/", and for 30 behind it that are lit.
  private static let slit = 4 * 2.0.squareRoot()
  private static let trail = 30 * 2.0.squareRoot()

  /// Only another kind of slit starts it anew, or it would jump back each time SwiftUI updates the view.
  func show(_ panes: [(side: Slit.Side, content: AnyView)], isLooping: Bool) {
    if panes.map(\.side) == sides {
      for (view, pane) in zip(views, panes) { view.rootView = pane.content }
      return
    }
    sides = panes.map(\.side)
    self.isLooping = isLooping
    for view in views { view.removeFromSuperview() }
    views = panes.map { pane in
      let view = NSHostingView(rootView: pane.content)
      view.sizingOptions = []
      // In the toolbar it would keep clear of the window's title bar.
      view.safeAreaRegions = []
      view.wantsLayer = true
      addSubview(view)
      return view
    }
    maskedSize = nil
    needsLayout = true
  }

  override func layout() {
    super.layout()
    guard bounds.size != maskedSize else { return }
    maskedSize = bounds.size
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    for (view, side) in zip(views, sides) {
      view.frame = bounds
      view.layer?.mask = mask(side)
    }
    CATransaction.commit()
  }

  /// What the slit's right edge is at 0 of, leaning as "/" does, and moved from before the views to behind them.
  private func mask(_ side: Slit.Side) -> CALayer {
    let (width, height) = (bounds.width, bounds.height)
    let far = width + height + Self.slit + Self.trail
    let ahead = CGRect(x: 0, y: 0, width: far, height: height)
    let behind = CGRect(x: -Self.slit - far, y: 0, width: far, height: height)

    let edge = CALayer()
    edge.anchorPoint = .zero
    edge.setAffineTransform(CGAffineTransform(a: 1, b: 0, c: -1, d: 1, tx: 0, ty: 0))
    if side == .trail {
      let trail = CAGradientLayer()
      trail.frame = CGRect(x: -Self.slit - Self.trail, y: 0, width: Self.trail, height: height)
      trail.colors = [CGColor.clear, CGColor.black]
      trail.startPoint = .zero
      trail.endPoint = CGPoint(x: 1, y: 0)
      edge.addSublayer(trail)
    } else {
      for rect in side == .both ? [behind, ahead] : [side == .ahead ? ahead : behind] {
        let part = CALayer()
        part.frame = rect
        part.backgroundColor = .black
        edge.addSublayer(part)
      }
    }
    edge.add(motion(to: width + height + Self.slit + (isLooping ? Self.trail : 0)), forKey: "motion")

    let mask = CALayer()
    mask.frame = bounds
    mask.addSublayer(edge)
    return mask
  }

  private func motion(to end: CGFloat) -> CAAnimation {
    let animation = CAKeyframeAnimation(keyPath: "position.x")
    animation.values = isLooping ? [0, end, end] : [0, end]
    animation.keyTimes = isLooping ? [0, 0.72, 1] : [0, 1]
    let curve = CAMediaTimingFunction(controlPoints: 0.4, 0, 0.2, 1)
    animation.timingFunctions = Array(repeating: curve, count: isLooping ? 2 : 1)
    animation.duration = isLooping ? 2.2 : Slit.reveal
    animation.repeatCount = isLooping ? .infinity : 1
    // Stays at its end, and is still there once the view was out of its window.
    animation.fillMode = .forwards
    animation.isRemovedOnCompletion = false
    return animation
  }

  /// The masks go from the top too then, or the slit would lean the other way.
  override var isFlipped: Bool { true }

  /// A press is for what the views lie on.
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}
