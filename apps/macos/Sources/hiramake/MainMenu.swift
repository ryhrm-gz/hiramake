import AppKit

/// The menus at the top of the screen while a window is open. The shortcuts for copying, pasting and the like work
/// only because they are in here.
@MainActor
enum MainMenu {
  static func make() -> NSMenu {
    menu(
      "",
      [
        submenu(
          "hiramake",
          [
            item("hiramake について", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            .separator(),
            item("設定…", #selector(AppDelegate.openSettings), ","),
            .separator(),
            item("hiramake を隠す", #selector(NSApplication.hide), "h"),
            item("ほかを隠す", #selector(NSApplication.hideOtherApplications), "h", [.command, .option]),
            item("すべてを表示", #selector(NSApplication.unhideAllApplications)),
            .separator(),
            item("hiramake を終了", #selector(NSApplication.terminate), "q"),
          ]),
        submenu("ファイル", [item("新しいスレッドに切り替える", #selector(MainWindow.replaceThread), "n")]),
        submenu(
          "編集",
          [
            item("取り消す", #selector(PromptTextView.undo), "z"),
            item("やり直す", #selector(PromptTextView.redo), "z", [.command, .shift]),
            .separator(),
            item("カット", #selector(NSText.cut), "x"),
            item("コピー", #selector(NSText.copy), "c"),
            item("ペースト", #selector(NSText.paste), "v"),
            item("すべてを選択", #selector(NSText.selectAll), "a"),
          ]),
        submenu(
          "表示",
          [
            item("再読み込み", #selector(MainWindow.reload), "r"),
            item("フルスクリーンにする", #selector(NSWindow.toggleFullScreen), "f", [.command, .control]),
          ]),
        submenu(
          "ウインドウ",
          [
            item("閉じる", #selector(NSWindow.performClose), "w"),
            item("しまう", #selector(NSWindow.performMiniaturize), "m"),
            item("拡大／縮小", #selector(NSWindow.performZoom)),
          ]),
      ])
  }

  private static func menu(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
    let menu = NSMenu(title: title)
    menu.items = items
    return menu
  }

  private static func submenu(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
    let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
    item.submenu = menu(title, items)
    return item
  }

  private static func item(
    _ title: String, _ action: Selector, _ key: String = "", _ modifiers: NSEvent.ModifierFlags = .command
  ) -> NSMenuItem {
    let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
    item.keyEquivalentModifierMask = modifiers
    return item
  }
}
