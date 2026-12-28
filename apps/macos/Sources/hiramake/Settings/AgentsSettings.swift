import HiramakeCore
import SwiftUI

struct AgentsSettings: View {
  @Environment(SettingsStore.self) private var store
  let settings: ServerSettings

  var body: some View {
    Section {
      SettingRow("モデルと権限モードの一覧", "各エージェントで使えるモデルと権限モードを読み込み直します。") {
        Button(store.isLoadingModels ? "更新中…" : "更新") { Task { await store.loadModels(refresh: true) } }
          .disabled(store.isLoadingModels)
      }
      if let error = store.modelsError { Notice(text: error) }
    }
    ForEach(ProviderKind.allCases, id: \.self) { AgentSection(provider: $0, agent: settings.agent($0)) }
    Section {
      ModelRow(
        title: "命名モデル",
        description:
          "最初に送ったプロンプトから、スレッドのタイトルと Worktree のブランチ名を自動で付けます。タイトルはタブと履歴に、Worktree で最初に付いたものはサイドバーにも表示します。",
        noneLabel: "スレッドと同じ",
        choice: store.binding(settings.naming) { .naming($0) })
    }
  }
}

private struct AgentSection: View {
  @Environment(SettingsStore.self) private var store
  let provider: ProviderKind
  let agent: AgentSettings

  var body: some View {
    let modes = store.permissionModes(of: provider)
    Section {
      AgentCliRow(provider: provider)
      SettingRow("権限モード", modes.first { $0.id == agent.permissionMode }?.description) {
        OptionPicker(
          "\(provider.label) の権限モード", selection: store.binding(agent.permissionMode) { .permissionMode(provider, $0) },
          options: modes.map(\.id)
        ) { id in modes.first { $0.id == id }?.name ?? id }
      }
      SettingRow("デフォルトのモデル", nil) {
        ModelPicker(
          label: "\(provider.label) のデフォルトのモデル", menu: store.defaultsMenu(of: provider)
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
  let provider: ProviderKind

  var body: some View {
    let cli = store.agentClis[provider]
    let update = store.agentCliUpdates[provider]
    SettingRow("CLI のバージョン", description(cli, update)) {
      Button(update == .running ? "アップデート中…" : "アップデート") {
        Task { await store.updateAgentCli(of: provider) }
      }
      .disabled(cli?.version == nil || update == .running)
      .accessibilityLabel("\(provider.label) の CLI をアップデート")
    }
    if case .failed(let error) = update { Notice(text: error) }
  }

  private func description(_ cli: AgentCli?, _ update: AgentCliUpdateState?) -> String {
    guard let cli else { return "確認中…" }
    let version = cli.version ?? cli.error ?? ""
    if case .done(let update) = update { return "\(version)\n\(update.summary)" }
    return version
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
            Button("すべて解除") { store.setVisibleModels([], of: provider) }.disabled(agent.visibleModels == [])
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
