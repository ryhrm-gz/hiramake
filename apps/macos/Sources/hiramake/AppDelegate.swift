import AppKit
import HiramakeCore
import HiramakeMac

/// The app in the menu bar. It runs the server for as long as it runs itself, and shows the UI, which the server has, in
/// its window. The settings and the resources have windows of their own.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
  private enum State {
    case starting
    case running(ServerClient)
    /// The user asked to quit; `terminate` waits for the server to be gone.
    case stopping
    case ended
  }

  private var state = State.starting {
    didSet {
      menu.isRunning = client != nil
      settings.connect(to: client)
      mobile.connect(to: client)
      resources.connect(to: client)
      feed.connect(to: client)
      window.connect(to: client)
      onboarding?.connect(to: client)
    }
  }
  private var server: ServerProcess?
  private lazy var menu = StatusMenu(
    onOpen: { [weak self] in self?.openUI() },
    onOpenSettings: { [weak self] in self?.openSettings(nil) },
    onOpenThread: { [weak self] in self?.open(.thread($0)) },
    countRunningThreads: { [weak self] in try? await self?.client?.runningThreads() }
  )

  private let preferences = Preferences()
  private let settings = SettingsStore()
  private let mobile = MobileStore()
  private let resources = ResourceStore()
  private let updates = AppUpdateModel(version: Bundle.main.version)
  /// Nil in an app that is not a release.
  private lazy var updater = AppUpdater(model: updates)
  private lazy var notifications = UserNotifications { [weak self] in self?.open($0) }
  private lazy var feed = NotificationFeed(preferences: preferences, display: self)
  /// Nil until it is first opened.
  private var settingsWindow: SettingsWindow?
  private lazy var resourcesWindow = ResourcesWindow(store: resources, preferences: preferences)
  /// Only while it is open. Until then the main window waits.
  private var onboarding: OnboardingWindow?
  private lazy var window = MainWindow(
    settings: settings,
    preferences: preferences,
    updates: updates,
    onFailure: { [weak self] error in self?.couldNotOpen(error) },
    onOpenSettings: { [weak self] in self?.openSettings(nil) },
    onOpenResources: { [weak self] in self?.resourcesWindow.show() }
  )
  /// Started by `hrmk mcp`, for an agent in another app: no window opens until the user asks for one.
  private var isInBackground = CommandLine.arguments.contains("--background")
  /// How the window was before the app restarted by itself, until it has been opened again.
  private var opening: MainWindow.Opening?
  /// Whether the window has the UI of the server that runs now, or is loading it.
  private var hasPage = false

  private var client: ServerClient? {
    if case .running(let client) = state { client } else { nil }
  }

  func applicationWillFinishLaunching(_ notification: Notification) {
    _ = notifications
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    opening = takeOpening()
    if opening == .closed { isInBackground = true }
    prepareUpdates()
    preferences.onChange = { [weak self] in self?.applyPreferences() }
    applyPreferences()
    menu.show()
    if !preferences.hasOnboarded { openOnboarding(nil) }
    startServer()
  }

  /// The page follows the app's appearance too (`color-scheme` in `global.css`).
  private func applyPreferences() {
    let language = preferences.language
    NSApp.appearance = preferences.theme.appearance
    NSApp.mainMenu = MainMenu.make(language: language, updates: updater != nil)
    MainMenu.show(preferences.shortcuts)
    menu.language = language
    resources.language = language
    resourcesWindow.setLanguage(language)
    onboarding?.setLanguage(language)
    window.setLanguage(language)
    if let client { Task { try? await client.setLanguage(language) } }
    askForNotifications()
  }

  /// Not before the app is up, whose window the question would come over. The onboarding asks by itself.
  private func askForNotifications() {
    guard client != nil, onboarding == nil, preferences.isNotifying else { return }
    notifications.askPermission()
  }

  /// Started again, from Finder or Spotlight, while it runs.
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
    openUI()
    return false
  }

  /// Quitting saves what is typed in the settings, asks if threads are running, and then waits until the server has
  /// ended them.
  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    switch state {
    case .ended:
      return .terminateNow
    case .stopping:
      return .terminateLater
    case .starting:
      // No thread can run yet.
      return stopServer()
    case .running(let client):
      Task {
        await settings.saveTyped()
        let count = (try? await client.runningThreads()) ?? 0
        // It may have ended by itself in the meantime, and has then been reported.
        guard case .running = state else { return sender.reply(toApplicationShouldTerminate: true) }
        if updates.phase == .restarting {
          // The user has agreed to that already.
          keepOpening()
        } else if count > 0 && !Alerts.confirmQuit(runningThreads: count, in: preferences.language) {
          return sender.reply(toApplicationShouldTerminate: false)
        }
        _ = stopServer()
      }
      return .terminateLater
    }
  }

  private func stopServer() -> NSApplication.TerminateReply {
    state = .stopping
    guard let server else { return .terminateNow }
    server.stop()
    return .terminateLater
  }

  private func startServer() {
    state = .starting
    // A new server has a new token, for which the page has to log in again.
    hasPage = false
    Task { [weak self] in
      var environment = await LoginShell.environment()
      // Quit already.
      guard let self, case .starting = state else { return }
      let language = preferences.language
      environment["HIRAMAKE_LANGUAGE"] = language.rawValue
      let server = ServerProcess(Bundle.main.serverCommand(environment: environment), language: language) { [weak self] event in
        self?.received(event)
      }
      self.server = server
      server.start()
    }
  }

  private func received(_ event: ServerProcess.Event) {
    // Quitting must not wait for one that is gone, as while the next is still to be started.
    if case .ended = event { server = nil }
    switch (event, state) {
    case (.ready(let connection), .starting):
      let client = ServerClient(connection)
      state = .running(client)
      let language = preferences.language
      Task { try? await client.setLanguage(language) }
      if !isInBackground { openUI(inFront: opening != .behind) }
      opening = nil
      settingsWindow?.reload()
    case (.ready, _):
      break
    case (.ended, .stopping):
      state = .ended
      NSApp.reply(toApplicationShouldTerminate: true)
    case (.ended(let reason), .starting):
      state = .ended
      Alerts.serverDidNotStart(reason: reason, in: preferences.language)
      NSApp.terminate(nil)
    case (.ended(let reason), _):
      state = .ended
      if Alerts.serverStopped(reason: reason, in: preferences.language) { startServer() } else { NSApp.terminate(nil) }
    }
  }

  @objc func openSettings(_ sender: Any?) {
    let window = settingsWindow ?? SettingsWindow(store: settings, mobile: mobile, preferences: preferences, notifications: notifications)
    settingsWindow = window
    window.show()
  }

  /// From the menu, while the main window is not there to take it. A window without tabs closes itself.
  @objc func runCommand(_ sender: NSMenuItem) {
    if sender.command == .closeTab { NSApp.keyWindow?.performClose(nil) }
  }

  /// The links to threads that other apps are given (`hrmk mcp`). One may have launched the app.
  func application(_ application: NSApplication, open urls: [URL]) {
    if let subject = urls.lazy.compactMap(NoticeSubject.init(link:)).first { open(subject) }
  }

  /// From a notification, which may have launched the app, or from the menu.
  private func open(_ subject: NoticeSubject) {
    window.open(subject)
    openUI()
  }

  /// Shows the main window, or the onboarding with the main window's page behind it.
  private func openUI(inFront: Bool = true) {
    isInBackground = false
    if let onboarding { onboarding.show() }
    guard let client else { return }
    if !hasPage {
      loadPage(from: client, inFront: inFront)
    } else if onboarding == nil {
      window.show(inFront: inFront)
    }
    askForNotifications()
  }

  private func loadPage(from client: ServerClient, inFront: Bool) {
    hasPage = true
    Task {
      do {
        window.load(try await client.loginURL())
        if onboarding == nil { window.show(inFront: inFront) }
      } catch {
        couldNotOpen(error)
      }
    }
  }

  /// Once the onboarding is through, the page is asked for again.
  private func couldNotOpen(_ error: Error) {
    hasPage = false
    if onboarding == nil { Alerts.couldNotOpen(reason: error.localizedDescription, in: preferences.language) }
  }
}

