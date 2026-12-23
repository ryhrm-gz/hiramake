import AppKit
import HiramakeCore
import WebKit

/// The window with the UI, a page of the server. Closing it only hides it: the page goes on, with its drafts, until the
/// app quits.
@MainActor
final class MainWindow: NSObject {
  /// The page did not load. Not called for one that is already shown.
  private let onFailure: (Error) -> Void
  private let onOpenSettings: () -> Void
  private let webView: PageView
  private let window: NSWindow
  private var background: NSKeyValueObservation?
  private var page: URL?
  /// To be shown once the page is there, so that the window never opens empty.
  private var showsWhenLoaded = false
  /// To be opened once there is a page to do it.
  private var threadToOpen: String?

  init(onFailure: @escaping (Error) -> Void, onOpenSettings: @escaping () -> Void) {
    self.onFailure = onFailure
    self.onOpenSettings = onOpenSettings
    // A prompt is often code, which these would change. The names are WebKit's own.
    UserDefaults.standard.register(defaults: [
      "WebAutomaticQuoteSubstitutionEnabled": false,
      "WebAutomaticDashSubstitutionEnabled": false,
      "WebAutomaticTextReplacementEnabled": false,
      "WebAutomaticSpellingCorrectionEnabled": false,
    ])

    let configuration = WKWebViewConfiguration()
    webView = PageView(frame: .zero, configuration: configuration)
    webView.allowsLinkPreview = false
    #if DEBUG
      webView.isInspectable = true
    #endif

    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1200, height: 800),
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    super.init()

    TitleBar.install(in: window, of: webView)
    webView.navigationDelegate = self
    webView.uiDelegate = self
    window.contentView = webView
    window.title = "hiramake"
    window.contentMinSize = NSSize(width: 480, height: 320)
    window.isReleasedWhenClosed = false
    window.isRestorable = false
    window.tabbingMode = .disallowed
    window.delegate = self
    window.center()
    window.setFrameAutosaveName("main")
    // What shows where the page is not drawn yet, as while the window grows: the page's own background.
    background = webView.observe(\.underPageBackgroundColor, options: .initial) { [weak self] webView, _ in
      MainActor.assumeIsolated { self?.window.backgroundColor = webView.underPageBackgroundColor }
    }
  }

  /// Loads the UI from `url` and then shows the window.
  func open(_ url: URL) {
    page = url
    showsWhenLoaded = true
    webView.load(URLRequest(url: url))
  }

  func show() {
    // It comes to the front by itself when it is loaded.
    if showsWhenLoaded { return }
    AppWindows.show(window)
  }

  /// Whether the user can see it, if they look at the screen at all.
  var isInFront: Bool { NSApp.isActive && window.isVisible }

  /// Has the page show the thread, now or as soon as it is loaded.
  func openThread(_ threadId: String) {
    threadToOpen = threadId
    if webView.url != nil && !webView.isLoading { passThread() }
  }

  /// Names it on the page's root, where `ThreadsToOpen.ts` takes it from.
  private func passThread() {
    guard let threadId = threadToOpen else { return }
    threadToOpen = nil
    webView.callAsyncJavaScript(
      "document.documentElement.dataset.openThread = threadId", arguments: ["threadId": threadId], in: nil, in: .page)
  }

  /// The key that sends a message in the page, now and after it is loaded again.
  func setSendKey(_ sendKey: SendKey) {
    PageSendKey.set(sendKey, in: webView)
  }

  @objc func reload(_ sender: Any?) {
    webView.reload()
  }

  private func openElsewhere(_ url: URL) {
    guard let page, LinkTarget(of: url, page: page) != .nowhere else { return }
    NSWorkspace.shared.open(url)
  }

  private func failed(_ error: Error) {
    // Loading again, as the page itself does for a new login, ends the load before it.
    guard showsWhenLoaded, (error as? URLError)?.code != .cancelled else { return }
    showsWhenLoaded = false
    onFailure(error)
  }
}

extension MainWindow: NSWindowDelegate {
  func windowWillClose(_ notification: Notification) {
    AppWindows.willClose(window)
  }

  func windowWillEnterFullScreen(_ notification: Notification) {
    TitleBar.setRoomForButtons(false, in: webView)
  }

  func windowWillExitFullScreen(_ notification: Notification) {
    TitleBar.setRoomForButtons(true, in: webView)
  }
}

extension MainWindow: WKNavigationDelegate {
  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    guard let url = action.request.url, let page else { return .cancel }
    if LinkTarget(of: url, page: page) == .window { return .allow }
    openElsewhere(url)
    return .cancel
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    if window.styleMask.contains(.fullScreen) { TitleBar.setRoomForButtons(false, in: webView) }
    passThread()
    guard showsWhenLoaded else { return }
    showsWhenLoaded = false
    show()
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    failed(error)
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    failed(error)
  }

  /// The page's process crashed, or the system ended it to get memory; the window would stay empty.
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    webView.reload()
  }
}

/// What a browser does for a page by itself, a web view leaves to its app.
extension MainWindow: WKUIDelegate {
  /// A link or a script that opens a new window.
  func webView(
    _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = action.request.url, let page {
      if LinkTarget(of: url, page: page) == .settings { onOpenSettings() } else { openElsewhere(url) }
    }
    return nil
  }

  func webView(
    _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo
  ) async -> Bool {
    await Alerts.confirm(message, in: window)
  }

  func webView(
    _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo
  ) async -> [URL]? {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = parameters.allowsDirectories
    return await panel.beginSheetModal(for: window) == .OK ? panel.urls : nil
  }
}
