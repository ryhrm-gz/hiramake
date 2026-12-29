import HiramakeCore
import SwiftUI

/// Picks one of a few options, in place of the system's `Picker`: the picked one, with a menu that looks as that of
/// a model.
struct OptionPicker<Value: Hashable>: View {
  /// What the option is for.
  let label: String
  @Binding var selection: Value
  /// With a line between them in the menu.
  let groups: [[Value]]
  let name: (Value) -> String
  @State private var menu: ListMenu

  init(
    _ label: String, selection: Binding<Value>, groups: [[Value]], placement: ListMenuLayout.Placement = .init(),
    name: @escaping (Value) -> String
  ) {
    self.label = label
    self._selection = selection
    self.groups = groups
    self.name = name
    self._menu = State(initialValue: ListMenu(placement: placement))
  }

  init(
    _ label: String, selection: Binding<Value>, options: [Value], placement: ListMenuLayout.Placement = .init(),
    name: @escaping (Value) -> String
  ) {
    self.init(label, selection: selection, groups: [options], placement: placement, name: name)
  }

  var body: some View {
    let items = groups.map { $0.map { ListMenu.Item(label: name($0), isPicked: $0 == selection) } }
    GhostPopupButton(popup: menu.popup) {
      menu.toggle(items, onPick: pick)
    } label: {
      Text(name(selection)).truncationMode(.middle)
    }
    .onChange(of: items) { menu.update(items, onPick: pick) }
    .accessibilityLabel(label)
    .accessibilityValue(name(selection))
  }

  private func pick(_ index: Int) {
    let value = groups.flatMap(\.self)[index]
    if value != selection { selection = value }
  }
}
