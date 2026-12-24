import AppKit
import HiramakeCore
import SwiftUI

/// The open menu of the git button: all that can be done now, first what the button itself does, which is marked. It
/// looks as the menu of a model does.
@MainActor
@Observable
final class GitMenu {
  let popup = MenuPopup()
  fileprivate private(set) var items: [GitButtonState.Item] = []
  fileprivate private(set) var highlighted: Int?
  @ObservationIgnored private var place: MenuPopup.Place?
  @ObservationIgnored private var onPick: (String) -> Void = { _ in }

  func toggle(_ items: [GitButtonState.Item], onPick: @escaping (String) -> Void) {
    guard let place = popup.toggled() else { return }
    self.place = place
    self.items = items
    self.onPick = onPick
    highlighted = nil
    popup.open(
      GitMenuCard(menu: self), area: card,
      onKey: { [weak self] in self?.takes($0) ?? false },
      onPointer: { [weak self] in if $1 { self?.pointer(at: $0) } })
  }

  func update(_ items: [GitButtonState.Item], onPick: @escaping (String) -> Void) {
    self.onPick = onPick
    guard popup.isOpen else { return }
    self.items = items
    if let highlighted, highlighted >= items.count { self.highlighted = nil }
    popup.place(card)
  }

  fileprivate func pick(_ index: Int) {
    guard popup.isOpen, items.indices.contains(index) else { return }
    let value = items[index].value
    popup.close()
    onPick(value)
  }

  /// Below the button, up to its end.
  private var card: CGRect {
    guard let place else { return .zero }
    let width = ModelMenuLayout.menuWidth
    let height = 2 * ModelMenuLayout.padding + CGFloat(items.count) * ModelMenuLayout.rowHeight
    return CGRect(
      x: max(place.button.maxX - width, place.screen.minX + 8),
      y: min(place.button.maxY + 6, place.screen.maxY - 8 - height), width: width, height: height)
  }

  private func pointer(at point: CGPoint) {
    let row = Int(((point.y - card.minY - ModelMenuLayout.padding) / ModelMenuLayout.rowHeight).rounded(.down))
    let index = card.contains(point) && items.indices.contains(row) ? row : nil
    if index != highlighted { highlighted = index }
  }

  private func takes(_ event: NSEvent) -> Bool {
    guard let key = MenuKey(event) else { return false }
    switch key {
    case .up: highlighted = ((highlighted ?? items.count) + items.count - 1) % items.count
    case .down: highlighted = ((highlighted ?? -1) + 1) % items.count
    case .left, .right: break
    case .pick: if let highlighted { pick(highlighted) }
    case .close: popup.close()
    }
    return true
  }
}

private struct GitMenuCard: View {
  let menu: GitMenu

  var body: some View {
    VStack(spacing: 0) {
      ForEach(Array(menu.items.enumerated()), id: \.element.id) { index, item in
        Button {
          menu.pick(index)
        } label: {
          MenuRow(isHighlighted: index == menu.highlighted) {
            gitIcon(item.value).image(size: 16)
            Text(item.label).truncationMode(.middle).padding(.leading, 2)
            Spacer(minLength: 8)
            if let note = item.note { Text(note).font(.system(size: 12)).foregroundStyle(Flexoki.tx2).fixedSize() }
            if index == 0 { TablerIcon.check.image(size: 14) }
          }
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(index == 0 ? .isSelected : [])
      }
    }
    .padding(.vertical, ModelMenuLayout.padding)
    .glassCard()
    .padding(MenuPopup.margin)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .menuText()
  }
}

/// The icon of an operation, by the value that the page has for it (`gitOperations.ts`).
func gitIcon(_ value: String) -> TablerIcon {
  switch value {
  case "commit": .gitCommit
  case "commitAndPush": .cloudUpload
  case "push": .arrowUp
  case "createPullRequest": .gitPullRequest
  case "mergeFromBase": .arrowDown
  case "mergeIntoBase": .gitMerge
  case "resolveConflicts": .wand
  case "removeWorktree": .trash
  default: .gitCommit
  }
}
