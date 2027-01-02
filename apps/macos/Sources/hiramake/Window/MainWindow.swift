import AppKit
import HiramakeCore
import HiramakeMac
import WebKit

/// The window with the UI, a page of the server in a native frame: a sidebar and a toolbar with the tabs. Closing it only hides it: the page goes on, with its drafts, until the
/// app quits.
@MainActor
final class MainWindow: NSObject {
  /// The page did not load. Not called for one that is already shown.
  private let onFailure: (Error) -> Void
  private let webView: WKWebView
  private let window: NSWindow
  /// What is around the page, as the page tells it.
  private let frame = WindowFrame()
  private let pageWindow: PageWindow
  private let toolbar: WindowToolbar
  private let composers: Composers
  private let gitPrompt: GitPromptPopover
  private let comments: CommentPopovers
  private let projectDialog: ProjectDialog
  private let menu: PageMenu
  private let usage = UsageStore()
  private let settings: SettingsStore
  private let preferences: Preferences
  private let updates: AppUpdateModel
  private var background: NSKeyValueObservation?
  private var page: URL?
  private var server: ServerClient?
  /// Whether `page` is of the server that runs now. That of one before stays in the window until the next is loaded.
  private var isPageCurrent = false
  /// Whether the page is on its way for the first time.
  private var isOpening = false
  /// To be shown once the page is there, so that the window never opens empty.
  private var showsWhenLoaded = false
  private var comesToFront = true
  /// To be opened once there is a page to do it.
  private var subjectToOpen: NoticeSubject?

  init(
    settings: SettingsStore, preferences: Preferences, updates: AppUpdateModel, onFailure: @escaping (Error) -> Void,
    onOpenSettings: @escaping () -> Void, onOpenResources: @escaping () -> Void
  ) {
    self.settings = settings
    self.updates = updates
    self.onFailure = onFailure
    // An answer to an agent is often code, which these would change. The names are WebKit's own.
    UserDefaults.standard.register(defaults: [
      "WebAutomaticQuoteSubstitutionEnabled": false,
      "WebAutomaticDashSubstitutionEnabled": false,
      "WebAutomaticTextReplacementEnabled": false,
      "WebAutomaticSpellingCorrectionEnabled": false,
    ])

    let configuration = WKWebViewConfiguration()
    configuration.nameProcess()
    let pageWindow = PageWindow(frame: frame, language: preferences.language, configuration: configuration)
    self.pageWindow = pageWindow
    webView = WKWebView(frame: .zero, configuration: configuration)
    pageWindow.attach(to: webView)
    self.preferences = preferences
    let drag = TabDrag(frame: frame)
    toolbar = WindowToolbar(frame: frame, settings: settings, updates: updates, preferences: preferences, drag: drag)
    composers = Composers(frame: frame, usage: usage, preferences: preferences)
    gitPrompt = GitPromptPopover(frame: frame, page: webView, preferences: preferences)
    comments = CommentPopovers(frame: frame, page: webView, preferences: preferences)
    menu = PageMenu(frame: frame, page: webView)
    composers.onHeight = { pageWindow.setComposerHeight($1, of: $0) }
    composers.onUsageWidth = { pageWindow.setUsageWidth($1, of: $0) }
    webView.allowsLinkPreview = false
    #if DEBUG
      webView.isInspectable = true
    #endif

    window = NSWindow()
    projectDialog = ProjectDialog(frame: frame, window: window, preferences: preferences)
    window.styleMask = [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]
    super.init()

    webView.navigationDelegate = self
    webView.uiDelegate = self
    window.contentViewController = WindowSplit(
      sidebar: SidebarView(
        frame: frame, usage: usage, settings: settings, onOpenSettings: onOpenSettings, onOpenResources: onOpenResources
      )
      .environment(preferences),
      page: webView,
      over: [
        PaneBarsHost(frame: frame, preferences: preferences, drag: drag), ComposerHost(composers: composers),
        TabDragMarksHost(drag: drag),
      ],
      onSidebarWidth: { pageWindow.setSidebarWidth($0, over: $1) },
      onToolbarHeight: {
        pageWindow.setToolbarHeight($0)
        drag.toolbarHeight = $0
      })
    // The page's view is flipped, so this is where the page itself has the point.
    drag.pagePoint = { [weak webView] screen in
      guard let webView, let window = webView.window else { return nil }
      return webView.convert(window.convertPoint(fromScreen: screen), from: nil)
    }
    toolbar.install(in: window)
    window.setContentSize(NSSize(width: 1200, height: 800))
    window.title = "hiramake"
    // Room for the sidebar and two panes side by side.
    window.contentMinSize = NSSize(width: 900, height: 400)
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
    for name in [NSApplication.didBecomeActiveNotification, NSApplication.didResignActiveNotification] {
      NotificationCenter.default.addObserver(self, selector: #selector(frontChanged), name: name, object: nil)
    }
    // Before the page and the composer, so that a terminal or a text box doesn't take them for its own.
    NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
      self?.takesShortcut(event) == true ? nil : event
    }
    Task { [weak self, frame] in
      for await error in Observations({ frame.sidebar?.error }) {
        guard let error, let self else { continue }
        await Alerts.failed(error, in: front)
        frame.perform(.dismissError)
      }
    }
    // Only the shown agents are asked, so an unused one never starts a process.
    Task { [weak self, usage, frame] in
      for await providers in Observations({ Set(frame.composerStates.values.map(\.provider)) }) {
        guard let self else { return }
        usage.show(providers, refresh: isInFront)
      }
    }
    // A turn that ends has used some of the plan.
    Task { [weak self, usage, frame] in
      var before = frame.sidebar?.runningCounts
      for await running in Observations({ frame.sidebar?.runningCounts }) {
        guard let self else { return }
        defer { before = running }
        if running != before, isInFront { usage.refresh() }
      }
    }
    // So does a long one, and what the user does elsewhere.
    Task { [weak self] in
      while true {
        try? await Task.sleep(for: .seconds(60))
        guard let self else { return }
        if isInFront { usage.refresh() }
      }
    }
    // Check periodically for CLI updates while the app stays open; the server caches the release lookup.
    Task { [weak self] in
      while true {
        try? await Task.sleep(for: .seconds(30 * 60))
        guard let self else { return }
        if server != nil { await settings.loadAgentClis() }
      }
    }
  }

