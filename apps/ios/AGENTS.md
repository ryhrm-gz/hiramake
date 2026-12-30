# Layout

`App/` is the app for the iPhone, in SwiftUI. It does what the Mac's app does, with the server on the user's Mac.

- `HiramakeApp.swift`, `AppModel.swift` (the Mac the phone is paired with, the way there, and what is shown of it) and `RootView.swift`.
- `Pairing/`: the QR scanner, and what is shown while there is no Mac or it does not answer. `Connection/`: the paired Mac (its token is in the keychain), the `Tunnel` and the notifications.
- `Page/`: the web view with the Mac's page. `Home/`: what the sidebar is on the Mac. `Workspace/`: what is around the page and over it. `Composer/`, `Settings/`, `Kit/` (shared parts).
- `HiramakeCore` (`packages/swift`) has everything without a screen that both apps share: the server's API, the state of the window's parts, the shared WKWebView bridge (`PageBridge`), the strings, the settings' store. Put there what both apps need, and its tests.
- `Kit/Flexoki.swift` and the images in `Assets.xcassets` are written by `bun run assets` (`assets.ts`), from `@hiramake/design` (`packages/design`). Run it after a change to these or to the names in `Kit/PageIcon.swift`; `test/assets.test.ts` fails otherwise.
- The strings are in `packages/i18n/locales/<lang>/swift.json` (iPhone-only keys under `phone.*`) and `common.json`. Those of the system's questions are in `App/<lang>.lproj/InfoPlist.strings`.

# Building

Open `Hiramake.xcodeproj` in Xcode, or run it in a simulator:

`xcodebuild -project apps/ios/Hiramake.xcodeproj -scheme hiramake -destination 'generic/platform=iOS Simulator' build`

- The team to sign with goes into `Config/Local.xcconfig`, which is not in the repository (see `Base.xcconfig`).
- The debug build is an app of its own, 「hiramake」 with the badge DEV, and opens the links of `bun run dev` (`hiramake-dev://`). The released one opens those of the released Mac app (`hiramake://`).
- Code is the main actor's unless it says otherwise (`SWIFT_DEFAULT_ACTOR_ISOLATION`). A closure that the system calls on a thread of its own, such as the one of a dynamic `UIColor`, has to be `@Sendable`, or the app ends there: SwiftUI also draws off the main thread.

# The way to the Mac

- The server has a second port for phones (`apps/server/src/mobile`), the main one and 10 more, over TLS, and only while the user has 「モバイルアクセス」 on. The pairing link has the Mac's addresses, the hash of its certificate and a code for one use, for ten minutes. The phone gets a token of its own for the code, which the user can take back on the Mac (`MobileAccess.ts`).
- `Tunnel` listens on the phone itself (`HIRAMAKE_PORT` of the configuration) and passes everything on to the Mac. So the page has the same origin, and its `localStorage`, wherever the Mac is found. It takes no other certificate than the one in the link. Nothing in the app talks to the Mac but through it.
- The last address that answered is tried first, and the others soon after: the local network, then Tailscale. `GET /device/host` tells the phone of new ones.
- The page logs in as in the Mac's window, with a code (`Session.ts`).
- When the token is refused, `AppModel` shows that the phone was unpaired. When the Mac does not answer, it goes on trying.

# The page

- The page is the Mac's, also the chat, the diffs, the files and the terminals, which are not to be made in Swift. The app marks it with `data-device="phone"` before it loads (`Page.swift`, `onPhone()` in the page), and the page then has one pane. See `On a phone` in `apps/web/AGENTS.md`.
- What the page tells of the window's parts, and the actions, are as in `apps/macos/AGENTS.md` (`WindowFrame`). A new part has to be shown here too: `WorkspaceView` has the bar, the git menu and the "+", `TabsSheet` the tabs, `PagePopovers` the menus and the prompts, `CommentSheet` and `ProjectSheet` the forms, and `HomeView` the sidebar.
- The page is never taken away while a Mac is connected. `RootView` moves it out of view behind the home screen.
- The composer lies over the page as on the Mac, and the page makes room for it. With the keyboard open the web view gets smaller, not the scroll view in it moved.
- What needs a dialog of the Mac's, as picking a folder, is done with `FolderBrowser` over `GET /host/folders`. Opening the editor or an external terminal on the Mac is left out.

# Notifications

- While the app is in front, the Mac tells it over `/events`. Otherwise `MobilePush.ts` pushes over Apple's service, once the user has been away from the Mac for as long as is set there. It needs the user's own key (`.p8`), which the settings of the Mac's app take.
- What was answered by the time is not pushed. What was pushed already stays on the phone until the app is in front again.

# Look

- As in `apps/web/AGENTS.md`: Flexoki, the page's own icons and never the system's symbols, one filled action per screen, and no words that are not needed. Sheets, menus, lists and switches are the system's.
- Give rows and buttons that stand alone 44 points to press, and a button without words an accessibility label.
