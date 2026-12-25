import HiramakeCore
import SwiftUI

/// The model for one of the app's own jobs.
struct ModelRow: View {
  @Environment(SettingsStore.self) private var store
  let title: String
  let description: String
  /// What no choice is called.
  let noneLabel: String
  @Binding var choice: ModelChoice?

  var body: some View {
    SettingRow(title, description) {
      ModelPicker(
        label: "\(title)のモデル", menu: store.menu(for: choice, noneLabel: noneLabel)
      ) { choice = store.choice(choice, picking: $0) }
    }
  }
}
