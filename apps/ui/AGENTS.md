# Layout

`src/` is the page the server serves, organized by layer and feature. `workbench/` is a page for development that shows its components, and `test/` has the tests (`test/components/` those that render). What `rsbuild build` makes goes to `dist/app`.

- `index.ts` and `global.d.ts`: the page's entrypoint, which logs in and mounts the app, and ambient types.
- `styles/`: the Tailwind entry and base styles (`global.css`) and the theme (`theme.css`).
- `services/`: Effect services (`Session`, `ServerConnection`, `HiramakeClient`, `HiramakeEvents`, `EventFeed`, `Commands`, `*Queries`).
- `state/`: what views read from the workspace (`WorkspaceState.ts`; the state itself and `applyStoredEvent` are in `@hiramake/protocol`, shared with the server) and its live projection (`LiveWorkspace`), one thread's timeline (`Timeline`) and its live projection (`LiveThread`), the key that sends a message (`SendKey`, which the app's settings pick), the tabs open in each worktree (`OpenTabs`, kept in `localStorage` by `services/OpenTabsStore.ts`), and how the app is laid out (`Layout`, by `services/LayoutStore.ts`).
- `parsers/`: pure text/payload parsers (`DiffParser`, `ToolCallParser`, `SvgParser`, and `CodeHighlighter`, which turns code into lines of scoped tokens with `lowlight`).
- `components/`: UI components grouped by feature (`app/`, `thread/`, `files/`, `git/`, `code/`, `terminal/`, `icon/`, `kit/`), with co-located `.cases.ts`. A feature's non-component files sit in its `lib/`. `kit/` holds the app's styled wrappers around `effect/ui/kit`, and `kit/lib/styles.ts` the class strings features share.
- `fixtures/`: fake Command/Query Layers and state builders for workbench cases and tests.

# The server and its token

The UI is a page that the server also serves (`apps/server/src/http/UiFiles.ts`). The app shows it in its window, a `WKWebView` (`MainWindow.swift` in `apps/macos`), in development too. There is no way to log in from a browser. Only the workbench is a page in the browser, so components must work in both.

- The menu bar app (`apps/macos`) runs the server as its child (`ManagedStart.ts` on the server, `ServerProcess.swift` in the app). It gives it a new random token on stdin, and the server ends when stdin closes. So quitting the app stops the agents, after a question if any runs (`GET /threads/running`).
- The port is always 4100 (4101 in development; `HIRAMAKE_PORT` changes it), as `localStorage` is kept by the port. It also keeps a second server off the same database.
- A page gets the token for a one-time code (`LoginApi`, `LoginCodes.ts`): the app asks for a code and loads `/#code=…`, and `services/Session.ts` trades it for the token, takes it out of the address, and keeps the token in `localStorage` for reloads.
- A restarted server has a new token. A 401 forgets the old one and loads the page again (`refused` in `ServerConnection`), which then shows `LoggedOut` until it gets a new code. The app loads one by itself when it has started its server again (`followLogins`).
- `bun run dev` in the repository's root (`apps/macos/dev.ts`) builds the app from the sources and runs it with the Rsbuild dev server (http://localhost:3000, the `HIRAMAKE_UI_URL` the server lets in and names to the app as the page to show). New styles are swapped in; any other change to the UI loads the page again. The server runs with `bun --watch` and restarts with each change, which ends its threads. The token stays the same (`HIRAMAKE_TOKEN`; see `ManagedStart.ts`), so the page stays logged in; the server takes it out of its environment, so that agents and terminals don't inherit it. The page can be inspected from Safari's Develop menu.
- Every request needs the token (`apps/server/src/http/RequestGuard.ts`), but for the UI's files and `POST /login`, and an `Origin` and a `Host` of ours on every route: any page in the user's browser can reach the port too, and whoever gets through can run commands. `HiramakeClient` sends it as a bearer token.
- Never put the token into a URL or a log. Where only a URL can be given (a WebSocket, an `<img>`), sign the path with `signedSocketUrl` or `signedUrl` (`services/ServerConnection.ts`), for as short a time as will do.
- The page may load nothing from elsewhere, and no other page may frame it (the Content-Security-Policy in `UiFiles.ts`): with the token in it, a foreign script could do whatever the user can.
- What a page cannot do itself, the server does on its machine (`HostApi`, `HostService.ts`): showing the dialog to pick a folder, and opening a folder in the editor or a terminal.
- `/events` is a stream of Server-Sent Events, read with `fetch`, so it carries the token like any request and a refusal has its status. Only terminals, which also send, use a WebSocket. A stream counts against WebKit's limit of six connections to one host, so keep to this one.
- What a browser does by itself, the app has to do for its web view (`MainWindow.swift`): links and `window.open` go to the user's browser (`LinkTarget.swift`), `confirm()` and picking files show the system's dialogs, and the shortcuts for editing come from `MainMenu.swift`. A page that uses another such feature (`alert()`, `prompt()`, downloads) needs it added there. Notifications are the app's own (see `apps/macos/AGENTS.md`).
- In the app the title bar is the page's (`titlebar` in `global.css`). `TitleBar.swift` puts the window's buttons over its start, for which `data-window-buttons` on the root sets `--titlebar-inset-start`, and drags the window by whatever of it is no control (`button`, `input`, `select`, `a`, a tab, a menu or a popover). Keep its height in step with `--titlebar-height`.

