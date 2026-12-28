import AppKit
import HiramakeCore
import SwiftUI

/// Takes the next key that is pressed as a shortcut. It gets the keys before the menus do, or they would act on them.
@MainActor
@Observable
final class ShortcutRecorder {
  /// The place of a shortcut among those of its command. Without an index it is for one more.
  struct Field: Hashable {
    let command: ShortcutCommand
    let index: Int?
  }

  struct Problem {
    let command: ShortcutCommand
    let text: String
  }

  /// The one that waits for a key.
  private(set) var field: Field?
  /// The modifiers that are held until then.
  private(set) var held = Shortcut.Modifiers()
  /// Why the last key was not taken.
  private(set) var problem: Problem?
  /// Where the field is in its window, with y going down. A click anywhere else ends the recording.
  @ObservationIgnored var area = CGRect.zero
  @ObservationIgnored private var preferences: Preferences?
  @ObservationIgnored private weak var window: NSWindow?
  @ObservationIgnored private var events: Any?
  @ObservationIgnored private var resigning: (any NSObjectProtocol)?

  func start(_ field: Field, in preferences: Preferences) {
    stop()
    guard let window = NSApp.keyWindow else { return }
    self.field = field
    self.preferences = preferences
    self.window = window
    events = NSEvent.addLocalMonitorForEvents(
      matching: [.keyDown, .flagsChanged, .leftMouseDown, .rightMouseDown, .otherMouseDown]
    ) { [weak self] event in
      self?.takes(event) == true ? nil : event
    }
    resigning = NotificationCenter.default.addObserver(
      forName: NSWindow.didResignKeyNotification, object: window, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.stop() }
    }
  }

  func stop() {
    if let events { NSEvent.removeMonitor(events) }
    if let resigning { NotificationCenter.default.removeObserver(resigning) }
    events = nil
    resigning = nil
    field = nil
    held = []
    problem = nil
    area = .zero
  }

  /// Takes the shortcut out that is being recorded.
  func remove() {
    if let field, let index = field.index { preferences?.shortcuts.remove(at: index, of: field.command) }
    stop()
  }

  func reset(_ command: ShortcutCommand, in preferences: Preferences) {
    stop()
    if let (shortcut, owner) = preferences.shortcuts.obstacle(toResetting: command) {
      let language = preferences.language
      return refuse(
        language.strings.settings.shortcutsConflictReset(owner: owner.title(in: language), shortcut: shortcut.label),
        for: command)
    }
    preferences.shortcuts[command] = command.standard
  }

  private func takes(_ event: NSEvent) -> Bool {
    guard event.window === window else { return false }
    switch event.type {
    case .keyDown:
      if !event.isARepeat { pressed(event) }
      return true
    case .flagsChanged:
      held = Shortcut.Modifiers(event.modifierFlags)
      return false
    default:
      let height = window?.contentView?.bounds.height ?? 0
      let place = CGPoint(x: event.locationInWindow.x, y: height - event.locationInWindow.y)
      if !area.contains(place) { stop() }
      return false
    }
  }

  private func pressed(_ event: NSEvent) {
    guard let field, let preferences else { return }
    let language = preferences.language
    let s = language.strings.settings
    if MenuKey(event) == .close { return stop() }
    guard let press = event.keyPress else { return refuse(s.shortcutsUnsupportedKey, for: field.command) }
    let shortcut = press.shortcut
    if shortcut.key == Shortcut.Key("\u{7F}"), shortcut.modifiers.isEmpty { return remove() }
    guard shortcut.isUsable else { return refuse(s.shortcutsNeedModifier, for: field.command) }
    let owner = preferences.shortcuts.command(for: press)
    if let title = owner == field.command ? nil : owner?.title(in: language) ?? MainMenu.fixedTitle(for: press) {
      return refuse(s.shortcutsConflict(owner: title, shortcut: shortcut.label), for: field.command)
    }
    preferences.shortcuts.set(shortcut, for: field.command, at: field.index)
    stop()
  }

  private func refuse(_ text: String, for command: ShortcutCommand) {
    problem = Problem(command: command, text: text)
    AccessibilityNotification.Announcement(text).post()
  }
}
