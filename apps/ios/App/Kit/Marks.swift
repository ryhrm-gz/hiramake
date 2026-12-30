import HiramakeCore
import SwiftUI

/// Something waits for an answer of the user's.
struct WaitingIcon: View {
  var body: some View { PageIcon.question.image(size: 16).foregroundStyle(Flexoki.ye) }
}

/// Says by its color how a thread or a worktree is: unread in yellow, failed in red.
struct StatusDot: View {
  let color: Color

  var body: some View { Circle().fill(color).frame(width: 8, height: 8) }
}

/// Goes around a button while a turn runs.
struct RunningRing: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    ZStack {
      Circle().stroke(Flexoki.ui2, lineWidth: 2)
      TurningArc(color: Flexoki.cy, isTurning: !reduceMotion)
    }
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}

/// A quarter of a circle, which Core Animation has go around.
private struct TurningArc: UIViewRepresentable {
  let color: Color
  let isTurning: Bool

  func makeUIView(context: Context) -> ArcView { ArcView() }

  func updateUIView(_ view: ArcView, context: Context) {
    view.arc.strokeColor = color.resolve(in: context.environment).cgColor
    view.isTurning = isTurning
  }

  final class ArcView: UIView {
    let arc = CAShapeLayer()
    /// Only a change starts it anew, or it would jump back each time SwiftUI updates the view.
    var isTurning = false {
      didSet {
        guard isTurning != oldValue else { return }
        arc.removeAllAnimations()
        guard isTurning else { return }
        let turn = CABasicAnimation(keyPath: "transform.rotation.z")
        turn.fromValue = 0
        turn.toValue = 2 * Double.pi
        turn.duration = 1.6
        turn.repeatCount = .infinity
        // Else it is gone once the view was out of its window, or the app in the background.
        turn.isRemovedOnCompletion = false
        arc.add(turn, forKey: "turn")
      }
    }

    init() {
      super.init(frame: .zero)
      arc.fillColor = nil
      arc.lineWidth = 2
      arc.lineCap = .round
      arc.strokeEnd = 0.25
      layer.addSublayer(arc)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
      super.layoutSubviews()
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      arc.frame = bounds
      arc.path = UIBezierPath(
        arcCenter: CGPoint(x: bounds.midX, y: bounds.midY), radius: bounds.width / 2, startAngle: -.pi / 2,
        endAngle: 1.5 * .pi, clockwise: true
      ).cgPath
      CATransaction.commit()
    }
  }
}

/// A title or a branch, cut off where there is no room. While a model makes a name for what it stands for, a light along
/// "/" goes through it, as in the page (`NameText.ts`).
struct NameText: View {
  let text: String
  let isNaming: Bool
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    let line = Text(text).lineLimit(1)
    if isNaming && !reduceMotion {
      line.foregroundStyle(Flexoki.tx3).overlay {
        TimelineView(.animation) { context in
          let phase = context.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 2.2) / 2.2
          line.foregroundStyle(Flexoki.tx).frame(maxWidth: .infinity, alignment: .leading).mask {
            LinearGradient(
              stops: [
                .init(color: .clear, location: phase * 1.6 - 0.5), .init(color: .black, location: phase * 1.6 - 0.25),
                .init(color: .clear, location: phase * 1.6),
              ], startPoint: UnitPoint(x: 0, y: 1), endPoint: UnitPoint(x: 1, y: 0.6))
          }
        }
        .accessibilityHidden(true)
      }
    } else {
      line
    }
  }
}

/// Something is on its way.
struct Pulsing: ViewModifier {
  let isOn: Bool
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  func body(content: Content) -> some View {
    content.phaseAnimator(isOn && !reduceMotion ? [1, 0.5] : [1]) {
      $0.opacity($1)
    } animation: { _ in
      .easeInOut(duration: 1)
    }
  }
}
