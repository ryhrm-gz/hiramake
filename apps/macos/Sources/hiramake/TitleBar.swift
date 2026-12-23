import AppKit
import WebKit

/// The window has no title bar of its own: the page's top row (`titlebar` in `global.css`) is it, and the window's
/// buttons lie over its start. WebKit has no `-webkit-app-region`, so a script tells when that row is pressed.
@MainActor
enum TitleBar {
  /// `--titlebar-height` in `global.css`.
  static let height: CGFloat = 40

  /// Of the first button, from the window's side.
  private static let buttonInset: CGFloat = 14

  private static let handler = "titleBar"
  /// Not among the page's own scripts, which cannot reach the handler.
  private static let world = WKContentWorld.defaultClient
  /// `data-window-buttons` has the page leave room for them (`--titlebar-inset-start`).
  private static let script = """
    document.documentElement.dataset.windowButtons = "";
    const controls = 'button, input, select, a, [role="tab"], [role="menu"], [popover]';
    addEventListener("mousedown", ({ target, button, detail }) => {
      if (button !== 0 || !target.closest(".titlebar") || target.closest(controls)) return;
      webkit.messageHandlers.\(handler).postMessage(detail === 2 ? "doubleClick" : "press");
    });
    """

  static func install(in window: NSWindow, of webView: PageView) {
    window.titlebarAppearsTransparent = true
    window.titleVisibility = .hidden
    let content = webView.configuration.userContentController
    content.addUserScript(
      WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: world))
    content.add(Handler(), contentWorld: world, name: handler)

    // Centers the buttons in the page's title bar. AppKit puts them back into one of its own height when the window's
    // size changes, and now and then besides, for which there is only the update after each event.
    let buttons = [.closeButton, .miniaturizeButton, .zoomButton].compactMap(window.standardWindowButton)
    let shift = buttonInset - (buttons.first?.frame.minX ?? 0)
    let places = buttons.map { (button: $0, x: $0.frame.minX + shift) }
    for name in [NSWindow.didResizeNotification, NSWindow.didUpdateNotification] {
      NotificationCenter.default.addObserver(forName: name, object: window, queue: nil) { [weak window] _ in
        MainActor.assumeIsolated {
          guard let window, !window.styleMask.contains(.fullScreen) else { return }
          for (button, x) in places {
            guard let bar = button.superview else { continue }
            let origin = NSPoint(x: x, y: bar.bounds.height - (height + button.frame.height) / 2)
            if button.frame.origin != origin { button.setFrameOrigin(origin) }
          }
        }
      }
    }
  }

  /// In full screen the buttons are not over the page, which then needs no room for them.
  static func setRoomForButtons(_ hasRoom: Bool, in webView: WKWebView) {
    webView.evaluateJavaScript(
      "document.documentElement.toggleAttribute('data-window-buttons', \(hasRoom)); null", in: nil, in: world)
  }

  private final class Handler: NSObject, WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
      guard let view = message.webView as? PageView, let window = view.window else { return }
      if message.body as? String == "doubleClick" { return doubleClicked(window) }
      // The button may be up again by the time the script has told.
      guard let press = view.lastPress, NSEvent.pressedMouseButtons & 1 == 1 else { return }
      window.performDrag(with: press)
    }

    /// What the user chose for a double click in the system's settings.
    private func doubleClicked(_ window: NSWindow) {
      switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
      case "None": break
      case "Minimize": window.performMiniaturize(nil)
      default: window.performZoom(nil)
      }
    }
  }
}

/// The page in the window. Keeps what `TitleBar` needs of the mouse.
final class PageView: WKWebView {
  private(set) var lastPress: NSEvent?

  override func mouseDown(with event: NSEvent) {
    lastPress = event
    super.mouseDown(with: event)
  }

  /// The title bar also takes the click that brings the window to the front, so that it can be dragged from behind.
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
    if let event, bounds.height - convert(event.locationInWindow, from: nil).y < TitleBar.height { return true }
    return super.acceptsFirstMouse(for: event)
  }
}
