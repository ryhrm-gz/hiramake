import Foundation
import WebKit

/// The shared WKWebView bridge between the page (`apps/web`) and the native apps (`apps/macos`, `apps/ios`).
///
/// The page posts each part of the frame as JSON to `Name.frameHandler` and asks for keyboard focus on
/// `Name.keyboardHandler`. Native actions go back as `CustomEvent(Name.actionEvent)`, and layout/state hints go onto
/// `document.documentElement` via `dataset` and CSS custom properties.
///
/// `packages/swift/test/window.test.ts` checks that `Name` stays in sync with `WindowBridge` in
/// `packages/protocol/src/window.ts`.
@MainActor
public final class PageBridge {
  public enum Name {
    public static let actionEvent = "hiramake-window-action"
    public static let frameHandler = "frame"
    public static let keyboardHandler = "keyboard"
    public static let deviceKey = "device"
    public static let phoneDevice = "phone"
    public static let languageKey = "language"
    public static let inFrontKey = "inFront"
    public static let windowVisibleKey = "windowVisible"
    public static let openThreadKey = "openThread"
    public static let openPullRequestKey = "openPullRequest"
    public static let composerHeightVar = "--composer-height"
    public static let usageWidthVar = "--usage-width"
    public static let sidebarWidthVar = "--sidebar-width"
    public static let sidebarDurationVar = "--sidebar-duration"
    public static let toolbarHeightVar = "--toolbar-height"
  }

  private let frame: WindowFrame
  private let device: String?
  private let extraScripts: [WKUserScript]
  public var onTakeKeyboard: (@MainActor () -> Void)?
  private weak var webView: WKWebView?
  private var contentController: WKUserContentController
  /// By the composer's id.
  private var composerHeights: [String: Double] = [:]
  private var usageWidths: [String: Double] = [:]
  private var isInFront = false
  private var isWindowVisible = true
  private var language: AppLanguage

  /// Installs the message handlers and initial user scripts on `configuration` before the `WKWebView` is created,
  /// since `WKWebView` copies `configuration`.
  public init(
    frame: WindowFrame,
    language: AppLanguage,
    configuration: WKWebViewConfiguration,
    device: String? = nil,
    extraScripts: [WKUserScript] = [],
    onTakeKeyboard: (@MainActor () -> Void)? = nil
  ) {
    self.frame = frame
    self.language = language
    self.device = device
    self.extraScripts = extraScripts
    self.onTakeKeyboard = onTakeKeyboard
    self.contentController = configuration.userContentController
    let receiver = MessageReceiver { [weak self] in self?.receive($0) }
    contentController.add(receiver, name: Name.frameHandler)
    contentController.add(receiver, name: Name.keyboardHandler)
    installUserScripts(on: contentController)
  }

  public func attach(to webView: WKWebView) {
    self.webView = webView
    self.contentController = webView.configuration.userContentController
    frame.send = { [weak self] in self?.send($0) }
  }

  /// A page has come in place of the one before, and knows nothing yet.
  public func pageChanged() {
    frame.reset()
    for (id, height) in composerHeights { sendComposerRoom(Name.composerHeightVar, of: id, height) }
    for (id, width) in usageWidths { sendComposerRoom(Name.usageWidthVar, of: id, width) }
    sendTallestComposer()
    sendInFront()
    sendWindowVisible()
    sendLanguage()
  }

  /// Drops all cached overlay measurements and resets the frame (e.g. when disconnecting from a Mac on iOS).
  public func reset() {
    composerHeights = [:]
    usageWidths = [:]
    frame.reset()
  }

  /// Tells the page the user's chosen display language, and updates the user script for future loads.
  public func setLanguage(_ language: AppLanguage) {
    guard language != self.language else { return }
    self.language = language
    installUserScripts(on: contentController)
    sendLanguage()
  }

  /// Has the page keep as much room for the composer with this id (`composerRoom.ts`). Nil once that one is gone.
  public func setComposerHeight(_ height: Double?, of id: String) {
    guard height != composerHeights[id] else { return }
    composerHeights[id] = height
    sendComposerRoom(Name.composerHeightVar, of: id, height)
    sendTallestComposer()
  }

  /// Has the page keep as much clear at the end of the line below that composer.
  public func setUsageWidth(_ width: Double?, of id: String) {
    guard width != usageWidths[id] else { return }
    usageWidths[id] = width
    sendComposerRoom(Name.usageWidthVar, of: id, width)
  }

