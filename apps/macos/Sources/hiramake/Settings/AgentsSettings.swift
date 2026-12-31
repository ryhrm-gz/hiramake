import HiramakeCore
import SwiftUI

struct AgentsSettings: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let settings: ServerSettings

  var body: some View {
    let s = preferences.language.strings
    Section {
      SettingRow(s.settings.agentsModelsList, s.settings.agentsModelsListDescription) {
        Button(store.isLoadingModels ? s.settings.agentsRefreshing : s.common.refresh) {
          Task { await store.loadModels(refresh: true) }
        }
        .disabled(store.isLoadingModels)
      }
      if let error = store.modelsError { Notice(text: error) }
    }
    ForEach(ProviderKind.allCases, id: \.self) { AgentSection(provider: $0, agent: settings.agent($0)) }
    Section {
      ModelRow(
        title: s.settings.agentsNamingModel,
        description: s.settings.agentsNamingModelDescription,
        noneLabel: s.settings.agentsSameAsThread,
        choice: store.binding(settings.naming) { .naming($0) })
      SettingToggle(
        s.settings.agentsAutoResumeOnUsageReset,
        s.settings.agentsAutoResumeOnUsageResetDescription,
        isOn: store.binding(settings.autoResumeOnUsageReset) { .autoResumeOnUsageReset($0) })
    }
  }
}

private struct AgentSection: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let provider: ProviderKind
  let agent: AgentSettings

  var body: some View {
    let language = preferences.language
    let s = language.strings.settings
    let modes = store.permissionModes(of: provider)
    Section {
      AgentCliRow(provider: provider)
      SettingRow(s.agentsPermissionMode, modes.first { $0.id == agent.permissionMode }?.description) {
        OptionPicker(
          s.agentsProviderPermissionMode(provider: provider.label),
          selection: store.binding(agent.permissionMode) { .permissionMode(provider, $0) },
          options: modes.map(\.id)
        ) { id in modes.first { $0.id == id }?.name ?? id }
      }
      SettingRow(s.agentsDefaultModel, nil) {
        ModelPicker(
          label: s.agentsProviderDefaultModel(provider: provider.label),
          menu: store.defaultsMenu(of: provider, in: language)
        ) {
          switch $0 {
          case .model(_, let value): store.save(.defaultModel(provider, value.isEmpty ? nil : value))
          case .effort(let value): store.save(.defaultEffort(provider, EffortLevel(rawValue: value)))
          case .none: break
          }
        }
      }
      VisibleModels(provider: provider, agent: agent)
    } header: {
      ProviderLabel(provider: provider)
    }
  }
}

/// The version of the agent's command, and its update.
private struct AgentCliRow: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let provider: ProviderKind

  var body: some View {
    let language = preferences.language
    let s = language.strings.settings
    let cli = store.agentClis[provider]
    let update = store.agentCliUpdates[provider]
    SettingRow(s.agentsCliVersion, description(cli, update, in: language)) {
      Button(update == .running ? s.agentsUpdating : s.agentsUpdate) {
        Task { await store.updateAgentCli(of: provider) }
      }
      .disabled(cli?.version == nil || update == .running)
      .accessibilityLabel(s.agentsUpdateCliLabel(provider: provider.label))
    }
    if case .failed(let error) = update { Notice(text: error) }
  }

  private func description(_ cli: AgentCli?, _ update: AgentCliUpdateState?, in language: AppLanguage) -> String {
    guard let cli else { return language.strings.settings.agentsChecking }
    let version = cli.version ?? cli.error ?? ""
    if case .done(let update) = update { return "\(version)\n\(update.summary(in: language))" }
    if let next = cli.availableUpdate {
      return "\(version) · \(language.strings.agentCli.updateAvailable(version: next))"
    }
    return version
  }
}

/// Which models the prompt's menu offers.
private struct VisibleModels: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let provider: ProviderKind
  let agent: AgentSettings
  @State private var isExpanded = false

  var body: some View {
    let s = preferences.language.strings
    let catalog = store.catalogs[provider]
    let models = catalog?.models ?? []
    let count = models.count { store.isVisible($0, of: provider) }
    if let error = catalog?.error {
      Notice(text: error)
    } else if models.isEmpty {
      LabeledContent(
        s.settings.agentsVisibleModels, value: store.isLoadingModels ? s.common.loading : s.settings.agentsNoModels)
    } else {
      DisclosureGroup(isExpanded: $isExpanded) {
        VStack(alignment: .leading, spacing: 8) {
          HStack {
            Button(s.settings.agentsSelectAll) { store.setVisibleModels(nil, of: provider) }.disabled(
              agent.visibleModels == nil)
            Button(s.settings.agentsDeselectAll) { store.setVisibleModels([], of: provider) }.disabled(
              agent.visibleModels == [])
          }
          ForEach(models) { ModelToggle(provider: provider, model: $0) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 4)
      } label: {
        SettingRow(s.settings.agentsVisibleModels, count == 0 ? s.settings.agentsNoneSelectedDescription : nil) {
          Text(s.settings.agentsSelectedCount(selected: "\(count)", total: "\(models.count)"))
        }
        // The group itself takes clicks on its arrow only.
        .contentShape(.rect)
        .onTapGesture { withAnimation { isExpanded.toggle() } }
        .accessibilityAction { isExpanded.toggle() }
      }
    }
  }
}

private struct ModelToggle: View {
  @Environment(SettingsStore.self) private var store
  let provider: ProviderKind
  let model: ProviderModel

  var body: some View {
    let isVisible = Binding(
      get: { store.isVisible(model, of: provider) },
      set: { store.setModel(model.id, of: provider, isVisible: $0) })
    Toggle(isOn: isVisible) {
      HStack(alignment: .firstTextBaseline) {
        Text(model.name)
        if model.name != model.id { Text(model.id).font(.caption.monospaced()).foregroundStyle(Flexoki.tx2) }
      }
      if let description = model.description, !description.isEmpty {
        Text(description).foregroundStyle(Flexoki.tx2)
      }
    }
    .toggleStyle(.checkbox)
    .tint(Flexoki.cy)
  }
}

extension SettingsStore {
  /// `value`, saved as the change that `change` makes of a new one.
  func binding<Value: Sendable>(
    _ value: Value, _ change: @escaping @MainActor @Sendable (Value) -> SettingsChange
  ) -> Binding<Value> {
    Binding(get: { value }, set: { self.save(change($0)) })
  }
}
