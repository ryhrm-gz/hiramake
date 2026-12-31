import HiramakeCore
import SwiftUI

/// What opens at a button of the page: its menu, and the prompt of a git action.
struct PagePopovers: View {
  @Environment(AppModel.self) private var app

  var body: some View {
    let frame = app.frame
    ZStack(alignment: .topLeading) {
      Color.clear
      if let menu = frame.menu {
        PopoverAt(place: menu.state.button, isUp: menu.state.side == .top) {
          frame.perform(.closeMenu(id: menu.id))
        } content: {
          PageMenu(state: menu.state) { frame.perform(.pickMenuItem(id: menu.id, $0)) }
        }
        .id(menu.id)
      }
      if let prompt = frame.gitPrompt {
        PopoverAt(place: prompt.state.button, isUp: false) {
          frame.perform(.closeGitPrompt(id: prompt.id))
        } content: {
          GitPrompt(text: prompt.state.text)
        }
        .id(prompt.id)
      }
    }
    .allowsHitTesting(false)
  }
}

private struct PopoverAt<Content: View>: View {
  let place: PagePlace
  let isUp: Bool
  let onClose: () -> Void
  @ViewBuilder let content: Content
  @State private var isShown = false

  var body: some View {
    Color.clear
      .frame(width: place.width, height: place.height)
      .popover(isPresented: $isShown, arrowEdge: isUp ? .bottom : .top) {
        content.foregroundStyle(Flexoki.tx).presentationCompactAdaptation(.popover)
      }
      .offset(x: place.x, y: place.y)
      .onAppear { isShown = true }
      .onChange(of: isShown) { if !isShown { onClose() } }
  }
}

private struct PageMenu: View {
  @Environment(Preferences.self) private var preferences
  let state: MenuState
  let onPick: (String) -> Void
  @State private var height = 0.0

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(Array(state.groups.enumerated()), id: \.offset) { index, items in
          if index > 0 { Flexoki.ui.frame(height: 1).padding(.vertical, 6) }
          ForEach(items, id: \.value) { item in
            Button { onPick(item.value) } label: { row(item) }.buttonStyle(RowButtonStyle()).disabled(!item.enabled)
          }
        }
      }
      .padding(8)
      .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    }
    .scrollBounceBehavior(.basedOnSize)
    .frame(minWidth: 220, maxWidth: 340)
    .frame(height: height == 0 ? nil : min(height, 380))
  }

  private func row(_ item: MenuState.Item) -> some View {
    let language = preferences.language
    return HStack(spacing: 10) {
      if let thread = item.thread {
        ProviderLogo(provider: thread.provider, size: 16)
        VStack(alignment: .leading, spacing: 1) {
          Text(thread.title).lineLimit(1)
          Text(thread.place).font(.caption).foregroundStyle(Flexoki.tx2).lineLimit(1)
        }
      } else {
        if let icon = item.icon {
          let pageIcon: PageIcon =
            switch icon {
            case .plus: .plus
            case .folder: .folder
            case .folderPlus: .folderPlus
            case .gitBranch: .gitBranch
            case .home: .home
            }
          pageIcon.image(size: 16).foregroundStyle(Flexoki.tx2)
        }
        Text(item.label).foregroundStyle(item.enabled ? Flexoki.tx : Flexoki.tx2).multilineTextAlignment(.leading)
      }
      Spacer(minLength: 0)
      if let thread = item.thread {
        if thread.running {
          LoadingIcon().accessibilityLabel(language.strings.common.running)
        } else if let activity = thread.activity(at: .now, in: language) {
          Text(activity).font(.caption).foregroundStyle(Flexoki.tx2)
        }
      }
      if item.picked { PageIcon.check.image(size: 16).accessibilityHidden(true) }
    }
    .font(.subheadline)
    .padding(.horizontal, 10)
    .frame(minHeight: 44)
    .accessibilityAddTraits(item.picked ? .isSelected : [])
  }
}

private struct GitPrompt: View {
  @Environment(Preferences.self) private var preferences
  let text: String
  @State private var height = 0.0

  var body: some View {
    ScrollView {
      Text(text)
        .font(.footnote)
        .lineSpacing(3)
        .textSelection(.enabled)
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    }
    .scrollBounceBehavior(.basedOnSize)
    .frame(width: 340, height: min(max(height, 60), 380))
    .accessibilityLabel(preferences.language.strings.git.systemPrompt)
  }
}
