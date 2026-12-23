import AppKit
import HiramakeCore
import SwiftUI

/// The window with the app's settings. Those of the server are there while it runs.
@MainActor
final class SettingsWindow: NSObject, NSWindowDelegate {
  private let store: SettingsStore
  private let window = NSWindow()

  init(store: SettingsStore, preferences: Preferences) {
    self.store = store
    super.init()
    let content = NSHostingController(
      // The title of a split view's column does not become that of a window of AppKit's, as its toolbar does.
      rootView: SettingsView { [window] in window.title = $0 }
        .environment(store).environment(preferences).environment(SettingsNavigation()))
    content.sceneBridgingOptions = .toolbars
    window.contentViewController = content
    window.styleMask = [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]
    window.toolbarStyle = .unified
    window.titlebarSeparatorStyle = .none
    window.titlebarAppearsTransparent = true
    window.backgroundColor = NSColor(Flexoki.bg)
    window.collectionBehavior = .fullScreenNone
    window.setContentSize(NSSize(width: 800, height: 720))
    window.contentMinSize = NSSize(width: 680, height: 420)
    window.isReleasedWhenClosed = false
    window.isRestorable = false
    window.tabbingMode = .disallowed
    window.delegate = self
    window.center()
    window.setFrameAutosaveName("settings")
  }

  func show() {
    AppWindows.show(window)
  }

  /// Has the store read again, if anyone sees it.
  func reload() {
    if window.isVisible { Task { await store.reload() } }
  }

  func windowDidBecomeKey(_ notification: Notification) {
    reload()
  }

  func windowWillClose(_ notification: Notification) {
    AppWindows.willClose(window)
  }
}