/// The app's own updates.
extension AppDelegate {
  private static let openingKey = "windowOpening"

  private func prepareUpdates() {
    updates.countRunningThreads = { [weak self] in try? await self?.client?.runningThreads() }
    updates.hasDrafts = { [weak self] in self?.window.hasDrafts ?? false }
    updates.confirmRestart = { [weak self] in
      guard let self else { return false }
      return Alerts.confirmRestart(runningThreads: $0, losesDraft: window.hasDrafts, in: preferences.language)
    }
  }

  /// The user may be at work in another app when this one restarts, and is not to be disturbed.
  private func keepOpening() { UserDefaults.standard.set(window.opening.rawValue, forKey: Self.openingKey) }

  private func takeOpening() -> MainWindow.Opening? {
    defer { UserDefaults.standard.removeObject(forKey: Self.openingKey) }
    return UserDefaults.standard.string(forKey: Self.openingKey).flatMap(MainWindow.Opening.init)
  }

  @objc func checkForUpdates(_ sender: Any?) {
    openUI()
    window.showUpdates()
    updater?.check()
  }
}

/// The onboarding, on the first launch and from the menu.
extension AppDelegate {
  @objc func openOnboarding(_ sender: Any?) {
    if onboarding == nil {
      onboarding = OnboardingWindow(
        store: settings, preferences: preferences,
        askForNotifications: { [weak self] in self?.notifications.askPermission() },
        onOpen: { [weak self] in self?.finishOnboarding() },
        // The user wants no window now. All settings have a value. Wait to drop the window until it finishes closing.
        onClose: { [weak self] in Task { self?.endOnboarding() } })
      onboarding?.connect(to: client)
    }
    onboarding?.show()
  }

