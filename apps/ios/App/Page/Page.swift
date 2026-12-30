import HiramakeCore
import WebKit

/// The Mac's page, with the chat, the diffs, the files and the terminals, in a web view that stays for as long as the
/// phone is connected. It tells what the app shows around it (`lib/windowParts.ts` in `apps/web`), and is told what the
/// user does there and how high the composer over it is, as in the Mac's app (`PageWindow.swift` in `apps/macos`).
final class Page: NSObject {
  let view: PageWebView
  private let frame: WindowFrame
  /// The page did not load. Not called for one that is already shown.
  var onFailure: () -> Void = {}
  private var url: URL?
  private var client: ServerClient?
  private var isOpening = false
  /// To be opened once there is a page to do it.
  private var subjectToOpen: NoticeSubject?
  /// By the composer's id.
  private var composerHeights: [String: Double] = [:]
  private var usageWidths: [String: Double] = [:]
  private var isInFront = false
  private var language: AppLanguage

  init(frame: WindowFrame, language: AppLanguage) {
    self.frame = frame
    self.language = language
    let configuration = WKWebViewConfiguration()
    configuration.allowsInlineMediaPlayback = true
    view = PageWebView(frame: .zero, configuration: configuration)
    super.init()
    let content = configuration.userContentController
    let receiver = MessageReceiver { [weak self] in self?.receive($0) }
    content.add(receiver, name: "frame")
    content.add(receiver, name: "keyboard")
    addScripts(to: view.configuration.userContentController)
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
    frame.send = { [weak self] in self?.send($0) }
  }

  /// Before the page's own scripts: that it is on a phone (`services/device.ts`), and in which language. Then that it is
  /// not to be zoomed, as it would be for a field with small text.
  private func addScripts(to content: WKUserContentController) {
    content.removeAllUserScripts()
    content.addUserScript(
      WKUserScript(
        source: """
          const { dataset } = document.documentElement;
          dataset.device = "phone";
          dataset.language = document.documentElement.lang = "\(language.rawValue)";
          """,
        injectionTime: .atDocumentStart, forMainFrameOnly: true))
    content.addUserScript(
      WKUserScript(
        source: """
          document.querySelector("meta[name=viewport]")?.setAttribute(
            "content", "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no");
          """,
        injectionTime: .atDocumentEnd, forMainFrameOnly: true))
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
    composerHeights = [:]
    usageWidths = [:]
    frame.reset()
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

  /// Names it on the page's root, where `ThreadsToOpen.ts` and `PullRequestsToOpen.ts` take it from.
  private func passSubject() {
    guard let subject = subjectToOpen else { return }
    subjectToOpen = nil
    let (key, value) =
      switch subject {
      case .thread(let id): ("openThread", id)
      case .pullRequest(let path): ("openPullRequest", path)
      }
    run("document.documentElement.dataset[key] = value", ["key": key, "value": value])
  }

  func setLanguage(_ language: AppLanguage) {
    guard language != self.language else { return }
    self.language = language
    addScripts(to: view.configuration.userContentController)
    run(
      "document.documentElement.dataset.language = document.documentElement.lang = language",
      ["language": language.rawValue])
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

  /// The app has come to the front, so what the page shows may be old.
  func refresh() { run("window.dispatchEvent(new Event('focus'))", [:]) }

  private func pageChanged() {
    frame.reset()
    for (id, height) in composerHeights { sendComposerRoom("composer-height", of: id, height) }
    for (id, width) in usageWidths { sendComposerRoom("usage-width", of: id, width) }
    sendTallestComposer()
    sendInFront()
  }

  private func receive(_ message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame else { return }
    if message.name == "keyboard" {
      view.becomeFirstResponder()
      return
    }
    guard let text = message.body as? String else { return }
    do {
      try frame.receive(Data(text.utf8))
    } catch {
      assertionFailure("The page told of a part that the app does not know: \(error)")
    }
  }

  private func send(_ action: WindowAction) {
    let id = action.id
    let (part, action) = action.message
    run(
      "window.dispatchEvent(new CustomEvent('hiramake-window-action', { detail: { part, id, action } }))",
      ["part": part.rawValue, "id": id, "action": action])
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

  /// What stays clear of every composer, as the toasts, goes by the highest.
  private func sendTallestComposer() {
    let shown = frame.composers.compactMap { composerHeights[$0.id] }
    guard let height = shown.max() ?? composerHeights.values.max() else { return }
    run("document.documentElement.style.setProperty('--composer-height', `${height}px`)", ["height": height])
  }

  private func sendInFront() { run("document.documentElement.dataset.inFront = inFront", ["inFront": isInFront]) }

  private func run(_ script: String, _ arguments: [String: Any]) {
    view.callAsyncJavaScript(script, arguments: arguments, in: nil, in: .page)
  }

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

  @objc private func tapped() { UIApplication.shared.sendAction(#selector(PromptTextView.leave), to: nil, from: self, for: nil) }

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

/// The controller would keep the page itself for good.
private final class MessageReceiver: NSObject, WKScriptMessageHandler {
  private let onMessage: (WKScriptMessage) -> Void

  init(onMessage: @escaping (WKScriptMessage) -> Void) { self.onMessage = onMessage }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    onMessage(message)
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

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { pageChanged() }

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
