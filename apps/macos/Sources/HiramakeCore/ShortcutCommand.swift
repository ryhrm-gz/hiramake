/// What the user can do in the main window with a shortcut of their own choice.
public enum ShortcutCommand: String, CaseIterable, Identifiable, Sendable {
  case newTab, replaceThread, closeTab, nextTab, previousTab
  case toggleSidebar, toggleTerminal, toggleRun, reload, closeWindow

  /// As the settings list them.
  public static func groups(in language: AppLanguage) -> [(title: String, commands: [ShortcutCommand])] {
    let s = language.strings.shortcuts
    return [
      (s.groupTabs, [.newTab, .replaceThread, .closeTab, .nextTab, .previousTab]),
      (s.groupView, [.toggleSidebar, .toggleTerminal, .toggleRun, .reload, .closeWindow]),
    ]
  }

  public var id: Self { self }

  public func title(in language: AppLanguage) -> String {
    let s = language.strings.shortcuts
    return switch self {
    case .newTab: s.newTab
    case .replaceThread: s.replaceThread
    case .closeTab: s.closeTab
    case .nextTab: s.nextTab
    case .previousTab: s.previousTab
    case .toggleSidebar: s.toggleSidebar
    case .toggleTerminal: s.toggleTerminal
    case .toggleRun: s.toggleRun
    case .reload: s.reload
    case .closeWindow: s.closeWindow
    }
  }

  public var standard: [Shortcut] {
    let keys: [String] =
      switch self {
      case .newTab: ["command+t"]
      case .replaceThread: ["command+n"]
      case .nextTab: ["control+tab"]
      case .previousTab: ["control+shift+tab"]
      case .toggleSidebar: ["control+command+s"]
      case .toggleTerminal: ["control+`", "command+j"]
      case .toggleRun: ["shift+command+r"]
      case .reload: ["command+r"]
      case .closeTab: ["command+w"]
      case .closeWindow: ["shift+command+w"]
      }
    return keys.compactMap(Shortcut.init(rawValue:))
  }

  /// Whether it goes on while the key is held down.
  public var repeats: Bool { self == .nextTab || self == .previousTab }
}

/// The shortcuts of every command. One can have several, or none.
public struct Shortcuts: Equatable, Sendable {
  /// Only those that are not the standard ones, so that the others follow these.
  private var changed: [ShortcutCommand: [Shortcut]] = [:]

  public init() {}

  public subscript(command: ShortcutCommand) -> [Shortcut] {
    get { changed[command] ?? command.standard }
    set { changed[command] = newValue == command.standard ? nil : newValue }
  }

  public var areStandard: Bool { changed.isEmpty }

  public func isStandard(_ command: ShortcutCommand) -> Bool { changed[command] == nil }

  public func command(for press: KeyPress) -> ShortcutCommand? {
    ShortcutCommand.allCases.first { self[$0].contains(where: press.matches) }
  }

  /// Puts the shortcut in the place of the one at `index`, or after the others.
  public mutating func set(_ shortcut: Shortcut, for command: ShortcutCommand, at index: Int?) {
    var shortcuts = self[command]
    if let index, shortcuts.indices.contains(index) { shortcuts[index] = shortcut } else { shortcuts.append(shortcut) }
    // It may have had the same already.
    var seen: Set<Shortcut> = []
    self[command] = shortcuts.filter { seen.insert($0).inserted }
  }

  public mutating func remove(at index: Int, of command: ShortcutCommand) {
    guard self[command].indices.contains(index) else { return }
    self[command].remove(at: index)
  }

  /// A standard shortcut of the command that another has now, which keeps it from being reset.
  public func obstacle(toResetting command: ShortcutCommand) -> (shortcut: Shortcut, owner: ShortcutCommand)? {
    for shortcut in command.standard {
      if let owner = ShortcutCommand.allCases.first(where: { $0 != command && self[$0].contains(shortcut) }) {
        return (shortcut, owner)
      }
    }
    return nil
  }

  /// A tip for a button that does the same: "New Tab (⌘T)" / "新しいタブ（⌘T）".
  public func tip(_ text: String, _ command: ShortcutCommand, in language: AppLanguage) -> String {
    self[command].first.map { language.strings.shortcuts.tipFormat(shortcut: $0.label, title: text) } ?? text
  }
}

/// As they are kept.
extension Shortcuts {
  init(stored: [String: [String]]) {
    for (command, keys) in stored {
      guard let command = ShortcutCommand(rawValue: command) else { continue }
      self[command] = keys.compactMap(Shortcut.init(rawValue:))
    }
  }

  var stored: [String: [String]] {
    Dictionary(uniqueKeysWithValues: changed.map { ($0.rawValue, $1.map(\.rawValue)) })
  }
}
