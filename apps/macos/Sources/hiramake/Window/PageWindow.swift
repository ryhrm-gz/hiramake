import HiramakeCore
import WebKit

/// The page's side of the window's frame. It tells what the frame shows (`lib/windowParts.ts` in `apps/ui`), and is told
/// what the user does there and how much of its left the sidebar covers.
@MainActor
final class PageWindow: NSObject, WKScriptMessageHandler {
  private let frame: WindowFrame
  private weak var webView: WKWebView?
  private var sidebarWidth = 0.0

  /// Before the web view is made, as `configuration` is copied then.
  init(frame: WindowFrame, configuration: WKWebViewConfiguration) {
    self.frame = frame
    super.init()
    configuration.userContentController.add(self, name: "frame")
  }

  func attach(to webView: WKWebView) {
    self.webView = webView
    frame.send = { [weak self] in self?.send($0) }
  }

  /// A page has come in place of the one before, and knows nothing yet.
  func pageChanged() {
    frame.reset()
    sendSidebarWidth(over: 0)
  }

  /// Moves the page's content along with the sidebar, over as many seconds as that takes.
  func setSidebarWidth(_ width: Double, over seconds: Double) {
    guard width != sidebarWidth else { return }
    sidebarWidth = width
    sendSidebarWidth(over: seconds)
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame, let json = message.body as? String else { return }
    do {
      try frame.receive(Data(json.utf8))
    } catch {
      assertionFailure("The page told of a part that the window does not know: \(error)")
    }
  }

  private func send(_ action: WindowAction) {
    let (part, action) = action.message
    run(
      "window.dispatchEvent(new CustomEvent('hiramake-window-action', { detail: { part, action } }))",
      ["part": part.rawValue, "action": action])
  }

  private func sendSidebarWidth(over seconds: Double) {
    run(
      """
      const { style } = document.documentElement;
      style.setProperty('--sidebar-duration', `${seconds}s`);
      style.setProperty('--sidebar-width', `${width}px`);
      """,
      ["seconds": seconds, "width": sidebarWidth])
  }

  private func run(_ script: String, _ arguments: [String: Any]) {
    webView?.callAsyncJavaScript(script, arguments: arguments, in: nil, in: .page)
  }
}
