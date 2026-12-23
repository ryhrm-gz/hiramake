import HiramakeCore
import SwiftUI

/// The model for one of the app's own jobs: its provider, and then the model and the effort.
struct ModelRow: View {
  let title: String
  let description: String
  /// What no choice is called.
  let noneLabel: String?
  @Binding var choice: ModelChoice?

  /// For a job that always has a model.
  init(title: String, description: String, choice: Binding<ModelChoice>) {
    self.init(
      title: title, description: description, noneLabel: nil,
      choice: Binding(get: { choice.wrappedValue }, set: { if let next = $0 { choice.wrappedValue = next } }))
  }

  init(title: String, description: String, noneLabel: String?, choice: Binding<ModelChoice?>) {
    self.title = title
    self.description = description
    self.noneLabel = noneLabel
    self._choice = choice
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      SettingHeading(title, description)
      HStack(spacing: 8) {
        ProviderPicker(title: title, noneLabel: noneLabel, choice: $choice)
        if let choice { ModelAndEffort(title: title, choice: choice) { self.choice = $0 } }
      }
      .labelsHidden()
      .frame(maxWidth: .infinity, alignment: .trailing)
    }
  }
}

private struct ProviderPicker: View {
  let title: String
  let noneLabel: String?
  @Binding var choice: ModelChoice?

  var body: some View {
    let provider = Binding(
      get: { choice?.provider },
      // Another provider has other models.
      set: { next in if next != choice?.provider { choice = next.map { ModelChoice(provider: $0) } } })
    Picker("\(title)の Provider", selection: provider) {
      if let noneLabel { Text(noneLabel).tag(ProviderKind?.none) }
      ForEach(ProviderKind.allCases, id: \.self) { Text($0.label).tag(ProviderKind?.some($0)) }
    }
  }
}

private struct ModelAndEffort: View {
  @Environment(SettingsStore.self) private var store
  let title: String
  let choice: ModelChoice
  let onPick: (ModelChoice) -> Void

  var body: some View {
    Picker("\(title)の Model", selection: Binding(get: { choice.model }, set: { onPick(store.choice(choice, with: $0)) })) {
      Text("デフォルトのモデル").tag(String?.none)
      ForEach(store.models(for: choice)) { Text($0.name).tag(String?.some($0.id)) }
    }
    let efforts = store.efforts(for: choice)
    if !efforts.isEmpty {
      Picker("\(title)の Effort", selection: Binding(get: { choice.effort }, set: pickEffort)) {
        Text("デフォルトの Effort").tag(EffortLevel?.none)
        ForEach(efforts, id: \.self) { Text($0.label).tag(EffortLevel?.some($0)) }
      }
    }
  }

  private func pickEffort(_ effort: EffortLevel?) {
    onPick(ModelChoice(provider: choice.provider, model: choice.model, effort: effort))
  }
}
