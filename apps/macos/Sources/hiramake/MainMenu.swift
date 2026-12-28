import AppKit
import HiramakeCore

/// The menus at the top of the screen while a window is open. The shortcuts for copying, pasting and the like work
/// only because they are in here. Those of the `ShortcutCommand`s are the user's own (`show`).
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
            item("はじめの設定…", #selector(AppDelegate.openOnboarding)),
            .separator(),
            item("hiramake を隠す", #selector(NSApplication.hide), "h"),
            item("ほかを隠す", #selector(NSApplication.hideOtherApplications), "h", [.command, .option]),
            item("すべてを表示", #selector(NSApplication.unhideAllApplications)),
            .separator(),
            item("hiramake を終了", #selector(NSApplication.terminate), "q"),
          ]),
        submenu("ファイル", [item(.newTab), item(.replaceThread), .separator(), item(.closeTab)]),
        submenu(
          "編集",
          [
            item("取り消す", #selector(PromptTextView.undo), "z"),
            item("やり直す", #selector(PromptTextView.redo), "z", [.command, .shift]),
            .separator(),
            item("カット", #selector(NSText.cut), "x"),
            item("コピー", #selector(NSText.copy(_:)), "c"),
            item("ペースト", #selector(NSText.paste), "v"),
            item("すべてを選択", #selector(NSText.selectAll), "a"),
          ]),
        submenu(
          "表示",
          [
            item(.toggleSidebar), item(.togglePanel), item(.toggleFullPanel), item(.toggleTerminal),
            .separator(),
            item(.toggleRun),
            .separator(),
            item(.reload),
            item("フルスクリーンにする", #selector(NSWindow.toggleFullScreen), "f", [.command, .control]),
          ]),
        submenu(
          "ウィンドウ",
          [
            // Every window takes this one.
            item(.closeWindow, #selector(NSWindow.performClose)),
            item("しまう", #selector(NSWindow.performMiniaturize), "m"),
            item("拡大／縮小", #selector(NSWindow.performZoom)),
            .separator(),
            item(.nextTab), item(.previousTab),
          ]),
      ])
  }

  /// Has the items show the shortcuts. A menu has room for one of each command; `MainWindow` takes them all.
  static func show(_ shortcuts: Shortcuts) {
    for item in items {
      if let command = item.command { item.shortcut = shortcuts[command].first }
    }
  }

  /// What a shortcut does that is not the user's to change.
  static func fixedTitle(for press: KeyPress) -> String? {
    items.first { $0.command == nil && $0.shortcut.map(press.matches) == true }?.title
  }

  private static var items: [NSMenuItem] { NSApp.mainMenu?.items.flatMap { $0.submenu?.items ?? [] } ?? [] }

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

  private static func item(
    _ command: ShortcutCommand, _ action: Selector = #selector(MainWindow.runCommand)
  ) -> NSMenuItem {
    let item = item(command.title, action)
    item.representedObject = command
    return item
  }
}

extension NSMenuItem {
  var command: ShortcutCommand? { representedObject as? ShortcutCommand }
}