# Live data

- `LiveWorkspace` holds the app's only `/events` connection. Each connection starts with a `Snapshot` of the projects, worktrees, threads and settings, which replaces what there was, and `applyStoredEvent` takes in every event after it. There is nothing in it of what was said and done in a thread; a `ThreadState` has its `title`, status and pending approvals.
- Projects, worktrees and threads refer to each other by id, and the maps in `WorkspaceState` are by id; the app's Model and the server's API name a folder by its path. Go from a path to its entry with `findWorktree`, and from a thread with `worktreeOf`, never by comparing its `cwd`. A removed project or worktree stays in the maps with `removed`, for its threads, so list them with `orderedProjects` and `worktreesForProject`.
- `LiveThread` is one thread's timeline. `ThreadTimeline` queries it, so it is loaded (`GET /threads/:threadId/events`) when the thread is first shown and dropped a few minutes after it is last shown. New events reach it from `LiveWorkspace` through `EventFeed`.
- A tool output over 8,192 characters is only a preview in the timeline: `ToolCallItem.output` is its start and `cut` the rest. `CutToolOutput` loads what the server kept of it (`GET /tool-outputs/:seq`, at most about a million characters) through `FullToolOutput` when the user asks for it.
- `TimelineList` folds what the agent does between two messages (thoughts, tool calls, and all that its subagents do and say) into one line, an `ActivityGroup` (`timelineEntries` in `thread/lib/activity.ts`). Closed, it names the step it is on while its turn is at work in it, and afterwards what was done in all, how long it took and how many calls failed. Its steps are drawn only while it is open. A step added to it scrolls nothing. A new tool with an input of its own needs a verb in `toolVerb` and a count in `summarizeActivity`.
- A tool call in the timeline draws its input and output only while its fold is open (`toolCallOpen` in `TimelineItemView`'s Model): a long thread has hundreds of calls, and most are never opened.
- `LiveWorkspace` reads git again after what may have changed it (`gitChangeOf`): a tool that may write, in its thread's worktree, and the end of a turn, everywhere. A tool that only reads (`isReadOnlyTool`) changes nothing. What comes within `GIT_REFRESH_WINDOW` is read once, as each new read cancels the one still running.
- The server keeps each project's primary branch (the one `origin/HEAD` names) up to date with the remote's (`PrimaryBranchSync`) while the `pullPrimaryBranch` setting is on (it is by default; the switch is under 「Git 操作」): when it starts, every five minutes, and when the window gets the focus (`PullPrimaryBranches`), unless it did a moment ago. It fetches the remote without ever asking for a password, and fast-forwards the branch only where the remote's alone has moved on; one with commits of its own, or checked out in a folder with any uncommitted change or untracked file, stays as it is. A pull and `mergeIntoBase` take turns (`Git.fastForward`, `Git.merge`). When it changed anything, `/events` carries a `GitRefsUpdated`, which is not in the log and only reads git again everywhere.
- A new event type goes into `applyStoredEvent` if it changes what is listed or a thread's state, which the server runs too: a new field of the state also needs a column in `Database.ts`. If it shows in the timeline it goes into `applyToTimeline`.

# Settings

The settings are no part of the page: the app shows them in a window of its own, in SwiftUI (`apps/macos/Sources/hiramake/Settings`). It opens from the menu bar icon's menu, from the app's menu (⌘,) and from the sidebar (`OpenSettings` in `services/AppSettings.ts`, a `window.open` that the app takes in).

- The server's settings are changed there over the API and reach the page through `/events`, as any other state does.
- The theme, the send key and the notifications are the app's own (`Preferences.swift`). The theme is the window's appearance, which the page follows through `prefers-color-scheme`, so nothing in `src` picks one. The send key is `data-send-key` on the page's root (`PageSendKey.swift`), which `SendKeyChanges` reads and watches.
- The models may have been loaded anew there, so the page reads them again (`RefreshProviderModels`) when it gets the focus.
- For a new setting, see `apps/macos/AGENTS.md`.

# Threads opened from outside

The user picks a thread in a notification or in the menu bar, and the app names it as `data-open-thread` on the page's root. `ThreadsToOpen` (`services/ThreadsToOpen.ts`) takes it from there, and `App` opens its tab in its worktree (`PickedNotifiedThread`). Both this and the send key are read with `rootAttribute`.

# Layout kept for the next start

- `Layout` (`state/Layout.ts`) has what the app opens with again: whether the sidebar, the side panel and each worktree's terminal drawer are open, the side panel's tab and width, the drawer's height, and the collapsed projects. Its fields are part of `AppModel`. A handler in `App` that changes one also runs `saveLayout`; a drag saves once, when the edge is let go (`FinishedResizing`). What the pointer holds out (`sidebarPeeking`, `sidePanelPeeking`) is not saved.

# Sidebar

`app/SidebarDock.ts` places the sidebar (`app/Sidebar.ts`) at the window's left edge, with the button that opens and closes it.

- `AppModel` holds its state: `sidebarOpen`, and `sidebarPeeking` while the pointer holds the closed sidebar out over the main pane. It comes out at the left edge (`SidebarEdge`) and goes away when the pointer is elsewhere in the window (`SidebarBackdrop`) or the window loses focus, but stays when the pointer slips out of the window.
- It floats as a rounded card, 8px off the window's side and bottom, under the title bar, so the tabs stay in reach. The title bar strip over it (`SidebarDock`) is there only while it is docked.
- It is always mounted, and `invisible` while it is away. It slides like the side panel (`ease-smooth-out`, 400ms in and 350ms out): the dock's width and the frame's `translate` move together.
- Closed, the main pane's title bar starts right of the toggle (`sidebarOpen` in `WorktreeView`'s props).
- A worktree is created with one random name for its folder and its branch, and the server renames the branch after the first prompt sent in it. Until then (`isUnnamedWorktree`) `worktreeLabel` is 「新しいワークツリー」, dimmed in the sidebar. Where the branch itself matters, as in the removal dialog, use `entry.branch`.
- A star follows the name of the project's primary branch (`git/PrimaryBranchMark.ts`), which the server tells in `GitStatus.primaryBranch`. A repository without a remote has none.
- `model.error` is drawn only in the sidebar, so an error floats the closed sidebar until it is dismissed.

