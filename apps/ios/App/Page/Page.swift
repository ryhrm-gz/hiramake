import HiramakeCore
import WebKit

/// The Mac's page, with the chat, the diffs, the files and the terminals, in a web view that stays for as long as the
/// phone is connected. Uses `PageBridge` (`packages/swift`) for the shared WKWebView contract.
final class Page: NSObject {
  let view: PageWebView
  private let bridge: PageBridge
  /// The page did not load. Not called for one that is already shown.
  var onFailure: () -> Void = {}
  private var url: URL?
  private var client: ServerClient?
  private var isOpening = false
  /// To be opened once there is a page to do it.
  private var subjectToOpen: NoticeSubject?
  private var language: AppLanguage

  init(frame: WindowFrame, language: AppLanguage) {
    self.language = language
    let configuration = WKWebViewConfiguration()
    configuration.allowsInlineMediaPlayback = true
    let viewportScript = WKUserScript(
      source: """
        document.querySelector("meta[name=viewport]")?.setAttribute(
          "content", "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no");
        """,
      injectionTime: .atDocumentEnd, forMainFrameOnly: true)
    bridge = PageBridge(
      frame: frame,
      language: language,
      configuration: configuration,
      device: PageBridge.Name.phoneDevice,
      extraScripts: [viewportScript])
    view = PageWebView(frame: .zero, configuration: configuration)
    super.init()
    bridge.onTakeKeyboard = { [weak view] in view?.becomeFirstResponder() }
    bridge.attach(to: view)
    view.navigationDelegate = self
    view.uiDelegate = self
    view.allowsLinkPreview = false
    view.isOpaque = false
    view.backgroundColor = .clear
    // The page scrolls what is in it, and never itself.
    view.scrollView.isScrollEnabled = false
    view.scrollView.contentInsetAdjustmentBehavior = .never
    view.scrollView.delegate = self
    #if DEBUG
      view.isInspectable = true
    #endif
  }

  /// The server whose artifacts the page's frames may show.
  func connect(to client: ServerClient?) { self.client = client }

  func load(_ url: URL) {
    self.url = url
    isOpening = true
    view.load(URLRequest(url: url))
  }

  /// Nothing of the Mac's stays on the phone.
  func clear() async {
    url = nil
    isOpening = false
    subjectToOpen = nil
    bridge.reset()
    view.stopLoading()
    view.load(URLRequest(url: URL(string: "about:blank")!))
    let store = view.configuration.websiteDataStore
    await store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
  }

  /// Has the page show the thread or the pull request, now or as soon as it is loaded.
  func open(_ subject: NoticeSubject) {
    subjectToOpen = subject
    if url != nil, !isOpening, !view.isLoading { passSubject() }
  }

  private func passSubject() {
    guard let subject = subjectToOpen else { return }
    subjectToOpen = nil
    bridge.open(subject)
  }

  func setLanguage(_ language: AppLanguage) {
    self.language = language
    bridge.setLanguage(language)
  }

  func setComposerHeight(_ height: Double?, of id: String) { bridge.setComposerHeight(height, of: id) }

  func setUsageWidth(_ width: Double?, of id: String) { bridge.setUsageWidth(width, of: id) }

  func setInFront(_ inFront: Bool) { bridge.setInFront(inFront) }

  /// The app has come to the front, so what the page shows may be old.
  func refresh() { bridge.notifyFocus() }

  private func openElsewhere(_ target: URL) {
    guard let url, LinkTarget(of: target, page: url) == .otherApp else { return }
    UIApplication.shared.open(target)
  }

  private func failed(_ error: Error) {
    // Loading again, as the page itself does for a new login, ends the load before it.
    guard isOpening, (error as? URLError)?.code != .cancelled else { return }
    isOpening = false
    url = nil
    onFailure()
  }
}

/// The web view, without the bar that the system puts above the keyboard for the fields of a page. A tap on it puts the
/// keyboard away that was there for the composer.
final class PageWebView: WKWebView, UIGestureRecognizerDelegate {
  override var inputAccessoryView: UIView? { nil }

  override init(frame: CGRect, configuration: WKWebViewConfiguration) {
    super.init(frame: frame, configuration: configuration)
    let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
    tap.cancelsTouchesInView = false
    tap.delegate = self
    addGestureRecognizer(tap)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  @objc private func tapped() {
    UIApplication.shared.sendAction(#selector(PromptTextView.leave), to: nil, from: self, for: nil)
  }

  func gestureRecognizer(
    _ recognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
  ) -> Bool { true }
}

extension Page: UIScrollViewDelegate {
  /// The system scrolls it nevertheless to show a field above the keyboard, for which the page has made room already.
  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    if scrollView.contentOffset != .zero { scrollView.contentOffset = .zero }
  }
}

extension Page: WKNavigationDelegate {
  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    guard let target = action.request.url else { return .cancel }
    guard let url else { return target.absoluteString == "about:blank" ? .allow : .cancel }
    if let frame = action.targetFrame, !frame.isMainFrame {
      return client?.canOpenInFrame(target) == true ? .allow : .cancel
    }
    if LinkTarget(of: target, page: url) == .window { return .allow }
    openElsewhere(target)
    return .cancel
  }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { bridge.pageChanged() }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard url != nil else { return }
    isOpening = false
    passSubject()
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    failed(error)
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error) }

  /// The system ended the page's process to get memory, as while the app was in the background.
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    if url != nil { webView.reload() }
  }
}

extension Page: WKUIDelegate {
  /// A link or a script that opens a new window.
  func webView(
    _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let target = action.request.url { openElsewhere(target) }
    return nil
  }

  func webView(
    _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo
  ) async -> Bool {
    await Dialogs.confirm(message, in: language)
  }
}