  /// Loads the UI from `url`, and leaves the window as it is.
  func load(_ url: URL) {
    page = url
    isPageCurrent = true
    isOpening = true
    webView.load(URLRequest(url: url))
  }

  /// Updates the page and native chrome when the user changes the display language.
  func setLanguage(_ language: AppLanguage) {
    pageWindow.setLanguage(language)
    composers.setLanguage(language)
    toolbar.setLanguage(language)
  }

  /// Opens the window as soon as it has the page, and brings it to the front.
  func show(inFront: Bool = true) {
    showsWhenLoaded = isOpening
    comesToFront = inFront
    if !isOpening {
      pageWindow.setWindowVisible(true)
      AppWindows.show(window, inFront: inFront)
    }
  }

  /// Opens what tells of updates, in the toolbar.
  func showUpdates() { toolbar.showUpdates() }

  /// Whether the user has something half written in it, which is gone once the app quits.
  var hasDrafts: Bool { frame.hasDrafts }

  /// For the app to open it again as it is now.
  var opening: Opening { !window.isVisible ? .closed : NSApp.isActive ? .front : .behind }

  enum Opening: String { case front, behind, closed }

  /// What a dialog of the window goes over: the one for a new project, while that is open.
  private var front: NSWindow { projectDialog.sheet ?? window }

  /// Whether the user can see it, if they look at the screen at all.
  var isInFront: Bool { NSApp.isActive && window.isVisible }

  @objc private func frontChanged() {
    pageWindow.setInFront(isInFront)
    if isInFront {
      usage.refresh()
      updates.windowCameToFront()
      Task { await settings.loadAgentClis() }
    }
  }

  /// Has the page show the thread or the pull request, now or as soon as it is loaded.
  func open(_ subject: NoticeSubject) {
    subjectToOpen = subject
    if !webView.isLoading { passSubject() }
  }

  /// Names it on the page's root, where `ThreadsToOpen.ts` and `PullRequestsToOpen.ts` take it from.
  private func passSubject() {
    guard isPageCurrent, let subject = subjectToOpen else { return }
    subjectToOpen = nil
    pageWindow.open(subject)
  }

  /// The server that the composer reads files and skills from, and leaves attachments at, and that knows what is used of
  /// the user's plans. Nil while none runs.
  func connect(to client: ServerClient?) {
    if client == nil { isPageCurrent = false }
    server = client
    composers.connect(to: client)
    usage.connect(to: client, refresh: isInFront)
    if client != nil { Task { await settings.loadAgentClis() } }
  }

