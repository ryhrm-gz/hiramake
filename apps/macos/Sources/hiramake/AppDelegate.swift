import AppKit
import HiramakeCore

/// The app in the menu bar. It runs the server for as long as it runs itself, and opens the UI, which the server has,
/// in the browser.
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
    didSet { menu.isRunning = client != nil }
  }
  private var server: ServerProcess?
  private lazy var menu = StatusMenu(
    onOpen: { [weak self] in self?.openUI() },
    countRunningThreads: { [weak self] in try? await self?.client?.runningThreads() }
  )

  private var client: ServerClient? {
    if case .running(let client) = state { client } else { nil }
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    menu.show()
    startServer()
  }

  /// Started again, from Finder or Spotlight, while it runs.
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
    openUI()
    return false
  }

  /// Quitting asks first if threads are running, then waits until the server has ended them.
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
    switch (event, state) {
    case (.ready(let connection), .starting):
      state = .running(ServerClient(connection))
      openUI()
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

  private func openUI() {
    guard let client else { return }
    Task {
      do {
        NSWorkspace.shared.open(try await client.loginURL())
      } catch {
        Alerts.couldNotOpen(reason: error.localizedDescription)
      }
    }
  }
}

extension Bundle {
  /// The server and the UI that `build.ts` put into the app.
  fileprivate func serverCommand(environment: [String: String]) -> Command {
    let contents = bundleURL.appending(path: "Contents")
    return Command(
      executable: contents.appending(path: "Helpers/hiramake-server").path(percentEncoded: false),
      arguments: ["--managed", "--ui", contents.appending(path: "Resources/ui").path(percentEncoded: false)],
      environment: environment
    )
  }
}
