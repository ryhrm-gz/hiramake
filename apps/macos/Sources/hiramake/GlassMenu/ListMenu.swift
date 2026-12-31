import AppKit
import HiramakeCore
import SwiftUI

/// An open menu of a single list, which stays until something is picked or another place is clicked, or for longer where
/// several can be picked (`Item.keepsOpen`). It looks as the menu of a model does.
@MainActor
@Observable
final class ListMenu {
  struct Item: Equatable {
    let label: String
    var note: String?
    var icon: PageIcon?
    /// Shown in place of the label, with where it runs and whether it is at work.
    var thread: FoundThread?
    var isEnabled = true
    var isPicked = false
    /// The menu stays for more to be picked, as one of several can be.
    var keepsOpen = false

    fileprivate var height: CGFloat { thread == nil ? ModelMenuLayout.rowHeight : ListMenuLayout.threadRowHeight }
  }

  let popup = MenuPopup()
  /// It was closed without a pick.
  @ObservationIgnored var onDismiss: () -> Void = {}
  /// With a line between them.
  fileprivate private(set) var groups: [[Item]] = []
  fileprivate private(set) var highlighted: Int?
  /// How far the list is scrolled.
  @ObservationIgnored fileprivate var offset = 0.0
  @ObservationIgnored private var place: MenuPopup.Place?
  /// Nil for one as wide as its longest row asks for.
  @ObservationIgnored private let width: CGFloat?
  @ObservationIgnored private let placement: ListMenuLayout.Placement
  /// Gets the item's place among those of all groups.
  @ObservationIgnored private var onPick: (Int) -> Void = { _ in }

  init(width: CGFloat? = nil, placement: ListMenuLayout.Placement = .init()) {
    self.width = width
    self.placement = placement
    popup.onClose = { [weak self] in self?.onDismiss() }
  }

  fileprivate var items: [Item] { groups.flatMap(\.self) }

  func toggle(_ groups: [[Item]], onPick: @escaping (Int) -> Void) {
    if let place = popup.toggled() { open(groups, at: place, onPick: onPick) }
  }

  /// At a secondary click, which was at `point` on the screen.
  func open(_ groups: [[Item]], at point: NSPoint, onPick: @escaping (Int) -> Void) {
    if let place = popup.moved(to: point) { open(groups, at: place, onPick: onPick) }
  }

  private func open(_ groups: [[Item]], at place: MenuPopup.Place, onPick: @escaping (Int) -> Void) {
    let nonEmpty = groups.filter { !$0.isEmpty }
    guard !nonEmpty.isEmpty else { return }
    self.place = place
    self.groups = nonEmpty
    self.onPick = onPick
    highlighted = nil
    offset = 0
    guard let layout else { return }
    popup.open(
      ListMenuCard(menu: self), area: layout.card,
      onKey: { [weak self] in self?.takes($0) ?? false },
      onPointer: { [weak self] in if $1 { self?.pointer(at: $0) } })
  }

  func update(_ groups: [[Item]], onPick: @escaping (Int) -> Void) {
    self.onPick = onPick
    guard popup.isOpen else { return }
    self.groups = groups.filter { !$0.isEmpty }
    if let highlighted, !canPick(highlighted) { self.highlighted = nil }
    if let layout { popup.place(layout.card) }
  }

  private func canPick(_ index: Int) -> Bool { items.indices.contains(index) && items[index].isEnabled }

  fileprivate func pick(_ index: Int) {
    guard popup.isOpen, canPick(index) else { return }
    if items[index].keepsOpen { return onPick(index) }
    let onDismiss = onDismiss
    self.onDismiss = {}
    popup.close()
    self.onDismiss = onDismiss
    onPick(index)
  }

  private var layout: ListMenuLayout? {
    guard let place else { return nil }
    let width = width ?? MenuRowWidth.fitting(items)
    let groups = groups.map { $0.map(\.height) }
    return if let pointer = place.pointer {
      ListMenuLayout(pointer: pointer, screen: place.screen, width: width, groups: groups)
    } else {
      ListMenuLayout(button: place.button, screen: place.screen, width: width, groups: groups, placement: placement)
    }
  }

  private func pointer(at point: CGPoint) {
    let index = layout?.row(at: point, offset: offset).flatMap { canPick($0) ? $0 : nil }
    if index != highlighted { highlighted = index }
  }

