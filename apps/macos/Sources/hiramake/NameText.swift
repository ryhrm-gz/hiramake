import SwiftUI

/// A title or a branch, cut off where there is no room. While a model makes a name for what it stands for, a slit as in
/// our icons goes through the text there is until then, and the last one leaves the name behind it. It is the page's own
/// (`NameText.ts`, and its colors, widths and times in `global.css`): change both together.
struct NameText: View {
  let text: String
  let isNaming: Bool
  /// What it is drawn in here, which only the last slit has to be told.
  let color: Color
  /// Those of a text that only stands in for the name, and of what the slit has just passed.
  var standIn = Flexoki.tx2
  var lit = Flexoki.tx
  /// Whether another text would be the name that was being made. It may come a moment after `isNaming` is over.
  @State private var isExpecting = false
  /// What the name takes the place of, while it does.
  @State private var leaving: String?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  static let reveal = 0.75

  var body: some View {
    let slit = slit
    ZStack(alignment: .leading) {
      if let leaving { SlitText.line(leaving).hidden() }
      SlitText.line(text).opacity(slit == nil ? 1 : 0).animation(nil, value: slit == nil)
    }
    .overlay { if let slit { slit.transition(.identity) } }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(text)
    .accessibilityAddTraits(.isStaticText)
    .onChange(of: text) { previous, _ in
      leaving = isExpecting && !reduceMotion ? previous : nil
      isExpecting = isNaming
    }
    .onChange(of: isNaming, initial: true) { if isNaming { isExpecting = true } }
    .task(id: isNaming) {
      guard !isNaming, isExpecting, (try? await Task.sleep(for: .seconds(2))) != nil else { return }
      isExpecting = false
    }
    .task(id: leaving.map { [$0, text] }) {
      guard leaving != nil, (try? await Task.sleep(for: .seconds(Self.reveal))) != nil else { return }
      // A title in the middle of its tab moves there, now that only its own width counts.
      withAnimation(.smooth(duration: 0.25)) { leaving = nil }
    }
  }

  private var slit: SlitText? {
    if let leaving {
      SlitText(
        panes: [.init(side: .ahead, text: leaving, color: standIn), .init(side: .behind, text: text, color: color)],
        isLooping: false)
    } else if isNaming && !reduceMotion {
      SlitText(
        panes: [.init(side: .both, text: text, color: standIn), .init(side: .trail, text: text, color: lit)],
        isLooping: true)
    } else {
      nil
    }
  }
}

/// Texts that lie over each other, each shown only on its side of a slit that goes through them. Core Animation moves the
/// slit outside the app, as it does a `LoopingShape`.
private struct SlitText: NSViewRepresentable {
  /// Where a text is shown, by the slit.
  enum Side { case ahead, behind, both, trail }

  struct Pane {
    let side: Side
    let text: String
    let color: Color
  }

  let panes: [Pane]
  let isLooping: Bool

  static func line(_ text: String) -> some View { Text(text).lineLimit(1).truncationMode(.tail) }

  func makeNSView(context: Context) -> SlitTextView { SlitTextView() }

  func updateNSView(_ view: SlitTextView, context: Context) {
    let font = context.environment.font
    view.show(
      panes.map { pane in
        let text = Self.line(pane.text).font(font).foregroundStyle(pane.color)
        return (pane.side, AnyView(text.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)))
      }, isLooping: isLooping)
  }
}

private final class SlitTextView: NSView {
  private var sides: [SlitText.Side] = []
  private var texts: [NSHostingView<AnyView>] = []
  private var isLooping = false
  /// The size that the masks are for.
  private var maskedSize: CGSize?

  /// Across, for a slit of 4 points along "/", and for 30 behind it that are lit.
  private static let slit = 4 * 2.0.squareRoot()
  private static let trail = 30 * 2.0.squareRoot()

  /// Only another kind of slit starts it anew, or it would jump back each time SwiftUI updates the view.
  func show(_ panes: [(side: SlitText.Side, text: AnyView)], isLooping: Bool) {
    if panes.map(\.side) == sides {
      for (view, pane) in zip(texts, panes) { view.rootView = pane.text }
      return
    }
    sides = panes.map(\.side)
    self.isLooping = isLooping
    for view in texts { view.removeFromSuperview() }
    texts = panes.map { pane in
      let view = NSHostingView(rootView: pane.text)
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
    for (view, side) in zip(texts, sides) {
      view.frame = bounds
      view.layer?.mask = mask(side)
    }
    CATransaction.commit()
  }

  /// What the slit's right edge is at 0 of, leaning as "/" does, and moved from before the text to behind it.
  private func mask(_ side: SlitText.Side) -> CALayer {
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
    animation.duration = isLooping ? 2.2 : NameText.reveal
    animation.repeatCount = isLooping ? .infinity : 1
    // Stays at its end, and is still there once the view was out of its window.
    animation.fillMode = .forwards
    animation.isRemovedOnCompletion = false
    return animation
  }

  /// The masks go from the top too then, or the slit would lean the other way.
  override var isFlipped: Bool { true }

  /// A press is for what the text lies on.
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}
