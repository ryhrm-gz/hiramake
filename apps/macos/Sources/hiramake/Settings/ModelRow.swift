import HiramakeCore
import SwiftUI

/// The model for one of the app's own jobs.
struct ModelRow: View {
  @Environment(SettingsStore.self) private var store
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
    SettingRow(title, description) {
      ModelPicker(
        label: "\(title)のモデル", menu: store.menu(for: choice, noneLabel: noneLabel)
      ) { choice = store.choice(choice, picking: $0) }
    }
  }
}
