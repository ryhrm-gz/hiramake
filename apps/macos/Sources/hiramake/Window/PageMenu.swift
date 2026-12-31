import AppKit
import HiramakeCore

/// Shows the menu of a button in the page, at that button. What is in it, and for how long it is there, is up to the page.
@MainActor
final class PageMenu {
  private let frame: WindowFrame
  private let page: NSView
  /// Where the button is. The page draws the button itself, and gets the clicks on it.
  private let button = ButtonPlace()
  private var menu: ListMenu?
  private var shown: String?
  private var presses: Any?

  /// Longer lists are scrolled, to leave some of the page in sight.
  private static let maxHeight = 360.0

  /// `page` is as large as the page, whose places it goes by.
  init(frame: WindowFrame, page: NSView) {
    self.frame = frame
    self.page = page
    Task { [weak self, frame] in
      for await menu in Observations({ frame.menu }) { self?.show(menu) }
    }
  }

  private func show(_ open: WindowFrame.Open<MenuState>?) {
    if open?.id != shown || menu?.popup.isOpen != true { close() }
    guard let open else { return }
    let items = open.state.groups.map { $0.map(ListMenu.Item.init) }
    let values = open.state.groups.joined().map(\.value)
    let onPick = { [frame] index in frame.perform(.pickMenuItem(id: open.id, values[index])) }
    if let menu { return menu.update(items, onPick: onPick) }

    // The page goes down from its top, as the view does.
    button.frame = open.state.button.frame
    page.addSubview(button)
    let menu = ListMenu(
      width: open.state.width.map { CGFloat($0) },
      placement: .init(startsWithButton: true, prefersAbove: open.state.side == .top, maxHeight: Self.maxHeight))
    menu.popup.anchor = button
    menu.onDismiss = { [frame] in frame.perform(.closeMenu(id: open.id)) }
    self.menu = menu
    shown = open.id
    // A press on the button closes the menu by itself. The page would open it again with the click.
    presses = NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] event in
      guard let self, event.window === page.window, menu.popup.isOpen,
        button.bounds.contains(button.convert(event.locationInWindow, from: nil))
      else { return event }
      menu.popup.close()
      return nil
    }
    menu.toggle(items, onPick: onPick)
  }

  private func close() {
    if let presses { NSEvent.removeMonitor(presses) }
    presses = nil
    shown = nil
    let closing = menu
    menu = nil
    closing?.onDismiss = {}
    closing?.popup.close()
    button.removeFromSuperview()
  }
}

/// Lets everything through to the page.
private final class ButtonPlace: NSView {
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

extension ListMenu.Item {
  fileprivate init(_ item: MenuState.Item) {
    let icon: PageIcon? = item.icon.map {
      switch $0 {
      case .plus: .plus
      case .folder: .folder
      case .folderPlus: .folderPlus
      case .gitBranch: .gitBranch
      case .home: .home
      }
    }
    self.init(label: item.label, icon: icon, thread: item.thread, isEnabled: item.enabled, isPicked: item.picked)
  }
}
