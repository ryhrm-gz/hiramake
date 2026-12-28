import AppKit
import HiramakeCore
import SwiftUI

/// The open menu of a model, which stays until something is picked or another place is clicked.
@MainActor
final class ModelPickerPopup {
  let popup = MenuPopup()
  private var picking: ModelPicking?
  private var onPick: (ModelMenu.Choice) -> Void = { _ in }

  func toggle(_ menu: ModelMenu, language: AppLanguage, onPick: @escaping (ModelMenu.Choice) -> Void) {
    guard let place = popup.toggled() else { return }
    self.onPick = onPick
    let picking = ModelPicking(menu, button: place.button, window: place.window, screen: place.screen)
    self.picking = picking
    popup.open(
      ModelPickerMenu(picking: picking, language: language) { [weak self] in self?.pick($0) },
      area: picking.layout.area,
      onKey: { [weak self] in self?.takes($0) ?? false },
      // The rows open and light up by where the pointer is, by the same places that they are drawn at. The keys may have
      // moved the highlight away from a pointer that rests.
      onPointer: { point, hasMoved in
        guard hasMoved || picking.isWaiting else { return }
        picking.pointer(at: point, time: ProcessInfo.processInfo.systemUptime)
      })
  }

  func update(_ menu: ModelMenu, onPick: @escaping (ModelMenu.Choice) -> Void) {
    self.onPick = onPick
    guard popup.isOpen, let picking else { return }
    picking.update(menu)
    if menu.isFixed { popup.close() } else { popup.place(picking.layout.area) }
  }

  /// Another provider leaves its models to pick from. Anything else is the end of it.
  private func pick(_ index: Int) {
    guard popup.isOpen, let picking else { return }
    let isProvider = picking.section == .provider
    let choice = picking.pick(index)
    if let choice { onPick(choice) }
    if !isProvider || choice == ModelMenu.Choice.none { popup.close() }
  }

  private func takes(_ event: NSEvent) -> Bool {
    guard let picking, let key = MenuKey(event) else { return false }
    switch key {
    case .up: picking.move(by: -1)
    case .down: picking.move(by: 1)
    case .left: picking.leave()
    case .right: picking.enter()
    case .pick: if let item = picking.item { pick(item) } else { picking.enter() }
    case .close: popup.close()
    }
    return true
  }
}
