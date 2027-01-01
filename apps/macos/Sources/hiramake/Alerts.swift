import AppKit
import HiramakeCore

/// The app's dialogs. It may have no window open, so each that is not in one comes to the front first.
@MainActor
enum Alerts {
  /// Before the app quits.
  static func confirmQuit(runningThreads count: Int, in language: AppLanguage) -> Bool {
    let s = language.strings.alerts
    return confirmEnd(s.quitMessage(count: count), button: s.quit, in: language)
  }

  /// Before the app quits to come back, for an update.
  static func confirmRestart(runningThreads count: Int, losesDraft: Bool, in language: AppLanguage) -> Bool {
    let s = language.strings
    let lost = [s.alerts.restartMessage(count: count), losesDraft ? s.appUpdate.draftIsLost : nil]
    return confirmEnd(lost.compactMap(\.self).joined(separator: "\n"), button: s.alerts.restart, in: language)
  }

  private static func confirmEnd(_ message: String, button: String, in language: AppLanguage) -> Bool {
    let s = language.strings
    let alert = make(.warning, s.alerts.agentsRunningTitle)
    alert.informativeText = message
    // Return must not end the threads by accident.
    alert.addButton(withTitle: button).keyEquivalent = ""
    alert.addButton(withTitle: s.common.cancel).keyEquivalent = "\u{1b}"
    return run(alert) == .alertFirstButtonReturn
  }

  /// For `confirm()` in the page, whose message is what it asks, an empty line, and the details.
  static func confirm(_ message: String, in window: NSWindow, language: AppLanguage) async -> Bool {
    let s = language.strings.common
    let parts = message.split(separator: "\n\n", maxSplits: 1).map(String.init)
    let alert = make(.warning, parts.first ?? "")
    alert.informativeText = parts.dropFirst().first ?? ""
    // The page asks before it deletes something, so Return must not do it by accident.
    alert.addButton(withTitle: s.ok).keyEquivalent = ""
    alert.addButton(withTitle: s.cancel).keyEquivalent = "\u{1b}"
    return await alert.beginSheetModal(for: window) == .alertFirstButtonReturn
  }

  /// Why something the user did in the window did not work, until they have read it.
  static func failed(_ reason: String, in window: NSWindow) async {
    await make(.warning, reason).beginSheetModal(for: window)
  }

  static func serverDidNotStart(reason: String, in language: AppLanguage) {
    let alert = make(.critical, language.strings.alerts.serverDidNotStart)
    alert.informativeText = reason
    _ = run(alert)
  }

  /// Whether to start the server again.
  static func serverStopped(reason: String, in language: AppLanguage) -> Bool {
    let s = language.strings.alerts
    let alert = make(.critical, s.serverStopped)
    alert.informativeText = reason
    alert.addButton(withTitle: s.restart)
    alert.addButton(withTitle: s.quit)
    return run(alert) == .alertFirstButtonReturn
  }

  static func couldNotOpen(reason: String, in language: AppLanguage) {
    let alert = make(.warning, language.strings.alerts.couldNotOpen)
    alert.informativeText = reason
    _ = run(alert)
  }

  private static func make(_ style: NSAlert.Style, _ message: String) -> NSAlert {
    let alert = NSAlert()
    alert.alertStyle = style
    alert.messageText = message
    return alert
  }

  private static func run(_ alert: NSAlert) -> NSApplication.ModalResponse {
    NSApp.activate(ignoringOtherApps: true)
    return alert.runModal()
  }
}