  private func takes(_ event: NSEvent) -> Bool {
    guard let key = MenuKey(event) else { return false }
    switch key {
    case .up: move(by: -1)
    case .down: move(by: 1)
    case .left, .right: break
    case .pick: if let highlighted { pick(highlighted) }
    case .close: popup.close()
    }
    return true
  }

  /// To the next one that can be picked, around the ends, and at first to the one that is picked.
  private func move(by step: Int) {
    let items = items
    let rows = items.indices.filter { items[$0].isEnabled }
    guard !rows.isEmpty else { return }
    if let current = highlighted.flatMap(rows.firstIndex) {
      highlighted = rows[(current + step + rows.count) % rows.count]
    } else {
      highlighted = rows.first { items[$0].isPicked } ?? rows[0]
    }
  }
}

/// How wide a card is by the labels and notes of its rows, as the panel has to know that before they are drawn.
@MainActor
private enum MenuRowWidth {
  private static let range = 210.0...400.0
  /// The card's edges, the row's own and what is after the label: the least space and the check mark.
  private static let around = 2 * ModelMenuLayout.padding + 2 * 10 + 6 + 8 + 6 + 14.0

  static func fitting(_ items: [ListMenu.Item]) -> CGFloat {
    let longest = items.map { item in
      width(of: item.label, .systemFont(ofSize: 13, weight: .medium))
        + (item.note.map { width(of: $0, .systemFont(ofSize: 12)) + 6 } ?? 0)
    }.max() ?? 0
    return min(max(longest.rounded(.up) + around, range.lowerBound), range.upperBound)
  }

  private static func width(of text: String, _ font: NSFont) -> CGFloat {
    (text as NSString).size(withAttributes: [.font: font]).width
  }
}

private struct ListMenuCard: View {
  let menu: ListMenu

  var body: some View {
    ScrollViewReader { list in
      ScrollView {
        VStack(spacing: 0) {
          ForEach(Array(menu.groups.enumerated()), id: \.offset) { index, group in
            if index > 0 { MenuDivider() }
            ListMenuGroup(menu: menu, items: group, first: menu.groups[..<index].reduce(0) { $0 + $1.count })
          }
        }
        .padding(.vertical, ModelMenuLayout.padding)
      }
      .scrollBounceBehavior(.basedOnSize)
      .scrollIndicators(.never)
      .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.y } action: { menu.offset = $1 }
      .onAppear { if let picked = menu.items.firstIndex(where: \.isPicked) { list.scrollTo(picked) } }
      .onChange(of: menu.highlighted) { _, index in if let index { list.scrollTo(index) } }
    }
    .glassCard()
    .padding(MenuPopup.margin)
    .menuText()
  }
}

private struct ListMenuGroup: View {
  let menu: ListMenu
  let items: [ListMenu.Item]
  /// The place of its first item among those of all groups.
  let first: Int

  var body: some View {
    ForEach(Array(items.enumerated()), id: \.offset) { offset, item in
      let index = first + offset
      Button {
        menu.pick(index)
      } label: {
        MenuRow(isHighlighted: index == menu.highlighted, height: item.height) {
          if let thread = item.thread {
            ThreadLabel(thread: thread)
          } else {
            if let icon = item.icon { icon.image(size: 16).padding(.trailing, 2) }
            Text(item.label).truncationMode(.middle).layoutPriority(1)
            Spacer(minLength: 8)
          }
          if let note = item.note { Text(note).font(.system(size: 12)).foregroundStyle(Flexoki.tx2).truncationMode(.head) }
          if item.isPicked { PageIcon.check.image(size: 14) }
        }
      }
      // Dims what is disabled.
      .buttonStyle(.plain)
      .disabled(!item.isEnabled)
      .accessibilityAddTraits(item.isPicked ? .isSelected : [])
      .id(index)
    }
  }
}

/// A thread by its title, above where it runs, and at the end whether it is at work or when it last was.
private struct ThreadLabel: View {
  let thread: FoundThread

  var body: some View {
    ProviderLogo(provider: thread.provider, size: 14).padding(.trailing, 2)
    VStack(alignment: .leading, spacing: 2) {
      Text(thread.title)
      Text(thread.place).font(.system(size: 12)).foregroundStyle(Flexoki.tx2)
    }
    .truncationMode(.tail)
    Spacer(minLength: 8)
    ThreadActivity(thread: thread).fixedSize()
  }
}
