import AppKit
import HiramakeCore

/// The app in the menu bar. It runs the server for as long as it runs itself, and shows the UI, which the server has, in
/// its window. The settings have one of their own.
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
      feed.connect(to: client)
      window.connect(to: client)
      askForNotifications()
    }
  }
  private var server: ServerProcess?
  private lazy var menu = StatusMenu(
    onOpen: { [weak self] in self?.openUI() },
    onOpenSettings: { [weak self] in self?.openSettings(nil) },
    onOpenThread: { [weak self] in self?.openThread($0) },
    countRunningThreads: { [weak self] in try? await self?.client?.runningThreads() }
  )

  private let preferences = Preferences()
  private let settings = SettingsStore()
  private lazy var notifications = UserNotifications { [weak self] in self?.openThread($0) }
  private lazy var feed = NotificationFeed(preferences: preferences, display: self)
  /// Nil until it is first opened.
  private var settingsWindow: SettingsWindow?
  private lazy var window = MainWindow(
    preferences: preferences,
    onFailure: { [weak self] error in self?.couldNotOpen(error) },
    onOpenSettings: { [weak self] in self?.openSettings(nil) }
  )
  /// Whether the window has the UI of the server that runs now, or is loading it.
  private var hasPage = false

  private var client: ServerClient? {
    if case .running(let client) = state { client } else { nil }
  }

  func applicationWillFinishLaunching(_ notification: Notification) {
    _ = notifications
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.mainMenu = MainMenu.make()
    preferences.onChange = { [weak self] in self?.applyPreferences() }
    applyPreferences()
    menu.show()
    startServer()
  }

  /// The page follows the app's appearance too (`color-scheme` in `global.css`).
  private func applyPreferences() {
    NSApp.appearance = preferences.theme.appearance
    MainMenu.show(preferences.shortcuts)
    askForNotifications()
  }

  /// Not before the app is up, whose window the question would come over.
  private func askForNotifications() {
    guard client != nil, preferences.notices.values.contains(where: \.isOn) else { return }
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
        await settings.saveSetupCommands()
        let count = (try? await client.runningThreads()) ?? 0
        // It may have ended by itself in the meantime, and has then been reported.
        guard case .running = state else { return sender.reply(toApplicationShouldTerminate: true) }
        if count > 0 && !Alerts.confirmQuit(runningThreads: count) {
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
      let environment = await LoginShell.environment()
      // Quit already.
      guard let self, case .starting = state else { return }
      let server = ServerProcess(Bundle.main.serverCommand(environment: environment)) { [weak self] event in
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
      state = .running(ServerClient(connection))
      openUI()
      settingsWindow?.reload()
    case (.ready, _):
      break
    case (.ended, .stopping):
      state = .ended
      NSApp.reply(toApplicationShouldTerminate: true)
    case (.ended(let reason), .starting):
      state = .ended
      Alerts.serverDidNotStart(reason: reason)
      NSApp.terminate(nil)
    case (.ended(let reason), _):
      state = .ended
      if Alerts.serverStopped(reason: reason) { startServer() } else { NSApp.terminate(nil) }
    }
  }

  @objc func openSettings(_ sender: Any?) {
    let window = settingsWindow ?? SettingsWindow(store: settings, preferences: preferences, notifications: notifications)
    settingsWindow = window
    window.show()
  }

  /// From the menu, while the main window is not there to take it. A window without tabs closes itself.
  @objc func runCommand(_ sender: NSMenuItem) {
    if sender.command == .closeTab { NSApp.keyWindow?.performClose(nil) }
  }

  /// From a notification, which may have launched the app, or from the menu.
  private func openThread(_ threadId: String) {
    window.openThread(threadId)
    openUI()
  }

  private func openUI() {
    guard let client else { return }
    if hasPage { return window.show() }
    hasPage = true
    Task {
      do {
        window.open(try await client.loginURL())
      } catch {
        couldNotOpen(error)
      }
    }
  }

  private func couldNotOpen(_ error: Error) {
    hasPage = false
    Alerts.couldNotOpen(reason: error.localizedDescription)
  }
}

extension AppDelegate: NSMenuItemValidation {
  func validateMenuItem(_ item: NSMenuItem) -> Bool {
    item.command.map { $0 == .closeTab && NSApp.keyWindow != nil } ?? true
  }
}

extension AppDelegate: NotificationDisplay {
  var isWatched: Bool { window.isInFront }

  func show(_ notice: ThreadNotice, sound: NoticeSound) {
    notifications.show(notice, sound: sound)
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
  /// The server, the UI and `hrmk` as `build.ts` put them into the app.
  fileprivate func serverCommand(environment: [String: String]) -> Command {
    let contents = bundleURL.appending(path: "Contents")
    return Command(
      executable: contents.appending(path: "Helpers/hiramake-server").path(percentEncoded: false),
      arguments: [
        "--ui", contents.appending(path: "Resources/ui").path(percentEncoded: false),
        "--bin", contents.appending(path: "Resources/bin").path(percentEncoded: false),
      ],
      environment: environment
    )
  }
}
