import AppKit

/// The app's dialogs. It has no window of its own, so each comes to the front first.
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
