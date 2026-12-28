import HiramakeCore
import SwiftUI

struct GitSettings: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let settings: ServerSettings

  var body: some View {
    let s = preferences.language.strings.settings
    Section(s.gitCommitSection) {
      SettingToggle(
        s.gitCoAuthor,
        s.gitCoAuthorDescription,
        isOn: store.binding(settings.coAuthor) { .coAuthor($0) })
    }
    Section(s.gitBranchSection) {
      BranchPrefix(prefix: settings.branchPrefix)
    }
    Section(s.gitMainWorktreeSection) {
      SettingToggle(
        s.gitPullMainWorktree,
        s.gitPullMainWorktreeDescription,
        isOn: store.binding(settings.pullMainWorktree) { .pullMainWorktree($0) })
    }
  }
}

private struct BranchPrefix: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let prefix: String
  /// Nil unless something has been typed and not saved yet.
  @State private var typed: String?
  @FocusState private var isTyping: Bool

  var body: some View {
    let s = preferences.language.strings.settings
    SettingRow(s.gitBranchPrefix, s.gitBranchPrefixDescription) {
      TextField(
        s.gitBranchPrefix, text: Binding(get: { typed ?? prefix }, set: { typed = $0 }),
        prompt: Text(s.gitBranchPrefixNone).foregroundStyle(Flexoki.tx3)
      )
      .textFieldStyle(.plain)
      .font(.callout.monospaced())
      .autocorrectionDisabled()
      .frame(width: 160)
      .fieldBox()
      .focused($isTyping)
      .onSubmit(save)
      .onChange(of: isTyping) { if !isTyping { save() } }
      .onDisappear(perform: save)
    }
  }

  private func save() {
    guard let typed else { return }
    self.typed = nil
    let next = typed.trimmingCharacters(in: .whitespaces)
    if next != prefix { store.save(.branchPrefix(next)) }
  }
}
