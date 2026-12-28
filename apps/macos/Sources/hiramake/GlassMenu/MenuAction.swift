import SwiftUI

/// Something to do from a menu, in place of a `Button` in one of the system's.
struct MenuAction {
  let label: String
  let note: String?
  let icon: PageIcon?
  let isEnabled: Bool
  let action: () -> Void

  init(
    _ label: String, note: String? = nil, icon: PageIcon? = nil, isEnabled: Bool = true, action: @escaping () -> Void
  ) {
    self.label = label
    self.note = note
    self.icon = icon
    self.isEnabled = isEnabled
    self.action = action
  }

  fileprivate var item: ListMenu.Item { ListMenu.Item(label: label, note: note, icon: icon, isEnabled: isEnabled) }
}

extension ListMenu {
  func toggle(_ actions: [[MenuAction]]) { toggle(Self.items(actions), onPick: Self.pick(actions)) }

  fileprivate func open(_ actions: [[MenuAction]], at point: NSPoint) {
    open(Self.items(actions), at: point, onPick: Self.pick(actions))
  }

  fileprivate func update(_ actions: [[MenuAction]]) { update(Self.items(actions), onPick: Self.pick(actions)) }

  fileprivate static func items(_ actions: [[MenuAction]]) -> [[Item]] { actions.map { $0.map(\.item) } }

  private static func pick(_ actions: [[MenuAction]]) -> (Int) -> Void {
    let actions = actions.flatMap(\.self)
    return { actions[$0].action() }
  }
}

extension View {
  /// For the button that opens `menu`: it does so as it is pressed, and the menu goes along with what can be done.
  func opens(_ menu: ListMenu, _ actions: [[MenuAction]]) -> some View {
    overlay { PopupAnchor(popup: menu.popup) { menu.toggle(actions) }.accessibilityHidden(true) }
      .modifier(FollowsActions(menu: menu, actions: actions))
  }

  /// Opens `menu` at the pointer with a secondary click, in place of the system's `contextMenu`.
  func contextMenu(_ menu: ListMenu, _ actions: [[MenuAction]]) -> some View {
    overlay { ContextAnchor(popup: menu.popup) { menu.open(actions, at: $0) }.accessibilityHidden(true) }
      .accessibilityAction(.showMenu) { menu.toggle(actions) }
      .modifier(FollowsActions(menu: menu, actions: actions))
  }
}

private struct FollowsActions: ViewModifier {
  let menu: ListMenu
  let actions: [[MenuAction]]

  func body(content: Content) -> some View {
    content
      .onChange(of: ListMenu.items(actions)) { menu.update(actions) }
      .onDisappear { menu.popup.close() }
  }
}
