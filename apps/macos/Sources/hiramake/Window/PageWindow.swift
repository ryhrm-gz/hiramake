import HiramakeCore
import WebKit

/// The macOS window's side of the page bridge: wraps `PageBridge` with sidebar/toolbar geometry and keyboard focus.
@MainActor
final class PageWindow {
  private let bridge: PageBridge
  private weak var webView: WKWebView?
  private var sidebarWidth = 0.0
  private var toolbarHeight = 0.0

  /// Before the web view is made, as `configuration` is copied then.
  init(frame: WindowFrame, language: AppLanguage, configuration: WKWebViewConfiguration) {
    bridge = PageBridge(frame: frame, language: language, configuration: configuration)
    bridge.onTakeKeyboard = { [weak self] in self?.takeKeyboard() }
  }

  func attach(to webView: WKWebView) {
    self.webView = webView
    bridge.attach(to: webView)
  }

  /// A page has come in place of the one before, and knows nothing yet.
  func pageChanged() {
    bridge.pageChanged()
    sendSidebarWidth(over: 0)
    sendToolbarHeight()
  }

  func setLanguage(_ language: AppLanguage) { bridge.setLanguage(language) }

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

  func setComposerHeight(_ height: Double?, of id: String) { bridge.setComposerHeight(height, of: id) }

  func setUsageWidth(_ width: Double?, of id: String) { bridge.setUsageWidth(width, of: id) }

  func setInFront(_ inFront: Bool) { bridge.setInFront(inFront) }

  func setWindowVisible(_ visible: Bool) { bridge.setWindowVisible(visible) }

  func open(_ subject: NoticeSubject) { bridge.open(subject) }

  /// The window has come to the front. The page knows by itself only while it has the keyboard.
  func windowCameToFront() {
    if !hasKeyboard { bridge.notifyFocus() }
  }

  private var hasKeyboard: Bool {
    guard let webView, let responder = webView.window?.firstResponder as? NSView else { return false }
    return responder.isDescendant(of: webView)
  }

  private func takeKeyboard() {
    guard let webView, !hasKeyboard else { return }
    webView.window?.makeFirstResponder(webView)
  }

  private func sendSidebarWidth(over seconds: Double) {
    bridge.run(
      """
      const { style } = document.documentElement;
      style.setProperty(durationVar, `${seconds}s`);
      style.setProperty(widthVar, `${width}px`);
      """,
      [
        "durationVar": PageBridge.Name.sidebarDurationVar,
        "widthVar": PageBridge.Name.sidebarWidthVar,
        "seconds": seconds,
        "width": sidebarWidth,
      ])
  }

  private func sendToolbarHeight() {
    bridge.run(
      "document.documentElement.style.setProperty(name, `${height}px`)",
      ["name": PageBridge.Name.toolbarHeightVar, "height": toolbarHeight])
  }
}
