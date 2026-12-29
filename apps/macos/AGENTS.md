# The window

`Sources/hiramake/Window` has the window with the page in a native frame: the sidebar (`SidebarView.swift`) and the toolbar (`WindowToolbar.swift`), which has the tabs (`ToolbarView.swift`, `PaneTabs.swift`, `TabStrip.swift`), the git button (`GitButtonView.swift`), and the button for the run commands. The page keeps the state of all of it; the chat, the diffs, the files and the terminals are its own. Over the page lie the tabs of the lower panes (`PaneBars.swift`), over them the composers (below), and over those what shows a tab that is dragged (`TabDragMarks.swift`).

- `WindowFrame` (`HiramakeCore`) is what the frame shows. The page posts each part as JSON to the message handler `frame`, and an action goes back as the event `hiramake-window-action` on the page's window (`PageWindow.swift`, and `lib/windowParts.ts` in `apps/web`). `perform` also shows at once what an action only picks or moves, and the page then tells the same.
- The parts and actions are in `packages/protocol/src/window.ts` and in `WindowParts.swift`. For a new one, change both and `Fixtures/window.json`; `test/window.test.ts` and `WindowFrameTests.swift` fail where the sides differ.
- `WindowSplit` lays the page under the sidebar and the toolbar, as large as the window, so the page is not resized when the sidebar opens. The page is told the sidebar's width and how long it takes to get there, and moves along in CSS. Keep the curve in `toggleSidebar` in step with `App.ts`.
- The shown worktree's tabs are in panes, which the page lays out and tells of one by one (`PaneState`, by the pane's id) with where each is (`PanePlace`). `PaneTabs` draws a pane's tabs: in the toolbar, right above the pane, while it begins at the page's top (`ToolbarView`, which goes by the page's places for all but the bar's two ends), and else in the room the pane keeps at its own top (`PaneBars`, `PaneState.headHeight`). `PaneBarsHost` lies over the whole page as `ComposerHost` does, and takes the pointer only where those tabs are.
- A tab is dragged along its strip into another order, and out of it to another pane (`TabStrip.swift`). Outside, `TabDrag` has where it would land, by `PaneDrop` (`HiramakeCore`): among the tabs of the pane under the pointer, or near one of its edges in that half, as a pane of its own. `TabDragMarks` marks that place and draws the tab at the pointer, in a layer of its own over the composers, which would otherwise hide them. The page hears of it only on the drop (`dropTab`, told to the pane it lands on). The pointer's place comes from the gesture, in the window of the strip's own hosting view (`HostSpace`): in full screen the toolbar is in another window than the page.
- The page is also told whether the window is in front (`data-in-front`, the same as `MainWindow.isInFront`), as only then has the user read the thread it shows.
- The toolbar's ground is the page, which is told its height and keeps clear of it (`--toolbar-height`). What goes on from the page into the toolbar, as the lines between the panes, is the page's to draw: the app's and the page's own never move in the same frame. In full screen the system moves the toolbar to a window of its own with a gray ground, which `FullScreenBar` takes away. Only while the menu bar pushes the toolbar down over the page does it have a ground, in the page's color.
- What moves for as long as a turn runs is moved by Core Animation: the ring around the stop button (`LoopingShape`), and the "h" of a running thread, a worktree at work and a git action under way (`LoadingIcon`), which is the page's own (`LoadingIcon.ts`). So is the slit that goes through a title in the sidebar and the tabs while a model makes another (`NameText`, and `NameText.ts` in the page). What stands still is told by its mark: yellow asks something of the user, a question mark for an answer (`WaitingIcon`) and a dot for a thread that is unread, and a red dot is for what failed (`StatusDot`), as the turn of an unread thread. A worktree's pull request has GitHub's colors, and beside it a red cross once CI has failed (`PullRequestIcon` and `ChecksFailedIcon` in `SidebarView.swift`). SwiftUI's own endless animations (`repeatForever`, `symbolEffect`) draw 60 frames a second on the main thread, also with the window closed.
- Use the system's controls and glass for the toolbar, and Flexoki only where color says something: running, waiting, unread, failed, lines added and deleted.
- The sidebar is the system's only as a pane: it folds, resizes and keeps its width. What is in it has the look of the page, not of a system list: the ground `side`, a row under the pointer `side2` and the picked one `side3`, and the sizes of the page's own rows (`SidebarRow`, 32 points high with text of 13). A row gets only its own state (`SidebarRows.swift`, in `HiramakeCore`) and is drawn again only when that changes.
- Icons are the page's own everywhere, also in the toolbar, the menus and the settings, never the system's symbols. `PageIcon.swift` names those the app shows, and `pageIcons.ts` copies them into it. Give a toolbar or a `Label` one with `icon:` in place of `systemImage:`. What a control of the system's draws by itself, as the search field's glass, stays.

