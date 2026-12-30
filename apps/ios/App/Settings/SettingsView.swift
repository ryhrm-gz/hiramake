import HiramakeCore
import SwiftUI

/// The settings of the phone and of the Mac's server, a page for each kind.
struct SettingsView: View {
  @Environment(AppModel.self) private var app
  @Environment(Preferences.self) private var preferences

  private static let groups: [[SettingsCategory]] = [
    [.general, .notifications], [.agents, .prompts, .mcp], [.git, .worktree, .repositories],
  ]

  var body: some View {
    @Bindable var store = app.settings
    let language = preferences.language
    let s = language.strings
    SheetFrame(title: s.sidebar.settings) {
      Form {
        ForEach(Self.groups, id: \.self) { group in
          Section {
            ForEach(group) { category in
              NavigationLink {
                SettingsPage(category: category)
              } label: {
                Label { Text(category.title(in: language)) } icon: { category.icon.image().foregroundStyle(Flexoki.tx2) }
              }
            }
          }
          .listRowBackground(Flexoki.card)
        }
        Section {
          NavigationLink {
            ResourcesView()
          } label: {
            Label { Text(s.resources.windowTitle) } icon: { PageIcon.pulse.image().foregroundStyle(Flexoki.tx2) }
          }
        }
        .listRowBackground(Flexoki.card)
        Section {
          ValueRow(s.phone.connectedTo, app.mac?.name ?? "")
          Button(s.phone.unpair, role: .destructive) { Task { await unpair() } }.foregroundStyle(Flexoki.reTx)
        }
        .listRowBackground(Flexoki.card)
      }
      .paper()
    }
    .environment(app.settings)
    .environment(app.resources)
    .foregroundStyle(Flexoki.tx)
    .task { await app.settings.reload() }
    .onDisappear { Task { await app.settings.saveTyped() } }
    .alert(
      s.settings.saveFailed, isPresented: Binding { store.saveError != nil } set: { if !$0 { store.saveError = nil } },
      presenting: store.saveError
    ) { _ in
    } message: {
      Text($0)
    }
  }

  private func unpair() async {
    let s = preferences.language.strings.phone
    guard let mac = app.mac,
      await Dialogs.confirm(
        s.unpairTitle(name: mac.name), nil, action: s.unpairConfirm, isDestructive: true, in: preferences.language)
    else { return }
    await app.unpair()
  }
}

extension SettingsCategory {
  fileprivate var icon: PageIcon {
    switch self {
    case .general, .shortcuts: .settings
    case .notifications: .bell
    case .agents: .sparkles
    case .prompts: .quote
    case .mcp: .cube
    case .devices: .phone
    case .git: .gitBranch
    case .worktree: .stack
    case .repositories: .folder
    }
  }
}

private struct SettingsPage: View {
  @Environment(Preferences.self) private var preferences
  let category: SettingsCategory

  var body: some View {
    Form {
      Group {
        switch category {
        case .general: GeneralSettings()
        case .notifications: NotificationSettings()
        case .agents: OfServer { AgentsSettings(settings: $0) }
        case .prompts: OfServer { _ in PromptsSettings() }
        case .mcp: OfServer { McpSettings(settings: $0) }
        case .git: OfServer { GitSettings(settings: $0) }
        case .worktree: OfServer { WorktreeSettings(settings: $0) }
        case .repositories: OfServer { _ in RepositoriesSettings() }
        // These are the Mac's own.
        case .shortcuts, .devices: EmptyView()
        }
      }
      .listRowBackground(Flexoki.card)
    }
    .paper()
    .scrollDismissesKeyboard(.interactively)
    .navigationTitle(category.title(in: preferences.language))
    .navigationBarTitleDisplayMode(.inline)
  }
}

/// Settings that the server has, once it has told them.
struct OfServer<Content: View>: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  @ViewBuilder let content: (ServerSettings) -> Content

  var body: some View {
    let s = preferences.language.strings
    if let settings = store.settings {
      content(settings)
    } else if let error = store.loadError {
      Section {
        Notice(text: error)
        Button(s.common.retry) { Task { await store.reload() } }
      } header: {
        Text(s.settings.loadFailed)
      }
    } else {
      LoadingIcon(size: 22).frame(maxWidth: .infinity).listRowBackground(Color.clear)
    }
  }
}

/// Why something did not work.
struct Notice: View {
  let text: String

  var body: some View { Text(text).font(.subheadline).foregroundStyle(Flexoki.reTx).textSelection(.enabled) }
}

/// A setting with a line about it, where the name alone does not say what it does.
struct SettingText: View {
  let title: String
  let description: String?

  init(_ title: String, _ description: String?) {
    self.title = title
    self.description = description
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(title)
      if let description { Text(description).font(.footnote).foregroundStyle(Flexoki.tx2) }
    }
  }
}

/// What a setting is right now, which is changed elsewhere.
struct ValueRow: View {
  let title: String
  let value: String

  init(_ title: String, _ value: String) {
    self.title = title
    self.value = value
  }

  var body: some View { LabeledContent(title) { Text(value).foregroundStyle(Flexoki.tx2) } }
}

extension SettingsStore {
  /// `value`, saved as the change that `change` makes of a new one.
  func binding<Value: Sendable>(
    _ value: Value, _ change: @escaping @MainActor @Sendable (Value) -> SettingsChange
  ) -> Binding<Value> {
    Binding(get: { value }, set: { self.save(change($0)) })
  }
}
