/// A key with those that are held along with it, as `⇧⌘N`.
public struct Shortcut: Hashable, Sendable {
  public struct Modifiers: OptionSet, Hashable, Sendable {
    public let rawValue: Int

    public init(rawValue: Int) { self.rawValue = rawValue }

    public static let control = Self(rawValue: 1)
    public static let option = Self(rawValue: 2)
    public static let shift = Self(rawValue: 4)
    public static let command = Self(rawValue: 8)

    /// In the order the system shows them in.
    fileprivate static let named: [(modifier: Self, name: String, label: String)] = [
      (.control, "control", "⌃"), (.option, "option", "⌥"), (.shift, "shift", "⇧"), (.command, "command", "⌘"),
    ]

    public var label: String { Self.named.filter { contains($0.modifier) }.map(\.label).joined() }
  }

  /// One that a shortcut can have. Not Return or Esc, which send, break lines and close.
  public struct Key: Hashable, Sendable {
    /// What a menu has for it, and an event of the key.
    public let character: Character

    /// Nil for a key that no shortcut can have.
    public init?(_ character: Character) {
      // Shift makes another character of Tab, and a menu has another for Delete.
      let character: Character =
        switch character {
        case "\u{19}": "\t"
        case "\u{8}": "\u{7F}"
        default: Character(character.lowercased())
        }
      guard Self.named[character] != nil || character.isASCII && character.isPrintable else { return nil }
      self.character = character
    }

    fileprivate init?(name: String) {
      guard let character = name.count == 1 ? name.first : Self.named.first(where: { $0.value.name == name })?.key
      else { return nil }
      self.init(character)
    }

    fileprivate var name: String { Self.named[character]?.name ?? String(character) }

    public var label: String { Self.named[character]?.label ?? character.uppercased() }

    /// F1 to F20, which type nothing by themselves.
    public var isFunctionKey: Bool { Self.functionKeys.contains(character) }

    private static let functionKeys = (0..<20).map { Character(UnicodeScalar(0xF704 + $0)!) }

    /// Those that have no character of their own to show. The arrows and the like are AppKit's function keys.
    private static let named: [Character: (name: String, label: String)] =
      [
        "\t": ("tab", "⇥"), " ": ("space", "Space"), "\u{7F}": ("delete", "⌫"),
        "\u{F700}": ("up", "↑"), "\u{F701}": ("down", "↓"), "\u{F702}": ("left", "←"), "\u{F703}": ("right", "→"),
        "\u{F728}": ("forwardDelete", "⌦"), "\u{F729}": ("home", "↖"), "\u{F72B}": ("end", "↘"),
        "\u{F72C}": ("pageUp", "⇞"), "\u{F72D}": ("pageDown", "⇟"),
      ].merging(functionKeys.enumerated().map { ($1, ("f\($0 + 1)", "F\($0 + 1)")) }) { $1 }
  }

  public let key: Key
  public let modifiers: Modifiers

  public init(_ key: Key, _ modifiers: Modifiers) {
    self.key = key
    self.modifiers = modifiers
  }

  public var label: String { modifiers.label + key.label }

  /// Whether pressing it can't also be meant to type something.
  public var isUsable: Bool { key.isFunctionKey || !modifiers.isDisjoint(with: [.command, .control]) }
}

/// As it is kept: `shift+command+n`.
extension Shortcut: RawRepresentable {
  public init?(rawValue: String) {
    var rest = rawValue[...]
    var modifiers: Modifiers = []
    // The key can be a "+" itself.
    while let (modifier, name, _) = Modifiers.named.first(where: { rest.hasPrefix("\($0.name)+") }) {
      modifiers.insert(modifier)
      rest = rest.dropFirst(name.count + 1)
    }
    guard let key = Key(name: String(rest)) else { return nil }
    self.init(key, modifiers)
  }

  public var rawValue: String {
    (Modifiers.named.filter { modifiers.contains($0.modifier) }.map(\.name) + [key.name]).joined(separator: "+")
  }
}

/// A key as it was pressed. A character that takes Shift can be meant by the key or by itself: on a Japanese keyboard,
/// ⌃` is pressed as ⌃⇧@.
public struct KeyPress: Sendable {
  /// What it is as a new shortcut.
  public let shortcut: Shortcut
  private let shifted: Shortcut?

  /// `shiftedKey` is what the key gives with Shift. Nil for a key that no shortcut can have.
  public init?(_ key: Character, shiftedKey: Character? = nil, _ modifiers: Shortcut.Modifiers) {
    guard let key = Shortcut.Key(key) else { return nil }
    shortcut = Shortcut(key, modifiers)
    if modifiers.contains(.shift), let shiftedKey = shiftedKey.flatMap(Shortcut.Key.init), shiftedKey != key {
      shifted = Shortcut(shiftedKey, modifiers.subtracting(.shift))
    } else {
      shifted = nil
    }
  }

  public func matches(_ other: Shortcut) -> Bool { other == shortcut || other == shifted }
}

extension Character {
  fileprivate var isPrintable: Bool { asciiValue.map { (0x21...0x7E).contains($0) } ?? false }
}
