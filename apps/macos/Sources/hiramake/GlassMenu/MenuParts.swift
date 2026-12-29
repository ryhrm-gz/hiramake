import HiramakeCore
import SwiftUI

extension View {
  /// The ground of a menu's card.
  func glassCard() -> some View {
    // Enough of the page's color to read it over anything: past the window's edge that may be dark in a light theme.
    background(Flexoki.bg2.opacity(0.6), in: .rect(cornerRadius: 14))
      .glassEffect(.regular.tint(Flexoki.bg2.opacity(0.5)), in: .rect(cornerRadius: 14))
  }

  /// The text of a menu's rows.
  func menuText() -> some View {
    font(.system(size: 13, weight: .medium)).foregroundStyle(Flexoki.tx).lineLimit(1)
  }
}

/// Between two groups of rows.
struct MenuDivider: View {
  var body: some View {
    Rectangle()
      .fill(Flexoki.tx.opacity(0.15))
      .frame(height: 1)
      .padding(.horizontal, 10)
      .frame(height: ModelMenuLayout.dividerHeight)
  }
}

struct MenuRow<Content: View>: View {
  let isHighlighted: Bool
  var height = ModelMenuLayout.rowHeight
  @ViewBuilder let content: Content

  var body: some View {
    HStack(spacing: 6) { content }
      .padding(.horizontal, 10)
      .frame(height: height)
      .background(isHighlighted ? Flexoki.tx.opacity(0.14) : .clear, in: .rect(cornerRadius: 8))
      .contentShape(.rect)
      .padding(.horizontal, ModelMenuLayout.padding)
  }
}

/// Whether a thread is at work, or when it last was, as in the page's lists of threads.
struct ThreadActivity: View {
  @Environment(Preferences.self) private var preferences
  let thread: FoundThread

  var body: some View {
    if thread.running {
      RunningMark()
    } else if let activity = thread.activity(at: .now, in: preferences.language) {
      Text(activity)
        .font(.system(size: 12))
        .monospacedDigit()
        .foregroundStyle(Flexoki.tx2)
    }
  }
}

/// That something is at work, as a thread or a run command.
struct RunningMark: View {
  @Environment(Preferences.self) private var preferences

  var body: some View {
    HStack(spacing: 6) {
      LoadingIcon().accessibilityHidden(true)
      Text(preferences.language.strings.common.running)
    }
    .font(.system(size: 12))
    .foregroundStyle(Flexoki.tx2)
  }
}
