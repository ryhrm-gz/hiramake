import HiramakeCore
import SwiftUI

struct AgentsSettings: View {
  @Environment(SettingsStore.self) private var store
  let settings: ServerSettings

  var body: some View {
    Section {
      SettingRow("モデル一覧", "各エージェントで使えるモデルを読み込み直します。") {
        Button(store.isLoadingModels ? "更新中…" : "更新") { Task { await store.loadModels(refresh: true) } }
          .disabled(store.isLoadingModels)
      }
      if let error = store.modelsError { Notice(text: error) }
    }
    ForEach(ProviderKind.allCases, id: \.self) { AgentSection(provider: $0, agent: settings.agent($0)) }
  }
}

private struct AgentSection: View {
  @Environment(SettingsStore.self) private var store
  let provider: ProviderKind
  let agent: AgentSettings

  var body: some View {
    Section {
      Picker("権限モード", selection: store.binding(agent.permissionMode) { .permissionMode(provider, $0) }) {
        ForEach(provider.permissionModes, id: \.self) { Text($0.label) }
      }
      Picker("デフォルト Model", selection: store.binding(agent.defaultModel) { .defaultModel(provider, $0) }) {
        Text("エージェントのデフォルト").tag(String?.none)
        ForEach(store.defaultModels(of: provider)) { Text($0.name).tag(String?.some($0.id)) }
      }
      Picker("デフォルト Effort", selection: store.binding(agent.defaultEffort) { .defaultEffort(provider, $0) }) {
        Text("エージェントのデフォルト").tag(EffortLevel?.none)
        ForEach(provider.effortLevels, id: \.self) { Text($0.label).tag(EffortLevel?.some($0)) }
      }
      VisibleModels(provider: provider, agent: agent)
    } header: {
      ProviderLabel(provider: provider)
    }
  }
}

/// Which models the prompt's menu offers.
private struct VisibleModels: View {
  @Environment(SettingsStore.self) private var store
  let provider: ProviderKind
  let agent: AgentSettings
  @State private var isExpanded = false

  var body: some View {
    let catalog = store.catalogs[provider]
    let models = catalog?.models ?? []
    let count = models.count { store.isVisible($0, of: provider) }
    if let error = catalog?.error {
      Notice(text: error)
    } else if models.isEmpty {
      LabeledContent("入力欄に表示するモデル", value: store.isLoadingModels ? "読み込み中…" : "利用可能なモデルがありません")
    } else {
      DisclosureGroup(isExpanded: $isExpanded) {
        VStack(alignment: .leading, spacing: 8) {
          HStack {
            Button("すべて選択") { store.setVisibleModels(nil, of: provider) }.disabled(agent.visibleModels == nil)
            Button("クリア") { store.setVisibleModels([], of: provider) }.disabled(agent.visibleModels == [])
          }
          ForEach(models) { ModelToggle(provider: provider, model: $0) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 4)
      } label: {
        SettingRow("入力欄に表示するモデル", count == 0 ? "選択されていないため、エージェントのデフォルトが使われます。" : nil) {
          Text("\(count) / \(models.count) 件")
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
    .tint(Flexoki.bl)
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