  private func endOnboarding() {
    preferences.hasOnboarded = true
    onboarding = nil
  }

  /// The main window takes the onboarding's place, and its "h" goes to the menu bar.
  private func finishOnboarding() {
    guard let onboarding else { return }
    endOnboarding()
    openUI()
    let place = menu.iconPlace
    Task {
      if !PaperStage.isStill, let place, let taken = onboarding.takeIcon(), taken.screen.frame.contains(place) {
        menu.dimIcon(true)
        onboarding.leave()
        await IconFlight.fly(taken.icon, from: taken.place, to: place, on: taken.screen)
        menu.dimIcon(false)
      } else {
        onboarding.leave()
      }
      menu.showHint()
    }
  }
}

extension AppDelegate: NSMenuItemValidation {
  func validateMenuItem(_ item: NSMenuItem) -> Bool {
    item.command.map { $0 == .closeTab && NSApp.keyWindow != nil } ?? true
  }
}

extension AppDelegate: NotificationDisplay {
  var isWatched: Bool { window.isInFront }

  func show(_ notice: UserNotice, sound: NoticeSound) {
    notifications.show(notice, sound: sound, in: preferences.language)
  }

  func showWaiting(_ threads: [NamedThread]) {
    menu.waiting = threads
    notifications.withdrawRequests(except: threads)
  }
}

extension Theme {
  fileprivate var appearance: NSAppearance? {
    switch self {
    case .light: NSAppearance(named: .aqua)
    case .dark: NSAppearance(named: .darkAqua)
    case .system: nil
    }
  }
}

extension Bundle {
  fileprivate var version: String { object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "" }

  /// The server, the UI and `hrmk` as `build.ts` put them into the app.
  fileprivate func serverCommand(environment: [String: String]) -> Command {
    let contents = bundleURL.appending(path: "Contents")
    return Command(
      executable: contents.appending(path: "Helpers/hiramake-server").path(percentEncoded: false),
      arguments: [
        "--web", contents.appending(path: "Resources/web").path(percentEncoded: false),
        "--bin", contents.appending(path: "Resources/bin").path(percentEncoded: false),
      ],
      environment: environment
    )
  }
}