  /// Tells the page whether the user has it before them, and so has read the thread it shows.
  public func setInFront(_ inFront: Bool) {
    guard inFront != isInFront else { return }
    isInFront = inFront
    sendInFront()
  }

  /// Tells the page whether its window is visible on screen (false only when closed or miniaturized, not merely behind another app).
  public func setWindowVisible(_ visible: Bool) {
    guard visible != isWindowVisible else { return }
    isWindowVisible = visible
    sendWindowVisible()
  }

  /// Names a thread or pull request on the page's root, where `ThreadsToOpen.ts` and `PullRequestsToOpen.ts` take it from.
  public func open(_ subject: NoticeSubject) {
    let (key, value) =
      switch subject {
      case .thread(let id): (Name.openThreadKey, id)
      case .pullRequest(let path): (Name.openPullRequestKey, path)
      }
    run("document.documentElement.dataset[key] = value", ["key": key, "value": value])
  }

  /// Tells the page the app/window came to the front, so what it shows may be stale.
  public func notifyFocus() {
    run("window.dispatchEvent(new Event('focus'))", [:])
  }

  public func run(_ script: String, _ arguments: [String: Any]) {
    webView?.callAsyncJavaScript(script, arguments: arguments, in: nil, in: .page)
  }

  /// The variable's name ends with the id's bytes in hex, as an id can have anything in it.
  public static func composerVariable(_ base: String, of id: String) -> String {
    let suffix = id.utf8.map { String(format: "%02x", $0) }.joined()
    return "\(base)-\(suffix)"
  }

  private func installUserScripts(on content: WKUserContentController) {
    content.removeAllUserScripts()
    var lines = ["const { dataset } = document.documentElement;"]
    if let device {
      lines.append("dataset[\(Self.jsString(Name.deviceKey))] = \(Self.jsString(device));")
    }
    let lang = Self.jsString(language.rawValue)
    lines.append("dataset[\(Self.jsString(Name.languageKey))] = document.documentElement.lang = \(lang);")
    content.addUserScript(
      WKUserScript(
        source: lines.joined(separator: "\n"),
        injectionTime: .atDocumentStart,
        forMainFrameOnly: true))
    for script in extraScripts { content.addUserScript(script) }
  }

  private func receive(_ message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame else { return }
    if message.name == Name.keyboardHandler {
      onTakeKeyboard?()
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
      "window.dispatchEvent(new CustomEvent(eventName, { detail: { part, id, action } }))",
      ["eventName": Name.actionEvent, "part": part.rawValue, "id": id, "action": action])
  }

  private func sendComposerRoom(_ base: String, of id: String, _ value: Double?) {
    run(
      """
      const { style } = document.documentElement;
      if (value === null) style.removeProperty(name);
      else style.setProperty(name, `${value}px`);
      """,
      ["name": Self.composerVariable(base, of: id), "value": value.map { $0 as Any } ?? NSNull()])
  }

  /// What stays clear of every composer, as the toasts, goes by the highest.
  private func sendTallestComposer() {
    let shown = frame.composers.compactMap { composerHeights[$0.id] }
    guard let height = shown.max() ?? composerHeights.values.max() else { return }
    run(
      "document.documentElement.style.setProperty(name, `${height}px`)",
      ["name": Name.composerHeightVar, "height": height])
  }

  private func sendInFront() {
    run("document.documentElement.dataset[key] = inFront", ["key": Name.inFrontKey, "inFront": isInFront])
  }

  private func sendWindowVisible() {
    run(
      "document.documentElement.dataset[key] = visible",
      ["key": Name.windowVisibleKey, "visible": isWindowVisible])
  }

  private func sendLanguage() {
    run(
      "document.documentElement.dataset[key] = document.documentElement.lang = language",
      ["key": Name.languageKey, "language": language.rawValue])
  }

  private static func jsString(_ value: String) -> String {
    let escaped = value.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
    return "\"\(escaped)\""
  }
}

/// The controller would keep the bridge itself for good.
private final class MessageReceiver: NSObject, WKScriptMessageHandler {
  private let onMessage: @MainActor (WKScriptMessage) -> Void

  init(onMessage: @escaping @MainActor (WKScriptMessage) -> Void) { self.onMessage = onMessage }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    onMessage(message)
  }
}
