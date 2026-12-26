import HiramakeCore
import WebKit

/// The page's side of the window's frame. It tells what the frame shows (`lib/windowParts.ts` in `apps/ui`), and is told
/// what the user does there, how much of it the sidebar and the toolbar cover and how high the composer over it is.
@MainActor
final class PageWindow: NSObject, WKScriptMessageHandler {
  private let frame: WindowFrame
  private weak var webView: WKWebView?
  private var sidebarWidth = 0.0
  private var toolbarHeight = 0.0
  private var composerHeight: Double?
  private var usageWidth = 0.0
  private var isInFront = false

  /// Before the web view is made, as `configuration` is copied then.
  init(frame: WindowFrame, configuration: WKWebViewConfiguration) {
    self.frame = frame
    super.init()
    configuration.userContentController.add(self, name: "frame")
    configuration.userContentController.add(self, name: "keyboard")
  }

  func attach(to webView: WKWebView) {
    self.webView = webView
    frame.send = { [weak self] in self?.send($0) }
  }

  /// A page has come in place of the one before, and knows nothing yet.
  func pageChanged() {
    frame.reset()
    sendSidebarWidth(over: 0)
    sendToolbarHeight()
    sendComposerHeight()
    sendUsageWidth()
    sendInFront()
  }

  /// Moves the page's content along with the sidebar, over as many seconds as that takes.
  func setSidebarWidth(_ width: Double, over seconds: Double) {
    guard width != sidebarWidth else { return }
    sidebarWidth = width
    sendSidebarWidth(over: seconds)
  }

  /// Has the page keep what is to be read and pressed below the toolbar.
  func setToolbarHeight(_ height: Double) {
    guard height != toolbarHeight else { return }
    toolbarHeight = height
    sendToolbarHeight()
  }

  /// Has the page keep as much room for the composer.
  func setComposerHeight(_ height: Double) {
    guard height != composerHeight else { return }
    composerHeight = height
    sendComposerHeight()
  }

  /// Has the page keep as much clear at the end of the line below the composer.
  func setUsageWidth(_ width: Double) {
    guard width != usageWidth else { return }
    usageWidth = width
    sendUsageWidth()
  }

  /// Tells the page whether the user has it before them, and so has read the thread it shows.
  func setInFront(_ inFront: Bool) {
    guard inFront != isInFront else { return }
    isInFront = inFront
    sendInFront()
  }

  /// The window has come to the front. The page knows by itself only while it has the keyboard.
  func windowCameToFront() {
    if !hasKeyboard { run("window.dispatchEvent(new Event('focus'))", [:]) }
  }

  /// Gives the page the keyboard and the key that was pressed.
  func press(_ event: NSEvent) {
    takeKeyboard()
    run(
      """
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key, ctrlKey, metaKey, bubbles: true, cancelable: true }));
      """,
      [
        "key": event.charactersIgnoringModifiers ?? "", "ctrlKey": event.modifierFlags.contains(.control),
        "metaKey": event.modifierFlags.contains(.command),
      ])
  }

  private var hasKeyboard: Bool {
    guard let webView, let responder = webView.window?.firstResponder as? NSView else { return false }
    return responder.isDescendant(of: webView)
  }

  private func takeKeyboard() {
    guard let webView, !hasKeyboard else { return }
    webView.window?.makeFirstResponder(webView)
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame else { return }
    if message.name == "keyboard" { return takeKeyboard() }
    guard let json = message.body as? String else { return }
    do {
      try frame.receive(Data(json.utf8))
    } catch {
      assertionFailure("The page told of a part that the window does not know: \(error)")
    }
  }

  private func send(_ action: WindowAction) {
    let id = action.id
    let (part, action) = action.message
    run(
      "window.dispatchEvent(new CustomEvent('hiramake-window-action', { detail: { part, id, action } }))",
      ["part": part.rawValue, "id": id, "action": action])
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

  private func sendToolbarHeight() {
    run("document.documentElement.style.setProperty('--toolbar-height', `${height}px`)", ["height": toolbarHeight])
  }

  private func sendComposerHeight() {
    guard let composerHeight else { return }
    run("document.documentElement.style.setProperty('--composer-height', `${height}px`)", ["height": composerHeight])
  }

  private func sendUsageWidth() {
    run("document.documentElement.style.setProperty('--usage-width', `${width}px`)", ["width": usageWidth])
  }

  private func sendInFront() {
    run("document.documentElement.dataset.inFront = inFront", ["inFront": isInFront])
  }

  private func run(_ script: String, _ arguments: [String: Any]) {
    webView?.callAsyncJavaScript(script, arguments: arguments, in: nil, in: .page)
  }
}