  /// From the menu.
  @objc func runCommand(_ sender: NSMenuItem) {
    guard let command = sender.command else { return }
    if command == .closeTab, let windowOver { return windowOver.performClose(nil) }
    run(command)
  }

  /// One that the user has over this one, such as that about the app, which has no tabs.
  private var windowOver: NSWindow? {
    guard let key = NSApp.keyWindow, key !== window, key.styleMask.contains(.closable) else { return nil }
    return key
  }

  private func run(_ command: ShortcutCommand) {
    switch command {
    case .toggleSidebar: (window.contentViewController as? WindowSplit)?.toggleSidebar(nil)
    case .reload: webView.reload()
    case .closeWindow: window.performClose(nil)
    // The only tab there is goes with the window, as in a browser.
    case .closeTab where frame.action(for: .closeTab) == nil: window.performClose(nil)
    case .toggleRun: toolbar.toggleRun()
    default: if let action = frame.action(for: command) { frame.perform(action) }
    }
  }

  private func canRun(_ command: ShortcutCommand) -> Bool {
    switch command {
    case .toggleSidebar, .reload, .closeTab, .closeWindow: true
    case .toggleRun: frame.toolbarButtons?.runs.isEmpty == false
    default: frame.action(for: command) != nil
    }
  }

  /// Also if there is nothing to do now, or the key would reach a terminal only at times.
  private func takesShortcut(_ event: NSEvent) -> Bool {
    // The input method has the keys until its text is settled.
    guard event.window === window, (window.firstResponder as? NSTextView)?.hasMarkedText() != true,
      let command = event.keyPress.flatMap(preferences.shortcuts.command)
    else { return false }
    if !event.isARepeat || command.repeats { run(command) }
    return true
  }

  private func openElsewhere(_ url: URL) {
    guard let page, LinkTarget(of: url, page: page) != .nowhere else { return }
    NSWorkspace.shared.open(url)
  }

  private func failed(_ error: Error) {
    // Loading again, as the page itself does for a new login, ends the load before it.
    guard isOpening, (error as? URLError)?.code != .cancelled else { return }
    isOpening = false
    showsWhenLoaded = false
    isPageCurrent = false
    onFailure(error)
  }
}

extension MainWindow: NSMenuItemValidation {
  func validateMenuItem(_ item: NSMenuItem) -> Bool {
    guard let command = item.command else { return true }
    if command == .closeTab, windowOver != nil { return true }
    // Under a dialog nothing can be done in the window.
    return window.attachedSheet == nil && canRun(command)
  }
}

extension MainWindow: NSWindowDelegate {
  func windowDidBecomeKey(_ notification: Notification) {
    pageWindow.setWindowVisible(true)
    pageWindow.windowCameToFront()
    frontChanged()
    usage.refresh()
  }

  func windowDidMiniaturize(_ notification: Notification) {
    pageWindow.setWindowVisible(false)
    frontChanged()
  }

  func windowDidDeminiaturize(_ notification: Notification) {
    pageWindow.setWindowVisible(true)
    frontChanged()
  }

  func windowWillClose(_ notification: Notification) {
    // It is still visible now.
    pageWindow.setInFront(false)
    pageWindow.setWindowVisible(false)
    AppWindows.willClose(window)
  }
}

extension MainWindow: WKNavigationDelegate {
  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    guard let url = action.request.url, let page else { return .cancel }
    if let frame = action.targetFrame, !frame.isMainFrame {
      return server?.canOpenInFrame(url) == true ? .allow : .cancel
    }
    if LinkTarget(of: url, page: page) == .window { return .allow }
    openElsewhere(url)
    return .cancel
  }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    pageWindow.pageChanged()
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    passSubject()
    isOpening = false
    if showsWhenLoaded { show(inFront: comesToFront) }
    pageWindow.setWindowVisible(window.isVisible && !window.isMiniaturized)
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
    if let url = action.request.url { openElsewhere(url) }
    return nil
  }

  func webView(
    _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo
  ) async -> Bool {
    await Alerts.confirm(message, in: front, language: preferences.language)
  }
}

extension WKWebViewConfiguration {
  /// Names the process of the page after the app. Without it, Activity Monitor shows the page's address there. Only WebKit's private API can do so; where it is gone, the
  /// address stays.
  fileprivate func nameProcess() {
    let setter = NSSelectorFromString("_setProcessDisplayName:")
    guard responds(to: setter) else { return }
    let app = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "hiramake"
    perform(setter, with: "\(app) Web Content")
  }
}
