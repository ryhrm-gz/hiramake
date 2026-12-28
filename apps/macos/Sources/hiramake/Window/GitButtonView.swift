import HiramakeCore
import SwiftUI

/// Does the next thing git can do in the shown worktree. The chevron at its end opens a menu of all that can be done.
/// While something is on its way it only says so.
struct GitButtonView: View {
  @Environment(Preferences.self) private var preferences
  let state: GitButtonState
  /// Only the icon, where there is no room for the label too.
  let isShort: Bool
  let onPick: (String) -> Void

  var body: some View {
    let language = preferences.language
    HStack(spacing: 0) {
      Button {
        onPick(state.main.value)
      } label: {
        MainLabel(state: state, isShort: isShort)
      }
      .modifier(GitButtonPart())
      .allowsHitTesting(!state.running)
      .help(state.main.note.map { language.strings.shortcuts.tipFormat(shortcut: $0, title: state.main.label) } ?? state.main.label)
      .accessibilityLabel(state.main.label)
      if !state.others.isEmpty {
        Rectangle().fill(.quaternary).frame(width: 1, height: 18)
        GitMenuButton(items: [state.main] + state.others, onPick: onPick)
      }
    }
    .foregroundStyle(hasConflicts ? AnyShapeStyle(Flexoki.orTx) : AnyShapeStyle(.primary))
    .clipShape(.capsule)
    .glassEffect(hasConflicts ? .regular.tint(Flexoki.orBg2).interactive() : .regular.interactive(), in: .capsule)
    .accessibilityElement(children: .contain)
    .accessibilityLabel(language.strings.git.actions)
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
        LoadingIcon(size: 14)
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
  @Environment(Preferences.self) private var preferences
  let items: [GitButtonState.Item]
  let onPick: (String) -> Void
  @State private var menu = ListMenu(width: ModelMenuLayout.menuWidth)

  var body: some View {
    let chooseLabel = preferences.language.strings.git.chooseAction
    // The keys and VoiceOver press this one, the pointer what lies over it.
    Button(action: toggle) {
      PageIcon.chevronDown.image(size: 14).frame(width: 32, height: 36).contentShape(.rect)
    }
    .overlay { PopupAnchor(popup: menu.popup, onPress: toggle).accessibilityHidden(true) }
    .modifier(GitButtonPart(isOpen: menu.popup.isOpen))
    .onChange(of: items) { menu.update([rows], onPick: pick) }
    .onDisappear { menu.popup.close() }
    .help(chooseLabel)
    .accessibilityLabel(chooseLabel)
  }

  /// First what the button itself does, which is marked.
  private var rows: [ListMenu.Item] {
    items.enumerated().map { index, item in
      ListMenu.Item(label: item.label, note: item.note, icon: gitIcon(item.value), isPicked: index == 0)
    }
  }

  private func toggle() { menu.toggle([rows], onPick: pick) }

  private func pick(_ index: Int) { onPick(items[index].value) }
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

/// The icon of an operation, by the value that the page has for it (`gitOperations.ts`).
private func gitIcon(_ value: String) -> PageIcon {
  switch value {
  case "commit": .gitCommit
  case "commitAndPush": .cloudUpload
  case "push": .arrowUp
  case "createPullRequest", "openPullRequest": .gitPullRequest
  case "mergeFromBase": .arrowDown
  case "mergeIntoBase", "mergePullRequest": .gitMerge
  case "resolveConflicts", "fixChecks": .wand
  case "addressReview": .message
  case "removeWorktree": .trash
  default: .gitCommit
  }
}

extension AnyTransition {
  /// Springs out of the end of the bar, where the button stands, and back into it.
  @MainActor static var gitButton: AnyTransition { .scale(scale: 0.2, anchor: .trailing).combined(with: .opacity) }
}
