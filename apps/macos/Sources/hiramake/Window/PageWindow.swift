import HiramakeCore
import WebKit

/// The page's side of the window's frame. It tells what the frame shows (`lib/windowParts.ts` in `apps/web`), and is told
/// what the user does there, how much of it the sidebar and the toolbar cover and how high each composer over it is.
@MainActor
final class PageWindow: NSObject, WKScriptMessageHandler {
  private let frame: WindowFrame
  private weak var webView: WKWebView?
  private var sidebarWidth = 0.0
  private var toolbarHeight = 0.0
  /// By the composer's id.
  private var composerHeights: [String: Double] = [:]
  private var usageWidths: [String: Double] = [:]
  private var isInFront = false
  private var language: AppLanguage

  /// Before the web view is made, as `configuration` is copied then.
  init(frame: WindowFrame, language: AppLanguage, configuration: WKWebViewConfiguration) {
    self.frame = frame
    self.language = language
    super.init()
    configuration.userContentController.add(self, name: "frame")
    configuration.userContentController.add(self, name: "keyboard")
    // Ensure the very first paint of the page has the active language.
    let initialScript = WKUserScript(
      source: """
        document.documentElement.lang = \(Self.jsString(language.rawValue));
        document.documentElement.dataset.language = \(Self.jsString(language.rawValue));
        """,
      injectionTime: .atDocumentStart,
      forMainFrameOnly: true)
    configuration.userContentController.addUserScript(initialScript)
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
    for (id, height) in composerHeights { sendComposerRoom("composer-height", of: id, height) }
    for (id, width) in usageWidths { sendComposerRoom("usage-width", of: id, width) }
    sendTallestComposer()
    sendInFront()
    sendLanguage()
  }

  /// Tells the page the user's chosen display language.
  func setLanguage(_ language: AppLanguage) {
    guard language != self.language else { return }
    self.language = language
    sendLanguage()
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

  /// Has the page keep as much room for the composer with this id (`composerRoom.ts`). Nil once that one is gone.
  func setComposerHeight(_ height: Double?, of id: String) {
    guard height != composerHeights[id] else { return }
    composerHeights[id] = height
    sendComposerRoom("composer-height", of: id, height)
    sendTallestComposer()
  }

  /// Has the page keep as much clear at the end of the line below that composer.
  func setUsageWidth(_ width: Double?, of id: String) {
    guard width != usageWidths[id] else { return }
    usageWidths[id] = width
    sendComposerRoom("usage-width", of: id, width)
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
    guard let text = message.body as? String else { return }
    do {
      try frame.receive(Data(text.utf8))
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

  /// The variable's name ends with the id's bytes in hex, as an id can have anything in it.
  private func sendComposerRoom(_ name: String, of id: String, _ value: Double?) {
    let suffix = id.utf8.map { String(format: "%02x", $0) }.joined()
    run(
      """
      const { style } = document.documentElement;
      if (value === null) style.removeProperty(name);
      else style.setProperty(name, `${value}px`);
      """,
      ["name": "--\(name)-\(suffix)", "value": value.map { $0 as Any } ?? NSNull()])
  }

  /// What stays clear of every composer, as the toasts, goes by the highest. A composer that the app has not measured
  /// yet is taken to be as high.
  private func sendTallestComposer() {
    let shown = frame.composers.compactMap { composerHeights[$0.id] }
    guard let height = shown.max() ?? composerHeights.values.max() else { return }
    run("document.documentElement.style.setProperty('--composer-height', `${height}px`)", ["height": height])
  }

  private func sendInFront() {
    run("document.documentElement.dataset.inFront = inFront", ["inFront": isInFront])
  }

  private func sendLanguage() {
    run(
      """
      document.documentElement.lang = language;
      document.documentElement.dataset.language = language;
      """,
      ["language": language.rawValue])
  }

  private static func jsString(_ value: String) -> String {
    let escaped = value.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
    return "\"\(escaped)\""
  }

  private func run(_ script: String, _ arguments: [String: Any]) {
    webView?.callAsyncJavaScript(script, arguments: arguments, in: nil, in: .page)
  }
}
