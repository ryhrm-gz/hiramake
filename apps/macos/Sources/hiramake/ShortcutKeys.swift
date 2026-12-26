import AppKit
import HiramakeCore

extension NSEvent {
  /// Nil for a key that no shortcut can have.
  var keyPress: KeyPress? {
    let modifiers = Shortcut.Modifiers(modifierFlags)
    if let specialKey { return KeyPress(Character(specialKey.unicodeScalar), modifiers) }
    // As with ⌘, for which a keyboard of another script has Latin letters.
    guard let key = characters(byApplyingModifiers: .command)?.first else { return nil }
    return KeyPress(key, shiftedKey: characters(byApplyingModifiers: .shift)?.first, modifiers)
  }
}

extension Shortcut.Modifiers {
  private static let flags: [(flag: NSEvent.ModifierFlags, modifier: Self)] = [
    (.control, .control), (.option, .option), (.shift, .shift), (.command, .command),
  ]

  init(_ flags: NSEvent.ModifierFlags) {
    self.init(Self.flags.filter { flags.contains($0.flag) }.map(\.modifier))
  }

  fileprivate var flags: NSEvent.ModifierFlags {
    .init(Self.flags.filter { contains($0.modifier) }.map(\.flag))
  }
}

extension NSMenuItem {
  /// The one it shows.
  var shortcut: Shortcut? {
    get {
      guard let key = keyEquivalent.first else { return nil }
      var modifiers = Shortcut.Modifiers(keyEquivalentModifierMask)
      // A capital is how a menu can have Shift too.
      if key.isUppercase { modifiers.insert(.shift) }
      return Shortcut.Key(key).map { Shortcut($0, modifiers) }
    }
    set {
      // Or the system would show another key than was pressed, as on a Japanese keyboard.
      allowsAutomaticKeyEquivalentLocalization = false
      keyEquivalent = newValue.map { String($0.key.character) } ?? ""
      keyEquivalentModifierMask = newValue?.modifiers.flags ?? []
    }
  }
}