# The composer

`Sources/hiramake/Composer` is the card a message is written in, for a new thread and for a reply. `ComposerHost` lies over the whole page and takes the pointer only where a card, its menu, the usage below it and an enlarged image are. Each pane can show a composer, so there is a `ComposerModel` for each, by its tab's id, and `Composers` has what they share and keeps the models of the tabs that are behind another. The page keeps the draft and sends it; what it knows and does is in `apps/web/AGENTS.md` (`The composer`).

- A click on an attached image shows it over the thread's pane (`EnlargedImage`), as the page does with one in the timeline (`AttachedImage.ts`). The page tells where the pane is (`ComposerPlace.pane`).
- The page tells the card's place (`ComposerPlace`), and gets its height, in a variable of its own for each composer (`PageWindow.setComposerHeight`, `composerRoom.ts` in the page); `--composer-height` is that of the highest. While the page still has to make room, `ComposerPlace.frame` already has the card where it will be: a reply keeps its bottom, a new thread's its middle.
- `PromptTextView` is an `NSTextView` with TextKit 1, whose attachment cells draw a file, a skill or a model as a chip (`MentionChip`). A chip is one character there; `PromptText` (`HiramakeCore`) turns the message into text and chips and back, in the forms the server reads. Each tab has a text box of its own, made from the page's draft when the tab is shown, so undo does not go back further than that.
- A passage that is commented on in the page, of a reply, a tool or a diff, comes in the draft's text as a Markdown quote. Those in `draft.quotes` are chips too, and any other quote is the user's own text. Once one is added the text box takes the keyboard, and when `draft.submits` goes up the message is sent as with the send key. The page may ask for that before the composer is shown, so `WindowFrame.takeSubmit` keeps what was already done, not the text box.
- Every change goes to the page at once, with a number (`edit`). The page's text is taken only when it has the last number, or typing would be undone by its own echo.
- Keys go to the input method first while its text is marked, then to the menu, then to the send key. The user's own shortcuts come before all of these (`Shortcuts`, below). What a script of the page focuses, such as a terminal, asks for the keyboard with the message handler `keyboard`. A text box that takes the keyboard tells the page that the user is in its pane (`focusPane`), and the text box of the tab that is shown next in that pane goes on with the keyboard (`passKeyboard`).
- While a turn runs, the send key does what is set for it (`Preferences.followUp`: steer, or queue), and Tab the other, but only with something to send; else Tab goes to the next control. `FollowUpTab` tells so on the card's edge, in the room the card has from the page, so what opens at the card's top goes by `tabHeight`.
- `PromptCompletion` is the menu for `@` and `/`. After `@` it has the threads to refer to, which the server finds (`/threads/search`), then the models that work can be handed to (`mentionable` of the composer's state), then the files. A chip for one goes by its name, and the message has `@model:<provider>/<id>` for it (`formatModelMention` in `packages/protocol`). One for a thread goes by its title, for `@thread:<id>`; the state's `threads` has the titles of those that the draft names. A quote that starts with such a mention is a reply that was forwarded from that thread (`.reply`), and its chip says which. When the page adds a quote, the text box takes the keyboard (`takeQuote`), also in a tab that has just opened. A chip is without a color, as magenta is for skills. `FileUploads` hands files to the server; both use `ServerClient`. For the skills an agent has to start, so the server keeps them (`ProviderService`): the menu shows those at once, and in their place those of now when they have been read. Don't keep them here too, or they get older than the server allows. The message's files are only ids to the page, so their images are kept here.
- Copies, cuts and drags carry the text a chip stands for, and what is pasted is always plain. `PasteboardFiles` tells a pasted file from text that an app also offers a picture of.
- Colors and sizes are the page's (Flexoki, its icons), as in the sidebar.

# The menu of a model

Wherever a model is picked, in the composer and in the settings, it is with `ModelPicker` (`Sources/hiramake/ModelPicker`): a ghost button with the provider's logo, the model and its effort (`Opus 5.6 High`), without the provider's name. A press opens its menu, which has a row each for the provider, set off by a line, the model and the effort. The choices of a row are beside it while the pointer is on it. Another row opens at once, but not while the pointer is on its way to the choices. The menu is glass tinted with Flexoki.

- `ModelMenu` (`HiramakeCore`) is what there is to pick from. The composer's comes from the page (`ComposerState.modelMenu`), those of the settings from `SettingsStore` (`menu(for:)`, `defaultsMenu(of:)`). A default has the name of the model it stands for (`resolved`), and goes by that where it is picked.
- `ModelPicking` (`HiramakeCore`) is the open one: its rows, what is highlighted, and what the pointer and the keys do. A row for the provider is there only with more than one to pick from, so not in a thread. `ModelMenuLayout` has the cards' places, by which both the views and the pointer go.
- `ModelPickerPopup` opens it. A provider leaves it open, to pick its model next.
- `Sources/hiramake/GlassMenu` has what all such menus share, for any other that is to look the same: `MenuPopup` is the panel, which has the keyboard and stays until something is picked or another place is clicked, `PopupAnchor` its button, `GhostPopupButton` the ghost button, and `glassCard`, `menuText`, `MenuRow` and `MenuDivider` the look. The composer's menu for `@` and `/` (`PromptMenu`) has that look too.
- `ListMenu` is one with a single list, with a check mark at what is picked. `ListMenuLayout` (`HiramakeCore`) has its place (`Placement`) and its rows, which are higher for a thread. The git button's lists all that can be done, first what the button itself does, which is the marked one; a pick does it at once. `OptionPicker` picks an option with it, in place of the system's `Picker`, which has other colors.
- What can be done from a menu is a `MenuAction`, in groups with a line between them: `opens` is for the button that opens it (the "+" of a tab bar), `contextMenu` for a secondary click (the sidebar's rows), where it opens at the pointer. Don't use the system's `Menu` and `contextMenu` in the windows. What can't be done now is shown dimmed and is passed over.
- `PageMenu` (`Window/`) shows the menus of the page's buttons as a `ListMenu`, one at a time. The page tells what is in it and where the button was as it opened (`MenuState`), and the app what is picked (`pickMenuItem`) or that it was closed (`closeMenu`). After either, `WindowFrame` leaves out what the page still tells of it, as it does with a git prompt. A press on the button only closes the menu: the page does not get it, or the click would open the menu again.

# The prompt of a git action

`GitPromptPopover` (`Window/`) shows the prompt of a git action in the timeline, at the button in the page that opened it. The page tells the text and where the button is while it is open (`GitPromptState`), and the app tells when it was closed (`closeGitPrompt`).

- It opens with a press, not under the pointer, and stays until another place or the button is clicked.
- It is an `InstantPopover`, but not a `transient` one: AppKit keeps the press on the button from the page then. So it watches for clicks, Esc and the app losing the front itself.
- It never takes the keyboard by opening: the user may be writing.
- After a close `WindowFrame` leaves out what the page still tells of that prompt, until it has heard of it.

# Comments on the page

`CommentPopovers` (`Window/`) shows the form for a comment on a passage of the page, below the passage's end. The page finds the passage, highlights it and tells where it ends (`CommentFormState`); the form (`CommentForm.swift`) has the comment until it is added or sent (`submitComment`). It can be sent only while nothing is in the composer (`canSend`), and otherwise has neither the button nor the key for it.

- There can be one in the timeline and one beside it, so they go by their ids. Only the page closes one: the app asks for it (`closeCommentForm`) and waits until the form is gone from `WindowFrame.commentForms`.
- It takes the keyboard as it opens, and gives it back to the window. The keys are `CommentTextView`'s, not shortcuts of the buttons, as the input method comes first while its text is marked.
- What is written is not lost to a press elsewhere, nor to another app coming to the front: only an empty form closes by a press.

# Usage

In the line below the composer, at its end, is what is used of the 5 hours and the week of the user's plan with the agent that is written to (`Composer/UsageLine.swift`). A press shows every limit and in how long it starts over (`3時間20分後`). That is an `instantPopover`, since the system's own takes half a second to open and to close. An agent that is not installed, not signed in or without limits has nothing there.

- The app draws it, as nothing of the page can be over the card and there is no room to open below it. The page keeps as much clear at the end of the line as the app says of that composer (`PageWindow.setUsageWidth`, `ThreadFooter`). Without much room only the numbers are shown.
- `UsageStore` (`HiramakeCore/Usage.swift`) asks `GET /providers/:provider/usage` only for the agents of the composers that are shown, when they change, when the window comes to the front, each minute while it is there, and when the number of running threads changes while it is there. It may ask as often as it likes: `UsageService` (`apps/server/src/providers`) decides when an agent is asked again, backs off while reads keep failing, and keeps the last values when that fails.
- Claude's come from the Agent SDK without a prompt, reusing an open session when one is running and otherwise starting a probe, by a function the SDK calls experimental, so what it returns is read with a schema (`claudeUsage.ts`). Antigravity's come from `agy usage --json` (`antigravityUsage.ts`). Never take the token of `agy` to ask Google directly: its terms forbid that.
- By `Preferences.usageDisplay` the numbers and the bars tell what is used or what is left. The line has only the number; the popover and VoiceOver say 「残り」 with what is left.
- Where the thread is to stop before the plan is used up (`ComposerState.usageLines`) is a mark on the bar of that window, and in words in the popover and for VoiceOver.
- While a thread is watched for that, `UsageService` reads anew as soon as an agent may be asked again (`watched`), also while the turn runs.
- It has a color only from 75% used (`or`) and 90% (`re`), whichever of the two is shown.
- The messages are in Swift too, held to the protocol by `Fixtures/usage.json` in the same way as the settings.

# Context

Left of the model in the composer is a ring with how much of the agent's context the thread takes (`Composer/ContextRing.swift`), for a thread whose agent has told it. A press shows what takes it, with a button that has the conversation compacted.

- It is a ring and not a bar, and not in the line below the card, so that it is not taken for the plan's usage: the one is the thread's, the other the user's. `Preferences.usageDisplay` is only for the plan.
- 100% is where Claude compacts the conversation by itself, not what the model takes. Antigravity does not say when it does, so there it is what the model takes (`autoCompact` is null).
- The number is there from 75%, and a color from 90%: `or`, and `re` only if the conversation is not compacted by itself. A thread goes on after it was.
- It comes with the composer's state (`ComposerState.context`), from the thread's last `ContextUpdated`, so it is there without an agent running. The parts are in shades of the text's color.
- Claude's is asked of the Agent SDK after each of its answers (`getContextUsage`, in `summary`: the details would be counted by requests to the API), and Antigravity's comes over ACP (`usage_update`), without parts.

# Onboarding

On the first launch `OnboardingWindow` (`Sources/hiramake/Onboarding`) has the user set the theme, the notifications and a first project. Each step that is done folds a strip of paper once, and after the third it is the "h" of the app's icon. It is shown until `Preferences.hasOnboarded`, which closing it sets too, and again with 「初期設定…」 in the app's menu.

- It is native, so it is there while the server and the page still start. `AppDelegate` loads the page behind it (`MainWindow.load`) and shows the main window only at its end. Whatever would open the main window brings the onboarding to the front until then.
- `Onboarding` (`HiramakeCore`) has the step and adds the project. All else is a setting with a value, so any step can be passed over. Whether an agent can be used comes from `SettingsStore.catalogs`, asked for as soon as the server runs, and again when the user comes back to the window.
- The system's question for notifications comes when the second step is left, not over the window as it opens. Don't ask for it elsewhere while the onboarding is open.
- `PaperStrip` (`HiramakeCore`) has the strip's places for any moment of the folds, in the icon's own measures, and `PaperStripView` draws them. `PaperStage` moves it, one movement after the other, however fast the user goes on. The colors are the icon's, in both themes. `PaperTile` is drawn over all of the window, above the steps, so it must let clicks through.
- At the end the "h" flies to the menu bar (`IconFlight`), and a hint there says that the app stays (`StatusMenu.showHint`). Without room for the icon in the menu bar, or on another screen, it does not fly.
- With the system's 「視差効果を減らす」 nothing moves (`PaperStage.isStill`): each step just shows the strip as folded.
- The errors of adding a project are in Swift too (`ProjectError`), held to the protocol by `Fixtures/projectErrors.json`, with the words of the page (`Commands.ts`). The dialogs are those of `HostService.ts` and `Commands.ts`: change both together.

# Settings window

`Sources/hiramake/Settings` is the settings window in SwiftUI, a page for each `SettingsCategory`. What it shows and changes is in `HiramakeCore`: `SettingsStore` for the server's settings, which it reads each time the window comes to the front, and `Preferences` (in `UserDefaults`) for the app's own: the theme, how the usage is told, the send key, the shortcuts and the notifications.

- The server's settings are in Swift as well as in the protocol. For a new one, change `Settings` in `packages/protocol` and `Tests/HiramakeCoreTests/Fixtures/settings.json`, then `ServerSettings.swift`, `SettingsChange.swift` and the list in `ProtocolTests.swift`. `test/protocol.test.ts` and `ProtocolTests.swift` fail where the two sides differ, also in the providers, the permission modes and the effort levels.
- Give a new setting words for the search in `SettingsCategory.swift`, and a new category an icon and a color in `SettingsSidebar.swift`.
- The controls are the system's, but for what is picked from a menu: use `OptionPicker` (or `ModelPicker`), never a `Picker`. Build rows from `SettingToggle`, `SettingRow` and `SettingHeading` (`SettingsParts.swift`). The colors are Flexoki's: `tx` for text, `tx2` for descriptions, `cy` for what is on. A grouped `Form` draws its cards itself, as a veil over the page's color, and takes no other color for them.
- There is no button that saves. A control saves at once (`SettingsStore.save`). What is typed in saves when the field loses the focus, the page or the window goes away, or the app quits, never while it is half typed: keep it in `SettingsStore` until then, as `typedCommands` and `typedPrompts` do, and have `saveTyped` save it. Pick a folder with a menu and the system's dialog rather than a field for its path.
- The page 「プロンプト」 lists what is sent to agents (`Prompt`), each of which opens on a page of its own (`SettingsNavigation.Place.prompt`). A prompt follows the app's language until the user picks one, and becomes `custom` with the first edit (`PromptSetting`). Its parts, their order and its variables are defined in `PromptLayouts` (`packages/protocol`) and `Prompts.swift`, which `test/protocol.test.ts` and `ProtocolTests.swift` keep in step. The built-in texts are in `packages/i18n/locales/<lang>/prompts`, and come into the app as the generated `BuiltInPrompts.swift`. Parts of which only one is sent share a card, and need a title and a description in `PromptSituation`.
- The page 「MCP」 lets other apps use hiramake (`McpSettings.swift`): a row for each that is installed, which connects or disconnects at once, the command for any other, and the mode of the threads they start. The connections are not settings of the server's but in the other apps' files (`McpConnections.ts` in `apps/server/src/cli`), so they have requests of their own (`/mcp-connections`), and what fails is told below the app's row. In `bun run dev` they too are changed in the user's real files, under the name `hiramake-dev`.
- An error is never at the top of the page: what was not saved is in an alert (`saveError`), and what could not be read has a `Notice` in its place.
- `Flexoki.swift` (the main window uses it too) is written by `flexoki.ts` from the UI's `theme.css`, on each build. Change a color there, not here.

# Resources window

`Sources/hiramake/Resources` is the window with what hiramake uses of the machine: the CPU (100% is one core) and the memory, as the Activity Monitor tells it, of all worktrees, their tabs and the processes in each. The button beside the settings' in the sidebar's footer opens it.

- It is measured only while the window is open: `ResourceStore` (`HiramakeCore`) reads `GET /host/resources` every two seconds from `open` to `close`, and the server measures nothing by itself (`ResourceMonitor.ts` in `apps/server/src/host`). So the charts start empty, keep five minutes, and are gone once the window closes.
- `ResourceTree` makes the rows out of what the server tells: worktrees, tabs, and processes under the one that started them. The last group is hiramake's own: the app, the server and what WebKit runs for the page. The names of the worktrees and threads come along with the processes (`resourceNames.ts`), as the page has no part in this window.
- While the pointer is on the list its order stays (`holdsOrder`), or a row would move away from under a click on its stop button.
- What is stopped is told by a `ResourceTarget` (`POST /host/resources/stop`): a thread's agent, a terminal, or processes, by their pid and start, as a pid may be used again. The server first ends the session or the terminal, then what is left with SIGTERM and at last SIGKILL, and never touches hiramake's own. The window always asks before.
- The server tells whose a process is (`processOwners.ts`): by the terminal's shell or the `hrmk` token its agent was started with, else by what started it, else by the folder it runs in, which is 「その他のプロセス」. What outlives its parent is found by the app that the system holds responsible for it. In `bun run dev` that is the terminal it was typed in, so WebKit's processes are missing there, and so is what was left behind without a readable token.
- The messages are in Swift too (`Resources.swift`), held to the protocol by `Fixtures/resources.json` in the same way as the settings.

# Shortcuts

The shortcuts of the main window are the app's own `Preferences.shortcuts`, set on the page 「ショートカット」. The page (`apps/web`) has none that act on the window.

- `ShortcutCommand` (`HiramakeCore`) is what can have one, with its title and its standard shortcuts. For a new command, give it a place in `groups`, a menu item in `MainMenu.swift`, and what it does in `WindowFrame.action(for:)`, or in `MainWindow.run` if the page has no part in it. A `WindowAction` that is new also needs the protocol.
- `toggleRun` starts or stops the project's only run command. With several it opens the menu of the toolbar's button (`WindowToolbar.toggleRun`), as the button does.
- `MainWindow` takes the keys before the page and the composer do (`takesShortcut`), or a terminal would get them. It goes by all shortcuts of a command, the menu shows only the first. Only the input method comes before, while its text is marked.
- Only what differs from the standard is kept, so a new standard reaches everyone who has not changed that command.
- A shortcut has ⌘ or ⌃, or is a function key. It is kept by what the key types without Shift. `KeyPress.matches` also takes what it types with Shift, as ⌃` is ⌃⇧@ on a Japanese keyboard.
- The commands that act on a tab are for the pane the user is in (`WindowFrame.focusedPane`): where they last pressed, typed or picked a tab, which the page keeps (`focused` of `PaneState`) and the app tells of its own part (`focusPane`). ⌘W closes that pane's shown tab, and the window when the worktree has only one tab, as it does a window without tabs (`AppDelegate.runCommand`).
- `ShortcutRecorder` takes the next key in the settings. It refuses one that another command has, or a fixed menu item (`MainMenu.fixedTitle`), and says which.
- A tip that names a shortcut gets it from `Shortcuts.tip`, never in its text.

# Notifications

The app tells the user of a thread that asks for something, and of a turn that ends or fails, while they don't look at its window. The number of threads that wait is by the icon in the menu bar, and its menu lists them.

- The server works out what there is to tell (`notifications.ts` in `apps/server/src/providers`) and streams it over `GET /notifications`: all the `WaitingThreads` at first and whenever they change, a `ThreadNotice` of each thing that happens in one, and a `PullRequestNotice` once all the checks of a pull request have passed or one has failed (`PullRequestService.ts` in `apps/server/src/git`). The app never reads `/events`. The messages are in Swift too (`Notifications.swift`), held to the protocol by `Fixtures/notifications.json` in the same way as the settings.
- `NotificationFeed` (`HiramakeCore`) follows the stream and decides, by the `Preferences` and whether the window is in front, what is shown. `UserNotifications.swift` shows it. A thread or a pull request (`NoticeSubject`) has one notification at a time, and a request is taken back once it is answered.
- Each kind of notice has a switch and a sound of its own (`NoticeSetting`, on the page 「通知」). The sounds to pick from are the files in the system's folder and in the user's `~/Library/Sounds`. The system plays them, so that Focus and its own settings for the app apply; the app itself plays one only when its play button is pressed. The file of the default one is found by its name in a private framework (`NoticeSound.standardFile`); without it only the button is off. A new kind (`NoticeKind`) needs a label, a description in `NotificationSettings.swift` and a place in the fixture.
- A thread picked in a notification or in the menu goes to the page as `data-open-thread` on its root, and a pull request as `data-open-pull-request` with the path of its worktree (`MainWindow.open`). The page takes them from there once it has the workspace (`ThreadsToOpen.ts` and `PullRequestsToOpen.ts` in `apps/web`), also when the notification has only just launched the app.
- The system refuses an app that is not signed as a bundle (`UNErrorDomain` 1), so `dev.ts` signs its own as well.

# Links and starting in the background

- `hiramake://thread/<id>` opens a thread, as a notification does (`NoticeSubject(link:)`). Other apps get such links from `hrmk mcp`. The app of `bun run dev` has `hiramake-dev://`, which `dev.ts` puts in its `Info.plist` and `main.ts` tells `hrmk`.
- With `--background`, as `hrmk mcp` starts the app, the server runs and no window opens until the user asks for one. The script `hrmk` in the app names the app to open (`HRMK_APP`, `build.ts`).

# The build

- `swift.ts` tells the linker which SDK the app is built with. Without it the system draws the windows and controls as the oldest macOS the app runs on (26) did.
- Logos are the brands' own files, copied into the app by `logos.ts`. `NSImage` leaves out the blur in Antigravity's SVG, so that one is a PNG in `Resources`.
- App icons (`Resources/AppIcon.icon` for release, `Resources/AppIconDev.icon` for `bun run dev`) are compiled with `actool` into `Assets.car` and `.icns` by `icon.ts`, which also copies the menu bar template SVGs (`menubar*.svg`).
