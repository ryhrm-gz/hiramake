import AppKit
import HiramakeCore
import SwiftUI

/// The window with what hiramake and all that runs in it use of the CPU and the memory. It is measured only while the
/// window is open.
@MainActor
final class ResourcesWindow: NSObject, NSWindowDelegate {
  private let store: ResourceStore
  private let window = NSWindow()

  init(store: ResourceStore) {
    self.store = store
    super.init()
    window.contentViewController = NSHostingController(rootView: ResourcesView().environment(store))
    window.styleMask = [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]
    window.title = "リソース"
    window.titlebarAppearsTransparent = true
    window.backgroundColor = NSColor(Flexoki.bg)
    window.collectionBehavior = .fullScreenNone
    window.setContentSize(NSSize(width: 820, height: 680))
    window.contentMinSize = NSSize(width: 560, height: 400)
    window.isReleasedWhenClosed = false
    window.isRestorable = false
    window.tabbingMode = .disallowed
    window.delegate = self
    window.center()
    window.setFrameAutosaveName("resources")
  }

  func show() {
    store.open()
    AppWindows.show(window)
  }

  func windowWillClose(_ notification: Notification) {
    store.close()
    AppWindows.willClose(window)
  }
}
