import HiramakeCore
import SwiftUI

/// The open tabs, to go to one, to close it or to give it another place.
struct TabsSheet: View {
  @Environment(AppModel.self) private var app
  @Environment(Preferences.self) private var preferences
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    let s = preferences.language.strings
    SheetFrame(title: s.phone.tabs) {
      List {
        if let pane = app.frame.focusedPane {
          ForEach(pane.state.tabs) { tab in
            TabRow(
              tab: tab, isShown: tab.key == pane.state.activeKey,
              onPick: {
                app.frame.perform(.selectTab(pane: pane.id, key: tab.key))
                dismiss()
              },
              onClose: pane.state.canClose(tab) ? { app.frame.perform(.closeTab(pane: pane.id, key: tab.key)) } : nil)
          }
          .onMove { from, to in
            guard let from = from.first, pane.state.tabs.indices.contains(from) else { return }
            // `to` counts the tab that is moved too.
            let index = to > from ? to - 1 : to
            app.frame.perform(.moveTab(pane: pane.id, key: pane.state.tabs[from].key, to: index))
          }
          .listRowBackground(Flexoki.card)
          .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 4))
        }
      }
      .paper()
    }
    .foregroundStyle(Flexoki.tx)
    .presentationDetents([.medium, .large])
  }
}

private struct TabRow: View {
  @Environment(Preferences.self) private var preferences
  let tab: PaneState.Tab
  let isShown: Bool
  let onPick: () -> Void
  /// Nil for one that stays.
  let onClose: (() -> Void)?

  var body: some View {
    HStack(spacing: 0) {
      Button(action: onPick) {
        HStack(spacing: 12) {
          TabIcon(tab: tab)
          NameText(text: tab.title, isNaming: tab.naming).fontWeight(isShown ? .semibold : .regular)
          Spacer(minLength: 0)
          TabMark(tab: tab)
        }
        .frame(minHeight: 50)
        .contentShape(.rect)
      }
      .accessibilityAddTraits(isShown ? .isSelected : [])
      if let onClose {
        IconButton(label: preferences.language.strings.shortcuts.closeTab, icon: .close, size: 16, action: onClose)
          .foregroundStyle(Flexoki.tx2)
      } else {
        Color.clear.frame(width: 12, height: 1)
      }
    }
    .buttonStyle(.plain)
  }
}

private struct TabIcon: View {
  let tab: PaneState.Tab

  var body: some View {
    Group {
      if let provider = tab.provider {
        ProviderLogo(provider: provider, size: 18)
      } else {
        (tab.file?.icon ?? tab.tool?.kind?.icon ?? .message).image(size: 18).foregroundStyle(Flexoki.tx2)
      }
    }
    .frame(width: 20)
    .accessibilityHidden(true)
  }
}