# Side panel

The worktree's changes (`git/GitDiffPanel.ts`), files (`files/FilesPanel.ts`) and past threads (`app/ThreadHistory.ts`) open in a panel right of the chat (`app/SidePanel.ts`), not in the chat's tabs. It sits under the title bar: the worktree's tab bar lies across both (`pane` in `App.ts`), so the branch menu is always next to the panel's toggle. While the panel is docked, its left border runs up through the title bar (`TitlebarDivider`) and the tabs end there (`--docked-panel-width`).

- `sidePanelTabs` (`app/lib/SidePanelModel.ts`) lists its tabs. While it is closed, `SidePanelRail` draws them as a column of icon buttons under the panel's toggle, right of the chat but above the terminal drawer (the `rail` slot of `WorktreeView`), with the terminal's button at its bottom; open, its own tabs take their place and only the terminal's button stays on the rail. A new tab needs an icon there and its content in `sidePanelContent` (`App.ts`).
- `SelectedSidePanelTab` opens the panel on a tab, from wherever it is sent. While the panel floats it only switches the tab.
- Closed, it floats over the main pane while the pointer holds it out at the window's right edge (`PanelEdge`, `PanelBackdrop`, `sidePanelPeeking`), by the same rules as the sidebar and as the same kind of card.
- `AppModel` holds its state: `sidePanelOpen`, `sidePanelPeeking`, `sidePanelTab`, `sidePanelWidth`, and `sidePanelShown`, which stays true while the panel slides out. A panel gets `active` only while it is shown on screen, and reads nothing otherwise.
- The files and changes are bound per worktree (`files`, `changes`), so the picked file, open folders and filters survive closing the panel and switching worktrees.
- The changes panel shows what is uncommitted, or everything since the branch left its base branch (`DiffView` in `git/lib/diffEntries.ts`): commits, uncommitted changes and untracked files together. The server records the base branch in git's config (`branch.<name>.hiramake-base`) when it creates a worktree; without one (`status.baseBranch` is null) only the uncommitted view is there.
- The terminal (`terminal/TerminalPanel.ts`) is not one of its tabs: it opens in a drawer under the chat, in each worktree on its own (`terminalDrawers`), from the rail or with Ctrl+` and Cmd+J. Its rail button has a green dot (`terminal/RunningTerminalBadge.ts`) while a terminal runs in the worktree, also with the drawer closed.
- The drawer itself is `terminal/TerminalDrawer.ts`. It slides like the side panel, by its height, and owns its resize edge (`DragDrawerEdge`). The panel in it is mounted until the drawer has slid out, and not while it is closed.
- The app's root is `overflow-clip`, not `hidden`: `RevealSelected` would otherwise scroll the whole app towards a panel still outside the window.
- It slides like the sidebar: the dock's width and the panel's `translate` move together (`ease-smooth-out`, 400ms in and 350ms out) while its content keeps the final width, so only the chat is laid out again. Floating, only the `translate` moves. Dragging its left edge (`DragPanelEdge`) turns the transition off. The tab bar follows with `--docked-panel-width` and `--docked-panel-duration` (`pane` in `App.ts`). `sidePanelWidthCss` keeps room for the sidebar, the chat and the rail.
- Its tabs are pills, so they don't read as more of the chat's tabs.
- Build a pane of it from what both share: `paneHeaderClass` and the notices in `files/lib/styles.ts`, `PaneActions`, `PathLabel`, and a tree of `buildTree` / `treeRows` (`files/lib/fileTree.ts`) drawn with `TreeList`, `FolderRow` and `FileRow`.
- Draw code with `CodeRows` (`code/CodeRows.ts`): numbered, highlighted lines of which only those in view are in the DOM. `code/lib/tokenClass.ts` gives a highlight scope its color.

# Branch menu

`app/BranchMenu.ts`, at the end of the worktree's tab bar (the `branch` slot of `WorktreeView`), shows the uncommitted lines of `WorktreeGitStatus` (`+1 −33`, or 「変更なし」) with a chevron. What acts on the worktree as a whole goes in its menu: the git actions, its changes, opening it in the editor or an external terminal, and copying its path. The branch itself is under the chat, next to the thread's folder (`git/WorktreeBranch.ts` in `ThreadFooter`). A thread's folder is shown with the home folder as `~` (`tildePath`), which `App` gets from the server (`homeDir` of `GET /host`).

- Its git operations (`GitOperation` in `git/lib/gitOperations.ts`) are of two kinds. A push and the merges run git as it is, through the server's `pushBranch`, `mergeFromBase` (takes what is new in the base branch into the worktree's) and `mergeIntoBase`. The others take judgement, a message to write or a conflict to settle, so they are for an agent.
- What an agent does is a git action (`GitAction` in `@hiramake/protocol`): a thread with a fixed prompt (`gitActionPrompts.ts` on the server), run by the model that the `gitActions` setting has for it. It follows the provider's permission mode, so the agent may ask for approval.
- `canRunGitOperation` says whether there is something to do for an operation; for git actions it asks `canRunGitAction`, which the server checks too. `git/lib/gitOperations.ts` also has which operations the menu lists and their labels, and `git/GitOperationIcon.ts` their icons.
- The button names the next step, 「コミット可能」, then 「プッシュ可能」, then 「マージ可能」, then 「取り込み可能」, or 「競合あり」 (`NextMark`). While another step is next, the commits to take in from the base branch (`commitsBehindBase`) are only counted, as `↓3`.
- `App` runs `PushBranch`, `MergeFromBase`, `MergeIntoBase` or `StartGitAction` (`runGitOperation`). It shows a toast for the first three, and brings the thread's tab to the front for the last. One operation runs at a time in a worktree: `gitOperations` has it until it is over or its thread is there, and then the thread's `gitAction` in `ThreadState` does, until its first turn is over.
- The server pushes to the branch of the same name, whatever the upstream is, and never by force (`GitService.push`). It merges locally, in the folder that has the base branch checked out if there is one, and finds conflicts beforehand, so no folder is left in the middle of a merge (`Git.merge`). 「競合を解決」 goes on from there: its agent takes the base branch into the worktree, the remote's and the local one, and resolves what conflicts, or only finishes the merge or rebase that is under way.
- A prompt is Markdown, and its heading is the title of its thread (`promptTitle` in `WorkspaceState.ts`).
- A new git action needs a prompt, a case in `canRunGitAction`, a field in `GitActionModels`, and a label and an icon; and in the app a title and a description (`GitSettings.swift`).

# Reordering tabs

The worktree's tabs (`app/WorktreeView.ts`) are reordered by dragging, with `Sortable.TrackDrag` from the kit on the tab bar.

- A tab's button is the `Sortable.handle`: without it, a press on a button starts no drag.
- `WorktreeView` holds the drag and shows the dragged tab where it would land with CSS `order`. Keep the DOM order until the drop (`MovedTab`, which `App` applies): `Sortable` cancels a drop whose element has moved.
- The whole tab bar is the `Sortable.list`, not the strip that scrolls, so a tab can be dropped past the last one.
- `SlideReorderedTabs` (`app/lib/`) on the tab list slides the tabs that a change of `order` moves, so the tabs make way for the dragged one and close up behind a closed one.
- While dragged, the tab itself is the empty slot where it would land, and `DraggedTab` is the tab held up under the pointer: `FollowDraggedTab` places it from the pointer, not from `--sortable-drag-x`, which counts from where the tab is laid out. It floats in the element around the strip, so the strip's scrolling does not clip it.
- Closing the last tab leaves a fresh composer, and in a worktree without threads (`isUnusedWorktree`) also runs `DiscardWorktree`, which removes the worktree. The server refuses if it finds a thread or changes in it (`KeptWorktree`); for changes the app then asks with the usual removal dialog.
- The tabs are there again, in their order, when the app next starts: a handler in `App` that changes `tabs` also runs `saveOpenTabs`. Drafts are not saved.

# Splitting components

Keep each `view` short and the DOM easy to follow: split it into small named pieces by DOM region.

- A region is a view function in CapitalCase, `(h: Html.H<XxxMessage>, ...)` (or `<M>(h: Html.H<M>, ...)` when it sends no message), with a one-line JSDoc. A function that composes several regions starts with a tree comment of its DOM: each element's tag and a short name for it (`aside sidebar ├─ SidebarHeader ...`).
- Group a component's regions in files named after them (`app/Sidebar.ts`, `app/ProjectTree.ts`, `thread/Composer.ts`), next to the component.
- Every file in a feature folder that is not a component or view function goes in its `lib/` subfolder: Model schemas, messages and events, pure logic, Mounts (`app/lib/tabs.ts`, `terminal/lib/TerminalMounts.ts`).
- When regions in other files send the component's messages, put its Model schema, messages and events in `lib/<Component>Model.ts` (`app/lib/AppModel.ts`, `thread/lib/ThreadPanelModel.ts`), so the regions don't import the component file.
- Use `XxxDef.fragment` (with an unexported `XxxDef = Html.component({...})`) only for a part that needs the component's own `h`: `h.children`, `h.queries` or `h.isRunning`. Otherwise compute those in `view` and pass them in.
- Make a part its own child component when it owns Model state, runs Commands, or isolates a heavy or frequently-updating subtree behind minimal props so `propsEqual` skips re-renders. When a stateful child lives inside a bound panel (such as `ThreadPanel` or `GitDiffPanel`), bind it with `Component.child` / `Component.childMany` so its state and running Commands survive tab/worktree switches. A child is a leaf in `HtmlScene` tests: test extracted children directly in their own `HtmlScene`, drive them from parent `HtmlScene` tests with `childEmit`, and test cross-component interactions with `HtmlPlay`.
- Put pure logic the view and `update` share in lowercase modules in `lib/` (`app/lib/tabs.ts`, `app/lib/selection.ts`, `git/lib/diffEntries.ts`).

# Styling with Tailwind CSS

The views in `src` and `workbench` are styled with Tailwind CSS v4 utilities in `h.<tag>.class(...)`. `@rsbuild/plugin-tailwindcss` builds them; there is no `tailwind.config`, and components have no CSS files.

- `src/styles/global.css` is the only stylesheet the app imports. It declares the layer order, imports Tailwind (scanning `src` only), `theme.css` and `@xterm/xterm/css/xterm.css` (in `@layer vendor`), and holds the document-level rules in `@layer base` (including the `[popover]` reset and the `--titlebar-*` sizes) and the `titlebar` and `tab-strip` utilities (`tab-strip` is a row of tabs that scrolls without a scrollbar and fades at an edge with more beyond it; give each tab the `RevealSelected` mount from `kit/lib/` so the selected one stays in view). The workbench imports `workbench/workbench.css` instead, which adds its own sources and drawing utilities.
- `src/styles/theme.css` holds the `@theme`: colors, fonts, text sizes, shadows and easings. Text sizes are denser than Tailwind's (`text-base` is 14px, `text-sm` 13px, `text-xs` 12px, `text-2xs` 11px, `text-3xs` 10px) and set no line height. Spacing is Tailwind's (4px a step, quarter steps allowed: `py-1.75` is 7px).
- Write whole class names: Tailwind finds them by scanning the source, so never build one from parts (`` `bg-${tone}` ``). Map a variant to a complete string instead.
- Never put two utilities for one property on one element: the stylesheet's order picks the winner, not the order in `class(...)`. Choose between them (`isActive ? "border-ui bg-bg-2" : "border-transparent"`) rather than adding an override. The same goes for variants that can hold at once: make them exclusive (`group-not-data-expanded/toasts:data-behind:opacity-0`).
- Use the functions in `components/kit/lib/styles.ts` for buttons, icon buttons, badges, inputs, select triggers and code blocks (`buttonClass("primary", "sm")`, `badgeClass("running")`); add a variant there when a caller needs a different look. Hoist a string used several times in one file to a `const xxxClass` in it, and one used by several files of a feature to its `lib/styles.ts`.
- Feature-wide strings already exist for the recurring shapes: `app/lib/styles.ts` (sidebar rows) and `thread/lib/styles.ts` (the centered column, the composer card and its textarea).
- Use an arbitrary value (`max-h-[55vh]`) or property for a one-off, and an `@utility` in `global.css` only for what utilities cannot say clearly.
- Use `h.<tag>.style({ ... })` only for values known at run time (remembering explicit CSS units such as `px`).

## Look

The app follows the Agents window of Cursor / Grok Build, drawn in Flexoki. Keep to these when adding UI:

- Near-monochrome: one filled action per view, in `tx` on `bg` (`buttonClass("primary")`, `roundButtonClass`). Color marks state, not decoration.
- Show the selected row or tab with a fill, never a colored border or an underline.
- A thread is one centered column (`threadColumnClass`): the user's messages are cards, the agent's replies sit straight on the page, and what it did in between is one quiet line that opens to its steps (`ActivityGroup`). Show little until the user asks for more.
- Say "finished" by showing nothing: mark only what runs (a pulsing blue dot), waits (a yellow dot) or failed (red text), and keep the words for screen readers with `sr-only`.
- Toolbar and row actions are icons with a tooltip (`withTip`) and an `aria-label`; row actions appear on hover and on keyboard focus.
- Corners: `rounded-2xl` for cards and the composer, `rounded-xl` for frames and popups, `rounded-lg` for rows, tabs, buttons and fields.

## Motion

Follow the `ui-motion` skill when adding or changing motion: it has the durations, easings and distances by role, and what stays still. The class strings are in `kit/lib/styles.ts` (`popupMotionClass`, `fadeClass`, `collapsePanelClass`, `quietIconPressClass`) and `thread/lib/styles.ts` (`arrivingCardClass`, `arrivingIconClass`).

## Colors (Flexoki)

The only colors are [Flexoki](https://stephango.com/flexoki)'s: Tailwind's default palette is removed. Views use the semantic colors, which follow `color-scheme` through `light-dark()`, so never write a `dark:` variant and reach for a palette step (`base-850`, `red-400`) only when defining a semantic color.

- `bg`, `bg-2`: the app's background, and a raised or hovered surface on it.
- `side`, `side-2`, `side-3`: the sidebar's ground, a hovered row, and the selected row.
- `scrim`: what covers the app behind a modal.
- `ui`, `ui-2`, `ui-3`: borders and control fills. An element filled with `ui` takes a `ui-2` border.
- `tx`, `tx-2`, `tx-3`: primary, secondary and faint text. `tx-3` is too low in contrast to read, so keep it for marks such as chevrons and line numbers.
- `re`, `or`, `ye`, `gr`, `cy`, `bl`, `pu`, `ma`: accents. Blue is for focus, links, checked controls and running, green for success, yellow for warnings and approvals, red for errors, purple for subagents, orange for skills. Text on an accent fill is `text-bg`.
- `<accent>-bg`, `-bg-2`, `-ui`, `-tx` (red, orange, yellow, green, blue and purple): a soft fill, a strong fill, a border and the text for tinted badges, notices and diff lines. Use them together, not an accent with an opacity.
- Outside CSS, the terminal reads the palette in `terminal/lib/terminalTheme.ts`.

# UI kit (`effect/ui/kit`)

Build interactive controls with `effect/ui/kit` rather than raw elements with handlers.

- Buttons: `Button(h, { onPress, props: { disabled, type } })`. Text fields: `Input(h, { onUpdate, props: { value } })`. Keep `<textarea>`, `<details>` and `<hr>` native (the kit has no textarea).
- Tabs, toolbars, menus, collapsibles and radio groups: use the kit's `Tabs`, `Toolbar`, `Menu`, `Collapsible` and `RadioGroup` directly. They are controlled: store their open or selected state in the Model and update it from `onEmit` (`RequestedOpen`/`RequestedClose`, `Selected`, `Picked`, `Toggled`).
- Use the wrappers in `components/kit/` for the common styled cases: `withTip` (a tooltip on a button, replacing `title`), `selectMenu` (a labeled select), `checkbox` (picking items of a list), `withToasts` (the toast viewport the App wraps itself in), `searchField` (a filter over a list), `virtualRows` (a long list of rows of one height), and `CenterState` / `LoadingState` (a pane with nothing to show, or still loading).
- Write a message's text box with `PromptInput` (`thread/PromptInput.ts`), not a bare `<textarea>`: it brings the `@` file and `/` skill menus and the send key, and draws files and skills as chips. The caller keeps the text, where a chip is plain `@path` or `/skill`, and provides `promptQueriesLayer` (`promptLayer` from `fixtures/prompt.ts` in cases and tests).
- The text box itself is a `contenteditable` element that the `EditPrompt` mount (`thread/lib/PromptEditor.ts`) edits; what it shows and where its caret is are pure functions in `thread/lib/promptText.ts`. `TestHost` never runs the mount, so tests type with `play.mounted(EditPrompt, typedPrompt("..."))` (`test/prompt-editor.ts`); check changes to the editor itself in the workbench, with an input method too.
- Put that text box in a `PromptCard` (`thread/PromptCard.ts`), which the composer and the new thread panel share: it adds the round attach button at the bottom left, the tray of attached files, and dropping and pasting files. What the caller passes as `footer` (provider, model, effort, send) sits at the bottom right.
- A picked file is uploaded at once (`UploadAttachment` in `services/Attachments.ts`), and the message carries only the ids the server gave. The caller keeps `DraftAttachments` in its Model and changes it with the functions in `thread/lib/draftAttachments.ts`; `messageToSend` gives null while a file is still on its way. Draw a file with `AttachmentView`, whose images enlarge on a click (`thread/AttachedImage.ts`) over the element with `threadPaneClass`, and provide `attachmentsLayer` (from `fixtures/attachments.ts` in cases and tests).
- Show transient notices (such as "Copied path") with the `ShowToast` Command, not a Model flag. `AppNoDeps` provides `ShowToast.layer` and `Toaster.layer` itself.
- Kit popups (positioners and the toast viewport) are popovers, whose browser box `global.css` resets: give a positioner `z-50` and style the popup inside it. Render tooltip contents only while open, and menu contents only while `mounted` (a closing menu still shows them), so closed popups add no text to the DOM.
- Tests that render components are in `test/components/`, a file per component or, for `App`, per area (`app-tabs`, `app-layout`, ...). What they share is in its `lib/`: `builders.ts` (workspace, thread, git status, ...), `layers.ts` (fake Layers for what a test doesn't use) and `scene.ts` (child props, selects, kit events).
- In `HtmlScene` tests, kit children are leaves, so you cannot click their parts: drive them with `s.childEmit(Kit, key, Event)` (or `s.givenChild(SelectMenu, key, { open: true })` to render an open select). `HtmlPlay` runs them for real.

# Icons (Tabler Icons)

Use `Icon` and `defineIcon` from `src/components/icon/Icon.ts` to render [Tabler](https://tablericons.com/) SVG icons in the views.

- Import individual SVGs from `@tabler/icons` with ES import attributes (`with { type: "text" }`) so only used icons are bundled across Rsbuild, Bun tests, and TypeScript—never use `?raw`:
  `import settingsSvg from "@tabler/icons/outline/settings.svg" with { type: "text" }` (or `"@tabler/icons/filled/<name>.svg"` for filled variants). Raw `<svg>` strings copied from https://tablericons.com/ also work.
- Render inline with `Icon(h, settingsSvg, { size, strokeWidth, label })`, or pre-parse once at module scope with `const SettingsIcon = defineIcon(settingsSvg, defaults)` and call `SettingsIcon(h, options?)`.
- `Icon` returns the `h.svg` builder directly, so chain `.class(...)` and `.style(...)` onto it. Icons inherit CSS `color` via `currentColor`.
- Omit `label` for decorative icons (sets `aria-hidden="true"`), and pass `label` for standalone meaningful icons (sets `role="img"` and `aria-label`). Default `size` is `16` (accepts px numbers or CSS lengths such as `"1em"`).
- Draw a file with `FileIcon(h, name)` (`icon/FileIcon.ts`), which picks the icon by the name.
- Use `CloseIcon` and `PlusIcon` from `icon/glyphs.ts` for buttons that close or add something, rather than "×" and "+" text.
- Draw a provider with `ProviderName(h, provider)` (logo and name) or `ProviderLogo(h, provider, { size, label })` (logo alone) from `components/icon/ProviderLogo.ts`. These are not `Icon`s: they are brand-colored SVG files next to it, imported as URLs (no import attribute) and shown with `<img>`, so they do not follow `currentColor`. Both are the official files, byte for byte: `claude.svg` is "Claude Spark - Clay.svg" from the Anthropic press kit (https://www.anthropic.com/press-kit), and `antigravity.svg` is "Icon - full color" from https://antigravity.google/press. Do not edit, recolor, or minify them: both brands forbid altering their logos. Adjust how they sit in the UI with classes in `ProviderLogo.ts` instead (it crops the margin inside `antigravity.svg` with `object-view-box`).
- The default `strokeWidth` is `1.5` (`DEFAULT_ICON_STROKE_WIDTH`), not the 2 in Tabler's own files. Pass `strokeWidth` only to make an icon bolder or thinner than the rest; it does nothing on filled icons. Code that puts an SVG into the DOM without `Icon` (the chips of `thread/lib/PromptEditor.ts`) must set it by hand.

# UI workbench (component cases)

`bun run workbench` opens a browser page (http://localhost:4210) that shows the UI's components with mock data, without the server.

- Put a component's states in `<Component>.cases.ts` next to it, built with `Case.make(<Component>NoDeps, { ... })` from `effect/ui/testing`. The workbench (`workbench/`) and `test/cases.test.ts` find every `*.cases.ts` on their own.
- Every case must bring all the Layers it needs: fake Commands and Queries from `src/fixtures/`, never `HiramakeClient` (`filesLayer` and `fileQueriesLayer` in `fixtures/files.ts` for a worktree's files). Build data with the fixture builders (`makeThread`, `toolCall`, `makeGitStatus`, ...) and add new builders there rather than in a case file.
- Whole-app cases (`App.cases.ts`) feed the workspace and the threads' timelines through `fixtures/live.ts` (`liveWorkspaceLayer` with `sampleThreadsLayer`, or `liveReplayLayer` for a turn that plays out over time) and answer the child panels' `HiramakeClient` requests with `fakeServerLayer`. Terminals draw scripted output through `terminalSocketLayer` (it replaces `TerminalSocket`, the Reference the terminal mount opens its WebSocket with).
- Use `messages` to reach a state through the real `update` (for example, a draft that is being sent with a Command that never finishes), and `model` only for states no message reaches.
- URLs: `?case=ThreadPanel/streaming` shows one case, `?component=ThreadPanel` shows all of them stacked, `&w=480|720|960|1280` sets the frame width, and `&theme=light|dark` sets `color-scheme` on `:root` so CSS `light-dark()` tokens switch (default `dark`).
- `?page=palette` (the sidebar's "Palette" link) shows every color token from `theme.css` as swatches, a WCAG contrast table of text colors on the backgrounds, the tinted pairs in use, specimens of the shared styles, and a few real cases (`PALETTE_CASES` in `workbench/registry.ts`). Use it when tuning the palette; add a pair to `PAIRS` in `workbench/palette.ts` when a new tinted badge or notice appears.
