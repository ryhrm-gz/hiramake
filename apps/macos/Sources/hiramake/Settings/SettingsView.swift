import HiramakeCore
import SwiftUI

/// The categories in a sidebar, and the settings of the one that is picked.
struct SettingsView: View {
  @Environment(SettingsNavigation.self) private var navigation
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  @State private var search = ""
  let setTitle: (String) -> Void

  var body: some View {
    let language = preferences.language
    let s = language.strings.settings
    NavigationSplitView(columnVisibility: .constant(.all)) {
      SettingsSidebar(search: search)
        .searchable(text: $search, placement: .sidebar, prompt: s.searchPrompt)
        .toolbar(removing: .sidebarToggle)
        .navigationSplitViewColumnWidth(220)
    } detail: {
      SettingsPage(place: navigation.place)
        // Each page starts at its top.
        .id(navigation.place)
        .toolbar { HistoryButtons() }
    }
    .onChange(of: navigation.place, initial: true) { setTitle($1.title(in: preferences.language)) }
    .onChange(of: preferences.language) { _, next in setTitle(navigation.place.title(in: next)) }
    // Menus and buttons; what is on, or the main thing to do, is `cy`.
    .tint(Flexoki.tx)
    .foregroundStyle(Flexoki.tx)
    .alert(
      s.saveFailed,
      isPresented: Binding(get: { store.saveError != nil }, set: { if !$0 { store.saveError = nil } }),
      presenting: store.saveError
    ) { _ in
    } message: {
      Text($0)
    }
  }
}

private struct HistoryButtons: ToolbarContent {
  @Environment(SettingsNavigation.self) private var navigation
  @Environment(Preferences.self) private var preferences

  var body: some ToolbarContent {
    let s = preferences.language.strings.settings
    ToolbarItemGroup(placement: .navigation) {
      Button(s.back, icon: .chevronLeft, size: 18, action: navigation.goBack)
        .keyboardShortcut("[")
        .disabled(!navigation.canGoBack)
      Button(s.forward, icon: .chevronRight, size: 18, action: navigation.goForward)
        .keyboardShortcut("]")
        .disabled(!navigation.canGoForward)
    }
  }
}

private struct SettingsPage: View {
  let place: SettingsNavigation.Place

  var body: some View {
    Group {
      if let prompt = place.prompt {
        OfServer { _ in PromptPage(prompt: prompt) }.frame(maxWidth: .infinity, maxHeight: .infinity)
      } else {
        form
      }
    }
    .background(Flexoki.bg)
  }

  private var form: some View {
    Form {
      switch place.category {
      case .general: GeneralSettings()
      case .notifications: NotificationSettings()
      case .shortcuts: ShortcutSettings()
      case .agents: OfServer { AgentsSettings(settings: $0) }
      case .prompts: OfServer { _ in PromptsSettings() }
      case .mcp: OfServer { McpSettings(settings: $0) }
      case .devices: MobileSettings()
      case .git: OfServer { GitSettings(settings: $0) }
      case .worktree: OfServer { WorktreeSettings(settings: $0) }
      case .repositories: OfServer { _ in RepositoriesSettings() }
      }
    }
    .formStyle(.grouped)
    .scrollContentBackground(.hidden)
  }
}

/// Settings that the server has, once it has told them.
private struct OfServer<Content: View>: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  @ViewBuilder let content: (ServerSettings) -> Content

  var body: some View {
    let s = preferences.language.strings
    if let settings = store.settings {
      content(settings)
    } else if let error = store.loadError {
      ContentUnavailableView {
        Label(s.settings.loadFailed, icon: .alertTriangle, size: 32)
      } description: {
        Text(error).foregroundStyle(Flexoki.tx2)
      } actions: {
        Button(s.common.retry) { Task { await store.reload() } }
      }
      .frame(maxWidth: .infinity)
    } else {
      Section { Text(s.settings.connecting).foregroundStyle(Flexoki.tx2) }
    }
  }
}
