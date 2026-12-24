import HiramakeCore
import SwiftUI

/// Does the next thing git can do in the shown worktree. The chevron at its end opens a menu of all that can be done.
/// While something is on its way it only says so.
struct GitButtonView: View {
  let state: GitButtonState
  /// Only the icon, where there is no room for the label too.
  let isShort: Bool
  let onPick: (String) -> Void

  var body: some View {
    HStack(spacing: 0) {
      Button {
        onPick(state.main.value)
      } label: {
        MainLabel(state: state, isShort: isShort)
      }
      .modifier(GitButtonPart())
      .allowsHitTesting(!state.running)
      .help(state.main.note.map { "\(state.main.label)（\($0)）" } ?? state.main.label)
      .accessibilityLabel(state.main.label)
      if !state.others.isEmpty {
        Rectangle().fill(.quaternary).frame(width: 1, height: 18)
        GitMenuButton(items: [state.main] + state.others, onPick: onPick)
      }
    }
    .foregroundStyle(hasConflicts ? AnyShapeStyle(Flexoki.yeTx) : AnyShapeStyle(.primary))
    .clipShape(.capsule)
    .glassEffect(hasConflicts ? .regular.tint(Flexoki.yeBg2).interactive() : .regular.interactive(), in: .capsule)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Git の操作")
  }

  /// They come first only when there are some.
  private var hasConflicts: Bool { state.main.value == "resolveConflicts" && !state.running }
}

private struct MainLabel: View {
  let state: GitButtonState
  let isShort: Bool

  var body: some View {
    HStack(spacing: 6) {
      if state.running {
        StatusDot(color: Flexoki.bl, isPulsing: true)
      } else {
        gitIcon(state.main.value).image(size: 16)
      }
      if !isShort {
        Text(state.main.label)
          .font(.system(size: 12, weight: .medium))
          .foregroundStyle(state.running ? AnyShapeStyle(.secondary) : AnyShapeStyle(.foreground))
          .lineLimit(1)
          .truncationMode(.middle)
          .contentTransition(.opacity)
      }
    }
    .padding(.leading, 14)
    .padding(.trailing, state.others.isEmpty ? 14 : 10)
    .frame(height: 36)
    .contentShape(.rect)
  }
}

private struct GitMenuButton: View {
  let items: [GitButtonState.Item]
  let onPick: (String) -> Void
  @State private var menu = GitMenu()

  var body: some View {
    // The keys and VoiceOver press this one, the pointer what lies over it.
    Button(action: toggle) {
      TablerIcon.chevronDown.image(size: 14).frame(width: 32, height: 36).contentShape(.rect)
    }
    .overlay { PopupAnchor(popup: menu.popup, onPress: toggle).accessibilityHidden(true) }
    .modifier(GitButtonPart(isOpen: menu.popup.isOpen))
    .onChange(of: items) { menu.update(items, onPick: onPick) }
    .onDisappear { menu.popup.close() }
    .help("git の操作を選ぶ")
    .accessibilityLabel("git の操作を選ぶ")
  }

  private func toggle() { menu.toggle(items, onPick: onPick) }
}

/// Lit while the pointer is on it, as the glass is that of both halves.
private struct GitButtonPart: ViewModifier {
  var isOpen = false
  @State private var isHovered = false

  func body(content: Content) -> some View {
    content
      .buttonStyle(.plain)
      .background { if isHovered || isOpen { Rectangle().fill(.quaternary.opacity(0.6)) } }
      .onHover { isHovered = $0 }
  }
}

extension AnyTransition {
  /// Springs out of the end of the bar, where the button stands, and back into it.
  @MainActor static var gitButton: AnyTransition { .scale(scale: 0.2, anchor: .trailing).combined(with: .opacity) }
}
