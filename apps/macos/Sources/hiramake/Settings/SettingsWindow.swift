import AppKit
import HiramakeCore
import SwiftUI

/// The window with the app's settings. Those of the server are there while it runs.
@MainActor
final class SettingsWindow: NSObject, NSWindowDelegate {
  private let store: SettingsStore
  private let notifications: UserNotifications
  private let window = NSWindow()

  init(store: SettingsStore, mobile: MobileStore, preferences: Preferences, notifications: UserNotifications) {
    self.store = store
    self.notifications = notifications
    super.init()
    let content = NSHostingController(
      // The title of a split view's column does not become that of a window of AppKit's, as its toolbar does.
      rootView: SettingsView { [window] in window.title = $0 }
        .environment(store).environment(mobile).environment(preferences).environment(notifications)
        .environment(SettingsNavigation()))
    content.sceneBridgingOptions = .toolbars
    window.contentViewController = content
    window.styleMask = [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]
    window.toolbarStyle = .unified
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
    // The user may come back from allowing them in the system's settings.
    Task { await notifications.readPermission() }
  }

  /// The user may go on to create a worktree or start a run command, which needs the commands as they are typed, or a
  /// git action, which needs its prompt. A sheet also takes the key, and saving again under the alert about what was not
  /// saved would only bring up another.
  func windowDidResignKey(_ notification: Notification) {
    if window.attachedSheet == nil { saveTyped() }
  }

  private func saveTyped() {
    Task { await store.saveTyped() }
  }

  func windowWillClose(_ notification: Notification) {
    saveTyped()
    AppWindows.willClose(window)
  }
}
