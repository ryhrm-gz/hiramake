import HiramakeCore
import SwiftUI

/// The categories in a sidebar, and the settings of the one that is picked.
struct SettingsView: View {
  @Environment(SettingsNavigation.self) private var navigation
  @State private var search = ""
  let setTitle: (String) -> Void

  var body: some View {
    NavigationSplitView(columnVisibility: .constant(.all)) {
      SettingsSidebar(search: search)
        .searchable(text: $search, placement: .sidebar, prompt: "設定を検索")
        .toolbar(removing: .sidebarToggle)
        .navigationSplitViewColumnWidth(220)
    } detail: {
      SettingsPage(category: navigation.category)
        // Each category starts at its top.
        .id(navigation.category)
        .toolbar { HistoryButtons() }
    }
    .onChange(of: navigation.category, initial: true) { setTitle($1.title) }
    // Menus and buttons; what is on, or the main thing to do, is `bl`.
    .tint(Flexoki.tx)
    .foregroundStyle(Flexoki.tx)
  }
}

private struct HistoryButtons: ToolbarContent {
  @Environment(SettingsNavigation.self) private var navigation

  var body: some ToolbarContent {
    ToolbarItemGroup(placement: .navigation) {
      Button("戻る", systemImage: "chevron.left", action: navigation.goBack)
        .keyboardShortcut("[")
        .disabled(!navigation.canGoBack)
      Button("進む", systemImage: "chevron.right", action: navigation.goForward)
        .keyboardShortcut("]")
        .disabled(!navigation.canGoForward)
    }
  }
}

private struct SettingsPage: View {
  let category: SettingsCategory

  var body: some View {
    Form {
      switch category {
      case .general: GeneralSettings()
      case .agents: OfServer { AgentsSettings(settings: $0) }
      case .git: OfServer { GitSettings(settings: $0) }
      case .worktree: OfServer { WorktreeSettings(settings: $0) }
      case .projects: OfServer { _ in ProjectsSettings() }
      }
    }
    .formStyle(.grouped)
    .scrollContentBackground(.hidden)
    .background(Flexoki.bg)
  }
}

/// Settings that the server has, once it has told them.
private struct OfServer<Content: View>: View {
  @Environment(SettingsStore.self) private var store
  @ViewBuilder let content: (ServerSettings) -> Content

  var body: some View {
    if let error = store.error {
      Section { Notice(text: error) }
    }
    if let settings = store.settings {
      content(settings)
    } else if store.error == nil {
      Section { Text("サーバーに接続しています…").foregroundStyle(Flexoki.tx2) }
    }
  }
}
