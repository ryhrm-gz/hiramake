import AppKit

/// The app's windows that are open. While there is one, the app is in the Dock and the app switcher too.
@MainActor
enum AppWindows {
  private static var open: Set<NSWindow> = []

  /// Brings the window to the front, or only opens it, behind what the user works in.
  static func show(_ window: NSWindow, inFront: Bool = true) {
    open.insert(window)
    // Else a secondary click on the toolbar offers to show its icons with text, which it is not made for.
    window.toolbar?.allowsDisplayModeCustomization = false
    NSApp.setActivationPolicy(.regular)
    guard inFront else { return window.orderFront(nil) }
    if window.isMiniaturized { window.deminiaturize(nil) }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  static func willClose(_ window: NSWindow) {
    open.remove(window)
    if open.isEmpty { NSApp.setActivationPolicy(.accessory) }
  }
}
