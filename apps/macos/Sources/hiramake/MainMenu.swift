import AppKit
import HiramakeCore

/// The menus at the top of the screen while a window is open. The shortcuts for copying, pasting and the like work
/// only because they are in here. Those of the `ShortcutCommand`s are the user's own (`show`).
@MainActor
enum MainMenu {
  /// An app that can't update itself (`AppUpdater`) has no item for it.
  static func make(language: AppLanguage, updates: Bool) -> NSMenu {
    let s = language.strings
    let m = s.menu
    return menu(
      "",
      [
        submenu(
          "hiramake",
          [
            item(m.about, #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            updates ? item(m.checkForUpdates, #selector(AppDelegate.checkForUpdates)) : nil,
            .separator(),
            item(m.settings, #selector(AppDelegate.openSettings), ","),
            item(m.onboarding, #selector(AppDelegate.openOnboarding)),
            .separator(),
            item(m.hide, #selector(NSApplication.hide), "h"),
            item(m.hideOthers, #selector(NSApplication.hideOtherApplications), "h", [.command, .option]),
            item(m.showAll, #selector(NSApplication.unhideAllApplications)),
            .separator(),
            item(m.quit, #selector(NSApplication.terminate), "q"),
          ].compactMap(\.self)),
        submenu(
          m.file,
          [item(.newTab, language: language), item(.replaceThread, language: language), .separator(),
           item(.closeTab, language: language)]),
        submenu(
          m.edit,
          [
            item(m.undo, #selector(PromptTextView.undo), "z"),
            item(m.redo, #selector(PromptTextView.redo), "z", [.command, .shift]),
            .separator(),
            item(m.cut, #selector(NSText.cut), "x"),
            item(s.common.copy, #selector(NSText.copy(_:)), "c"),
            item(m.paste, #selector(NSText.paste), "v"),
            item(m.selectAll, #selector(NSText.selectAll), "a"),
          ]),
        submenu(
          m.view,
          [
            item(.toggleSidebar, language: language), item(.toggleTerminal, language: language),
            .separator(),
            item(.toggleRun, language: language),
            .separator(),
            item(.reload, language: language),
            item(m.fullScreen, #selector(NSWindow.toggleFullScreen), "f", [.command, .control]),
          ]),
        submenu(
          m.window,
          [
            // Every window takes this one.
            item(.closeWindow, #selector(NSWindow.performClose), language: language),
            item(m.minimize, #selector(NSWindow.performMiniaturize), "m"),
            item(m.zoom, #selector(NSWindow.performZoom)),
            .separator(),
            item(.nextTab, language: language), item(.previousTab, language: language),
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
    _ command: ShortcutCommand, _ action: Selector = #selector(MainWindow.runCommand), language: AppLanguage
  ) -> NSMenuItem {
    let item = item(command.title(in: language), action)
    item.representedObject = command
    return item
  }
}

extension NSMenuItem {
  var command: ShortcutCommand? { representedObject as? ShortcutCommand }
}
