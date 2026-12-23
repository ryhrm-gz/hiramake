# Settings window

`Sources/hiramake/Settings` is the settings window in SwiftUI, a page for each `SettingsCategory`. What it shows and changes is in `HiramakeCore`: `SettingsStore` for the server's settings, which it reads each time the window comes to the front, and `Preferences` (in `UserDefaults`) for the app's own, the theme and the send key.

- The server's settings are in Swift as well as in the protocol. For a new one, change `Settings` in `packages/protocol` and `Tests/HiramakeCoreTests/Fixtures/settings.json`, then `ServerSettings.swift`, `SettingsChange.swift` and the list in `ProtocolTests.swift`. `test/protocol.test.ts` and `ProtocolTests.swift` fail where the two sides differ, also in the providers, the permission modes, the effort levels and the git actions.
- Give a new setting words for the search in `SettingsCategory.swift`, and a new category an icon and a color in `SettingsSidebar.swift`.
- The controls are the system's; build rows from `SettingToggle`, `SettingRow` and `SettingHeading` (`SettingsParts.swift`). The colors are Flexoki's: `tx` for text, `tx2` for descriptions, `bl` for what is on. A grouped `Form` draws its cards itself, as a veil over the page's color, and takes no other color for them.
- There is no button that saves. A control saves at once (`SettingsStore.save`). What is typed in saves when the field loses the focus, the page or the window goes away, or the app quits, never while it is half typed: keep it in `SettingsStore` until then, as `typedCommands` does. Pick a folder with a menu and the system's dialog rather than a field for its path.
- An error is never at the top of the page: what was not saved is in an alert (`saveError`), and what could not be read has a `Notice` in its place.
- `Flexoki.swift` is written by `flexoki.ts` from the UI's `theme.css`, on each build. Change a color there, not here.

# The build

- `swift.ts` tells the linker which SDK the app is built with. Without it the system draws the windows and controls as macOS 14 did.
- Logos are the brands' own files, copied into the app by `logos.ts`. `NSImage` leaves out the blur in Antigravity's SVG, so that one is a PNG in `Resources`.
