import AppKit

/// The app's dialogs. It may have no window open, so each that is not in one comes to the front first.
@MainActor
enum Alerts {
  static func confirmQuit(runningThreads count: Int) -> Bool {
    let alert = make(.warning, "エージェントが実行中です")
    alert.informativeText = "hiramake を終了すると、実行中の \(count) 件のスレッドが中断されます。"
    // Return must not end them by accident.
    alert.addButton(withTitle: "終了").keyEquivalent = ""
    alert.addButton(withTitle: "キャンセル").keyEquivalent = "\u{1b}"
    return run(alert) == .alertFirstButtonReturn
  }

  /// For `confirm()` in the page, whose message is what it asks, an empty line, and the details.
  static func confirm(_ message: String, in window: NSWindow) async -> Bool {
    let parts = message.split(separator: "\n\n", maxSplits: 1).map(String.init)
    let alert = make(.warning, parts.first ?? "")
    alert.informativeText = parts.dropFirst().first ?? ""
    // The page asks before it deletes something, so Return must not do it by accident.
    alert.addButton(withTitle: "OK").keyEquivalent = ""
    alert.addButton(withTitle: "キャンセル").keyEquivalent = "\u{1b}"
    return await alert.beginSheetModal(for: window) == .alertFirstButtonReturn
  }

  /// Why something the user did in the window did not work, until they have read it.
  static func failed(_ reason: String, in window: NSWindow) async {
    await make(.warning, reason).beginSheetModal(for: window)
  }

  static func serverDidNotStart(reason: String) {
    let alert = make(.critical, "サーバーを起動できませんでした")
    alert.informativeText = reason
    _ = run(alert)
  }

  /// Whether to start the server again.
  static func serverStopped(reason: String) -> Bool {
    let alert = make(.critical, "サーバーが停止しました")
    alert.informativeText = reason
    alert.addButton(withTitle: "再起動")
    alert.addButton(withTitle: "終了")
    return run(alert) == .alertFirstButtonReturn
  }

  static func couldNotOpen(reason: String) {
    let alert = make(.warning, "hiramake を開けませんでした")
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
