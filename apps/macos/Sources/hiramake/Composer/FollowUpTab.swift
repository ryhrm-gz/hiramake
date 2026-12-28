import HiramakeCore
import SwiftUI

/// A tab on the card's edge while a turn runs, which sends the message as the key it names does: not the way the send key
/// would.
struct FollowUpTab: View {
  @Environment(Preferences.self) private var preferences
  let followUp: FollowUp
  let action: () -> Void
  @State private var isHovered = false

  private static let shape = UnevenRoundedRectangle(topLeadingRadius: 8, topTrailingRadius: 8)

  var body: some View {
    let language = preferences.language
    let title = followUp.title(in: language)
    Button(action: action) {
      Text("\(Text("Tab").foregroundStyle(Flexoki.tx)) \(language.strings.composer.followUpHint(action: title))")
        .font(.system(size: 11))
        .foregroundStyle(Flexoki.tx2)
        .padding(.horizontal, 10)
        .frame(height: 22)
        .background(isHovered ? Flexoki.ui2 : Flexoki.ui, in: Self.shape)
        .overlay { Self.shape.strokeBorder(Flexoki.ui2) }
        .contentShape(Self.shape)
        .animation(.easeOut(duration: isHovered ? 0.12 : 0.2), value: isHovered)
    }
    .buttonStyle(.plain)
    .onHover { isHovered = $0 }
    .accessibilityLabel(title)
    // Clear of the card's round corner.
    .padding(.trailing, 20)
  }
}

/// How long the turn has run.
struct Elapsed: View {
  @Environment(Preferences.self) private var preferences
  let state: ComposerState

  var body: some View {
    TimelineView(.periodic(from: .now, by: 1)) { context in
      Text(state.elapsed(at: context.date) ?? "")
        .font(.system(size: 12))
        .monospacedDigit()
        .foregroundStyle(Flexoki.tx2)
    }
    .accessibilityLabel(preferences.language.strings.composer.elapsed)
  }
}

/// Goes around a button while a turn runs.
struct RunningRing: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private static let arc: some Shape = Circle()
    .trim(from: 0, to: 0.25)
    .rotation(.degrees(-90))
    .stroke(style: StrokeStyle(lineWidth: 2, lineCap: .round))

  var body: some View {
    ZStack {
      Circle().stroke(Flexoki.ui2, lineWidth: 2)
      LoopingShape(shape: Self.arc, color: Flexoki.cy, isTurning: !reduceMotion)
    }
    .frame(width: 34, height: 34)
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}
