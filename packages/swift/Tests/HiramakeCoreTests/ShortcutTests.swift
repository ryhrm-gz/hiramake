import Testing

@testable import HiramakeCore

@Test(arguments: [
  ("command+n", "⌘N"), ("control+shift+tab", "⌃⇧⇥"), ("control+option+shift+command+left", "⌃⌥⇧⌘←"), ("f5", "F5"),
  ("command++", "⌘+"), ("control+`", "⌃`"), ("control+space", "⌃Space"), ("command+delete", "⌘⌫"),
])
func aShortcutIsReadAsItIsKept(raw: String, label: String) throws {
  let shortcut = try #require(Shortcut(rawValue: raw))
  #expect(shortcut.rawValue == raw && shortcut.label == label)
}

@Test(arguments: ["", "command", "command+", "command+escape", "command+あ", "command+\r", "command+\u{1b}"])
func whatIsNoShortcutIsNotRead(raw: String) {
  #expect(Shortcut(rawValue: raw) == nil)
}

@Test func aShortcutTakesCommandOrControl() throws {
  for raw in ["command+a", "control+tab", "f1", "shift+f20"] { #expect(try #require(Shortcut(rawValue: raw)).isUsable) }
  for raw in ["a", "shift+a", "option+a", "option+left", "tab"] {
    #expect(try #require(Shortcut(rawValue: raw)).isUsable == false)
  }
}

@Test func aKeyIsTheSameWithShiftHeld() throws {
  #expect(Shortcut.Key("N") == Shortcut.Key("n"))
  #expect(Shortcut.Key("\u{19}") == Shortcut.Key("\t"))
  #expect(Shortcut.Key("\u{8}") == Shortcut.Key("\u{7F}"))
}

@Test func aPressMatchesTheKeyOrWhatItTypesWithShift() throws {
  let grave = try #require(Shortcut(rawValue: "control+`"))
  // On a Japanese keyboard.
  let japanese = try #require(KeyPress("@", shiftedKey: "`", [.control, .shift]))
  #expect(japanese.matches(grave) && japanese.shortcut.rawValue == "control+shift+@")
  #expect(try #require(KeyPress("`", shiftedKey: "~", .control)).matches(grave))
  #expect(try #require(KeyPress("@", shiftedKey: "`", .control)).matches(grave) == false)
  // A letter is the same key with Shift, not another.
  let letter = try #require(KeyPress("n", shiftedKey: "N", [.command, .shift]))
  #expect(letter.matches(try #require(Shortcut(rawValue: "command+n"))) == false)
  #expect(KeyPress("\r", .command) == nil)
}

@Test func noTwoCommandsHaveTheSameShortcut() {
  let all = ShortcutCommand.allCases.flatMap(\.standard)
  #expect(Set(all).count == all.count && all.allSatisfy(\.isUsable))
  #expect(ShortcutCommand.groups(in: .en).flatMap(\.commands) == ShortcutCommand.allCases)
}

@Test func theStandardShortcutsAreAllThere() {
  let counts = ShortcutCommand.allCases.map(\.standard.count)
  #expect(counts == [1, 1, 1, 1, 1, 1, 2, 1, 1, 1])
}

@Test func shortcutsAreChanged() throws {
  let new = try #require(Shortcut(rawValue: "option+command+t"))
  let press = try #require(KeyPress("t", shiftedKey: "T", [.option, .command]))
  var shortcuts = Shortcuts()
  #expect(shortcuts.command(for: press) == nil && shortcuts.areStandard)

  shortcuts.set(new, for: .toggleTerminal, at: 0)
  #expect(shortcuts[.toggleTerminal].map(\.rawValue) == ["option+command+t", "command+j"])
  #expect(shortcuts.command(for: press) == .toggleTerminal && !shortcuts.isStandard(.toggleTerminal))
  // The one it has already moves, and is not there twice.
  shortcuts.set(new, for: .toggleTerminal, at: 1)
  #expect(shortcuts[.toggleTerminal] == [new])
  shortcuts.set(try #require(Shortcut(rawValue: "f6")), for: .toggleTerminal, at: nil)
  #expect(shortcuts[.toggleTerminal].map(\.label) == ["⌥⌘T", "F6"])
  #expect(Shortcuts(stored: shortcuts.stored) == shortcuts)

  shortcuts.remove(at: 1, of: .toggleTerminal)
  shortcuts.remove(at: 0, of: .toggleTerminal)
  #expect(shortcuts[.toggleTerminal].isEmpty && Shortcuts(stored: shortcuts.stored) == shortcuts)
  shortcuts[.toggleTerminal] = ShortcutCommand.toggleTerminal.standard
  #expect(shortcuts.areStandard && shortcuts.stored.isEmpty)
}

@Test func aShortcutThatAnotherHasNowKeepsItFromBeingReset() throws {
  var shortcuts = Shortcuts()
  shortcuts[.closeWindow] = []
  #expect(shortcuts.obstacle(toResetting: .closeWindow) == nil)
  shortcuts[.closeTab] = ShortcutCommand.closeWindow.standard
  let obstacle = try #require(shortcuts.obstacle(toResetting: .closeWindow))
  #expect(obstacle.shortcut.label == "⇧⌘W" && obstacle.owner == .closeTab)
}

@Test func aTipTellsTheShortcut() {
  var shortcuts = Shortcuts()
  #expect(shortcuts.tip("New Tab", .newTab, in: .en) == "New Tab (⌘T)")
  #expect(shortcuts.tip("新しいタブ", .newTab, in: .ja) == "新しいタブ（⌘T）")
  shortcuts[.newTab] = []
  #expect(shortcuts.tip("New Tab", .newTab, in: .en) == "New Tab")
  #expect(shortcuts.tip("新しいタブ", .newTab, in: .ja) == "新しいタブ")
}
