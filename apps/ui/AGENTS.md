# Layout

`src/` is the page the server serves, organized by layer and feature. `workbench/` is a page for development that shows its components, and `test/` has the tests (`test/components/` those that render). What `rsbuild build` makes goes to `dist/app`.

- `index.ts` and `global.d.ts`: the page's entrypoint, which logs in and mounts the app, and ambient types.
- `styles/`: the Tailwind entry and base styles (`global.css`) and the theme (`theme.css`).
- `services/`: Effect services (`Session`, `ServerConnection`, `HiramakeClient`, `HiramakeEvents`, `EventFeed`, `Commands`, `*Queries`).
- `state/`: what views read from the workspace (`WorkspaceState.ts`; the state itself and `applyStoredEvent` are in `@hiramake/protocol`, shared with the server) and its live projection (`LiveWorkspace`), one thread's timeline (`Timeline`) and its live projection (`LiveThread`), the tabs open in each worktree (`OpenTabs`, kept in `localStorage` by `services/OpenTabsStore.ts`), and how the app is laid out (`Layout`, by `services/LayoutStore.ts`).
- `parsers/`: pure text/payload parsers (`DiffParser`, `ToolCallParser`, `SvgParser`, and `CodeHighlighter`, which turns code into lines of scoped tokens with `lowlight`).
- `components/`: UI components grouped by feature (`app/`, `thread/`, `comment/`, `files/`, `git/`, `code/`, `terminal/`, `resources/`, `icon/`, `kit/`), with co-located `.cases.ts`. A feature's non-component files sit in its `lib/`. `kit/` holds the app's styled wrappers around `effect/ui/kit`, and `kit/lib/styles.ts` the class strings features share.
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
- The window's frame is the app's own (see `The window's frame`): the page has no title bar, sidebar or tabs.

# Live data

- `LiveWorkspace` holds the app's only `/events` connection. Each connection starts with a `Snapshot` of the projects, worktrees, threads and settings, which replaces what there was, and `applyStoredEvent` takes in every event after it. There is nothing in it of what was said and done in a thread; a `ThreadState` has its `title`, status and pending approvals.
- Projects, worktrees and threads refer to each other by id, and the maps in `WorkspaceState` are by id; the app's Model and the server's API name a folder by its path. Go from a path to its entry with `findWorktree`, and from a thread with `worktreeOf`, never by comparing its `cwd`. A removed project or worktree stays in the maps with `removed`, for its threads, so list them with `orderedProjects` and `worktreesForProject`.
- `LiveThread` is one thread's timeline. `ThreadTimeline` queries it, so it is loaded (`GET /threads/:threadId/events`) when the thread is first shown and dropped a few minutes after it is last shown. New events reach it from `LiveWorkspace` through `EventFeed`.
- A tool output over 8,192 characters is only a preview in the timeline: `ToolCallItem.output` is its start and `cut` the rest. `CutToolOutput` loads what the server kept of it (`GET /tool-outputs/:seq`, at most about a million characters) through `FullToolOutput` when the user asks for it.
- `TimelineList` folds what the agent does between two messages (thoughts, tool calls, and all that its subagents do and say) into one line, an `ActivityGroup` (`timelineEntries` in `thread/lib/activity.ts`). Closed, it names the step it is on while its turn is at work in it, and afterwards what was done in all, how long it took and how many calls failed. Its steps are drawn only while it is open. A new tool with an input of its own needs a verb in `toolVerb` and a count in `summarizeActivity`.
- The entries stand on the composer, with the room that is left above them, and one that arrives rises from below (`risingEntriesClass`); those of a conversation that is only opened don't.
- `KeepAtEnd` (`thread/lib/KeepAtEnd.ts`) does all of the timeline's scrolling: it stays at the end as anything in it grows, until the user scrolls up, clicks in a fold or selects text. From then on nothing they look at moves, and what grows does so downwards. The end is followed again once it is scrolled to, by `LatestButton`, and after a message of the user's own (`returns`). Scroll nothing in it from elsewhere. `ThreadPanel/replying` in the workbench is a turn to try it on.
- A tool call in the timeline draws its input and output only while its fold is open (`toolCallOpen` in `TimelineItemView`'s Model): a long thread has hundreds of calls, and most are never opened.
- An artifact is a page that an agent made to show in its reply, such as a chart. It gives the HTML to `show_artifact` (`McpHttp.ts` in the server) and writes the line it gets back, `::artifact{id="…"}`, which `MarkdownView` draws as an `ArtifactFrame`. The page tells its height (`ArtifactResized`). The rest is in `apps/server/src/artifacts`: `artifactPage.ts` puts the colors of `theme.css` into the page. There are no libraries for it, to keep the server's dependencies few.
- Before it is shown, `ArtifactPreview` draws the page in `Bun.WebView`, which is the system's WebKit in a process of its own, in both themes and two widths. The agent gets the picture and what went wrong. A page with an endless loop is refused there, as in the app it would freeze the whole window.
- What is in an artifact is not trusted. Its frame is sandboxed without `allow-same-origin`, so it reaches neither the page nor the token; its own Content-Security-Policy loads nothing from elsewhere; and `MainWindow.swift` lets a frame go nowhere but to the server's `/artifacts/`. Keep all three, and believe nothing it posts but a height. Never give its scripts to `Bun.build` or `Bun.Transpiler` in the server: an import `with { type: "macro" }` runs code there right then.
- `ThreadPlan` is the card on the composer with the plan that the running turn works through. `activePlan` (`thread/lib/plan.ts`) reads it out of the timeline's tool calls, so the server knows nothing of plans: `TodoWrite` and Antigravity's `update_steps` give the whole list each time, and `TaskCreate` and `TaskUpdate` one task, whose id is only in the output of the first. It is there while a step is left to do, and a plan from an earlier turn only once the agent goes on with it. Claude Code gives newer models these tools only with `CLAUDE_CODE_ENABLE_TODO_TOOLS`, which `ClaudeAdapter` sets.
- `LiveWorkspace` reads git and the files again after what may have changed them (`gitChangeOf`): a tool that may write, in its thread's worktree, and the end of a turn, everywhere, and another branch in a project's folder, there. A tool that only reads (`isReadOnlyTool`) changes nothing. What comes within `GIT_REFRESH_WINDOW` is read once, as each new read cancels the one still running. `WorktreeGitStatus` reads only a few worktrees at once (`GIT_STATUS_READS`), so that the reads of all of them leave connections free for what the user does.
- The server keeps the branch checked out in each project's main worktree, the project's own folder, up to date with its upstream, or without one with the remote's branch of the same name (`MainWorktreeSync`) while the `pullMainWorktree` setting is on (it is by default; the switch is under 「Git」): when it starts, every five minutes, and when the window gets the focus (`PullMainWorktrees`, which is answered before the pull is done), unless it did a moment ago or still does. It fetches the remote without ever asking for a password, and fast-forwards the branch only where the remote's alone has moved on; one with commits of its own, or in a folder with any uncommitted change or untracked file, stays as it is. Other branches are never moved. A pull and `mergeIntoBase` take turns (`Git.fastForward`, `Git.merge`). When it changed anything, `/events` carries a `GitRefsUpdated`, which is not in the log and only reads git again everywhere.
- `ProjectState.branch` is the branch checked out in the project's folder. The server watches `HEAD` there (`MainBranchWatch.ts`) and tells of another one, switched to in a terminal or anywhere else, with `ProjectBranchChanged`. `WorktreeState.branch` is the worktree's own branch, whichever is checked out in it.
- The server asks GitHub for the pull request of each worktree's branch, with the user's `gh` (`GitHub.ts`, `PullRequestService.ts` in `apps/server/src/git`). It asks for all worktrees in one query, ten at a time, as the user's account has 5,000 points an hour, shared with all other use of `gh`. The longer an open pull request has not changed, the less often it is read (`pullRequestPace.ts`): every 15 seconds to every five minutes, but at least each minute while checks run. All others are read every five minutes. What is over 30 seconds old is read again when the page asks for it, as when the window gets the focus. With a tenth of the points left, the server asks only for what the user does (`rateLimited`), and it waits the longer the more often GitHub has not answered. `/events` carries a `PullRequestUpdated` when it is another than before, which is not in the log, and `LivePullRequest` reads it again. The page never waits for GitHub: `getPullRequest` gives what is known, `null` before the first answer. `problem` says why nothing could be read (no `gh`, not logged in, no connection, no points left), next to what was known before.
- A pull request is the branch's only if they share commits, as a fork may have a branch of the same name. A merged one is so only with the worktree's last commit in it.
- A new event type goes into `applyStoredEvent` if it changes what is listed or a thread's state, which the server runs too: a new field of the state also needs a column in `Database.ts`. If it shows in the timeline it goes into `applyToTimeline`.

# Settings

The settings are no part of the page: the app shows them in a window of its own, in SwiftUI (`apps/macos/Sources/hiramake/Settings`). It opens from the menu bar icon's menu, from the app's menu (⌘,) and from the sidebar.

- The server's settings are changed there over the API and reach the page through `/events`, as any other state does.
- The theme, the send key, the shortcuts and the notifications are the app's own (`Preferences.swift`). The theme is the window's appearance, which the page follows through `prefers-color-scheme`, so nothing in `src` picks one.
- The models may have been loaded anew there, so the page reads them again (`RefreshProviderModels`) when it gets the focus.
- For a new setting, see `apps/macos/AGENTS.md`.

# Threads and pull requests opened from outside

The user picks a thread in a notification or in the menu bar, and the app names it as `data-open-thread` on the page's root. `ThreadsToOpen` (`services/ThreadsToOpen.ts`) takes it from there, and `App` opens its tab in its worktree (`PickedNotifiedThread`). A pull request picked in a notification is named by its worktree's path, as `data-open-pull-request`, and `App` opens its tab in the side panel (`PullRequestsToOpen`). Both are read with `takenAttribute`.

# Unread threads

A thread is unread (`unread` in `ThreadState`) from when a turn completes or fails until the user has it before them, or sends another. One the user interrupted is not. The sidebar, the tabs and the history mark it with a yellow dot; what waits for an answer has a yellow question mark. Yellow is only for what asks something of the user.

- The user has a thread before them (`watchedThreadOf` in `App.ts`) while it is on screen and the app's window is in front, which the app tells (`services/WindowInFront.ts`). `App` then runs `MarkThreadRead`, and the server puts a `ThreadRead` into the log.
- Until the server has said so, `isThreadUnread` leaves that thread out, or its mark would flash with each turn that ends.

# Layout kept for the next start

- `Layout` (`state/Layout.ts`) has what the app opens with again: whether the side panel is open and full, its width, its tabs in each worktree, and the collapsed projects. Its fields are part of `AppModel`. A handler in `App` that changes one also runs `saveLayout`; a drag saves once, when the edge is let go (`FinishedResizing`). The sidebar's width, and whether it is open, are the app's to keep.

# The composer

The card a message is written in, for a new thread and for a reply, is native: `apps/macos/Sources/hiramake/Composer` draws it over the page. The page has the message and sends it, so a draft lives and dies with its tab, and stays when sending fails.

- `ComposerRoom` (`thread/ComposerRoom.ts`) stands where the card goes. It is as high as the app says (`--composer-height`), tells the app where it is (`HoldComposer`) and what the card shows (`ShowComposer`), each with the tab's id. `ThreadComposer` and `NewThreadPanel` draw it and build its `ComposerState`.
- The app also draws what is used of the user's plan, at the end of the line below the card. `ThreadFooter`, which both `ThreadPanel` and `NewThreadPanel` have there, keeps `--usage-width` clear for it.
- The user's actions come to the component of the tab they are for as `ComposerAction`s, over a subscription (`composerActions`): an upload also ends while another tab is shown.
- The text box never waits for the page. It counts its edits, and the page gives the number of the last one back with the draft (`editDraft` in `thread/lib/composerDraft.ts`), so that the app can tell its own older text from one that the page changed, as when it is cleared after sending (`clearDraft`).
- The draft's text is what the agent gets: a file is `@path` in it and a skill `/skill`. The app completes, draws and uploads them, and the message carries only the ids the server gave. `messageToSend` gives null while a file is still on its way.
- A sent message shows the skill it starts with as the composer's chip (`SkillChip` in `thread/TimelineItem.ts`). `parseSkill` in the protocol and `PromptText` in Swift read the same form, and the chip looks as `MentionChip.swift` draws it: change both together.
- What the agent says and does can be commented on: its replies, the input and output of its tools, and the diffs in the side panel. `SelectionComment` (`comment/SelectionComment.ts`) has a button at the end of what is selected in its `area`. `ThreadComposer` draws one for the timeline and `GitDiffPanel` one for itself. `FollowSelection` finds the passage and keeps the button at it, inside the area, as the app's composer is beside or below it.
- The button opens a form that the app draws in a popover (`CommentPopover.swift`), so there is none in the workbench. `ShowCommentForm` tells it the passage and where that ends, for as long as the form is open. The page gets the comment only once it is submitted, and closes the form then.
- To let something else be commented on, put `COMMENTABLE` on it (`comment/lib/commentable.ts`). Its value is where the text is from, which the quote starts with: a file's path, or the command an output is of (`toolSources`). The row of a line of a diff has its sign and number as `LINE_SIGN` and `LINE_NUMBER`, so a quote of it reads `src/a.ts:12-14` and then `+` and `-` lines. `UNQUOTED` is on what would only repeat that. `passageText` turns it all into text.
- A comment on a diff goes to the composer of the active tab, by `App` (`CommentedOnChanges`) and `AddPassageComment`, which also reaches a composer that is not on the screen. While the panel is full, one that is only added leaves the diff in front, with a toast, and one that is sent brings the composer to the front, as the app sends only what it shows. Without a composer, as in an archived thread, a diff has no button (`commentable`).
- A comment goes into the draft (`addComment`) as the passage in a Markdown quote (`formatQuote`) with the comment below it, and `draft.quotes` tells the app which quotes to draw as chips. To send it at once, the page counts `draft.submits` up, and the app then sends the draft as with the send key: only it knows what is to become of a message during a turn. What can't be sent now stays in the composer.
- While a turn runs, `Submitted` says with `followUp` what becomes of the message (`SendFollowUp`). `steer` gives it to the running turn, which every agent can do and which stays one turn (`TurnSteered`). `queue` keeps it on the server, which sends the first one whenever a turn completes. After a turn that was interrupted or failed they wait for the user. `QueuedMessages` (`thread/QueuedMessages.ts`) lists them above the composer, to send now or to take out.
- Nothing of the page can be over the card. The app hides it while something covers all of its room, such as an enlarged image; keep smaller things out of its way, as the toasts are by `--toast-lift`.
- In tests, `act` and `typed` (`test/composer.ts`) are the user in the composer, and `shownComposer` is what it shows. In the workbench its room is empty.

# The window's frame

The sidebar, and the tabs, the git button and the panel's buttons in the toolbar are native: SwiftUI and AppKit in `apps/macos/Sources/hiramake/Window` draw them. The page has the state of all of it, and `App` handles what the user does there as it would any event.

- `@hiramake/protocol/window` has the state and the actions of each part, and the app has the same in `WindowParts.swift`. For a change, see `apps/macos/AGENTS.md`.
- A component stands for each part: `Sidebar`, `WorktreeGit` (one for each worktree), `WorktreeView` (the tabs), `GitButton`, `SidePanel` and `PanelButtons`. It builds the state from its props and queries, and puts it on an element that shows nothing with a `Show…` mount (`app/lib/windowParts.ts`), which posts it to the app whenever it changes and reports the actions. The part is there for as long as the element is.
- Keep such a state small, and out of it what changes with each piece of streamed text: all of it goes to the app again.
- The page is as wide as the window and goes on under the sidebar. `App`'s root leaves `--sidebar-width` free, over `--sidebar-duration`, which the app sets (`PageWindow.swift`). It goes on under the toolbar too: the main pane and the side panel each leave `--toolbar-height` free at their top, where only the panel's edge is drawn. The app draws no line there, as it could not keep up with the page's.
- In a scene, `expectMount(ShowTabBar({ state }))` checks what is shown, and `mounted(ShowTabBar, action)` is the user's action. In the workbench there is no frame.

# Sidebar

`app/Sidebar.ts` tells the window's sidebar the projects and their worktrees.

- What acts on a worktree as a whole, other than git, is in the context menu of its row: opening it in the editor or an external terminal, copying its path, its setup and its removal. The toolbar's git button is not always there.
- A worktree is created with one random name for its folder and its branch, and the server renames the branch after the first prompt sent in it. Until then (`isUnnamedWorktree`) `worktreeLabel` is 「新しい Worktree」, dimmed in the sidebar. Where the branch itself matters, as in the removal dialog, use `entry.branch`.
- A star marks the main worktree, the project's own folder (`isRoot`), whatever branch is checked out there.
- `model.error` is shown by the app in an alert, and is gone once that is dismissed.

# Side panel

The worktree's changes (`git/GitDiffPanel.ts`), pull request (`pull-request/PullRequestPanel.ts`), files (`files/FilesPanel.ts`), past threads (`app/ThreadHistory.ts`) and terminals (`terminal/TerminalPanel.ts`, one in each), and what hiramake uses of the machine (`resources/ResourcePanel.ts`), open in a panel right of the chat (`app/SidePanel.ts`), each in a tab. Its tabs are in the toolbar right above it, after the worktree's, which end there. The buttons at the toolbar's end (`app/PanelButtons.ts`) make it full, and open and close it.

- `sidePanelKinds` (`app/lib/SidePanelModel.ts`) lists what can be opened in it. A new kind needs an entry there, its content in `sidePanelContent` (`App.ts`), a case of `SidePanelTab` in the protocol and in Swift, with its title and symbol, and an item in the toolbar's menu (`PanelTabMenu`). Each worktree has its own open tabs (`sidePanelTabs`), one of each kind at most, except for the terminals. With none open the panel shows `SidePanelLauncher`, a button for each kind, under a tab of its own; the "+" of the tab bar lists the same. Closing the launcher's tab closes the panel.
- `SelectedSidePanelTab` opens the panel on a tab, from wherever it is sent.
- Full (`sidePanelFull`), it takes the main pane over: its tabs follow the threads' in `WorktreeView`'s bar (`panel` in its props) and its content is in the same slot, so `SidePanelNoDeps` is not drawn. `sidePanelInFront` says whether one of its tabs or a thread's is shown then.
- `AppModel` holds its state: the fields of `Layout`, `sidePanelInFront`, and `sidePanelShown`, which stays true while the panel slides out. A panel gets `active` only while it is shown on screen (`panelTabShown`), and reads nothing otherwise.
- The files and changes are bound per worktree (`files`, `changes`), so the picked file, open folders and filters survive closing the panel and switching worktrees.
- The changes panel shows what is uncommitted, or everything since the branch left its base branch (`DiffView` in `git/lib/diffEntries.ts`): commits, uncommitted changes and untracked files together. The server records the base branch in git's config (`branch.<name>.hiramake-base`) when it creates a worktree; without one (`status.baseBranch` is null) only the uncommitted view is there.
- The pull request's panel has its checks, its reviews and, at its end, the `MergeBox`: whether it can be merged (`mergeOutlook` in `pull-request/lib/pullRequestState.ts`) and the next thing to do about it. What acts on the worktree as a whole goes up to `App` as an event (`PickedOperation`, `PickedMerge`) and runs as the git button's operations do; the rest (`MarkPullRequestReady`, `CancelAutoMerge`, `RerunFailedChecks`) runs in the panel.
- The resources are those of all worktrees, whichever is shown: their tabs, and the processes in each, with the CPU (100% is one core) and the memory as the Activity Monitor tells it. The last group is hiramake's own: the app, the server and what WebKit runs for the page. `LiveResources` reads them every two seconds (`GET /host/resources`), only while the panel is shown, and the server measures nothing otherwise (`ResourceMonitor.ts`).
- The server tells whose a process is (`processOwners.ts`): by the terminal's shell or the `hrmk` token its agent was started with, else by what started it, else by the folder it runs in, which is 「その他のプロセス」. What outlives its parent is found by the app that the system holds responsible for it. In `bun run dev` that is the terminal it was typed in, so WebKit's processes are missing there, and so is what was left behind without a readable token.
- Each terminal has a tab, `terminal-<number>`, which is also its id on the server (`TerminalTab`, `nextTerminal` in `Layout`). `ClickedNewTerminal` opens one. The shell starts when the tab is first shown (`OpenTerminal` gives the one that runs, or starts it), so the tabs kept from the last start get new shells. It ends with its tab, and the tab closes when the shell ends; closing the panel leaves it running. It takes the keyboard when the user opened it or the panel (`terminalTakesKeyboard`), not when it comes with another worktree or a restarted server.
- The app's shortcut for the terminal (`ToggledTerminal` of `PanelButtonsAction`, Ctrl+` and Cmd+J unless the user has set others) shows the terminal last shown (`lastTerminals`), or a new one, and hides it while it is on screen. The panel's button has a green dot (`terminalRunning`) while a terminal runs in the worktree.
- The app's root is `overflow-clip`, not `hidden`: bringing something in a panel that is still outside the window into view would otherwise scroll the whole app towards it.
- It slides: the dock's width and the panel's `translate` move together (`ease-smooth-out`, 400ms in and 350ms out) while its content keeps the final width, so only the chat is laid out again. Dragging its left edge (`DragPanelEdge`) turns the transition off. The tabs above follow by the `open` and `width` that `SidePanel` tells, so `ToolbarView.swift` has the same times and curve, and `SidePanelState.width` in Swift the same limits as `sidePanelWidthCss`, which keeps room for the sidebar and the chat.
- Build a pane of it from what both share: `paneHeaderClass` and the notices in `files/lib/styles.ts`, `PaneActions`, `PathLabel`, and a tree of `buildTree` / `treeRows` (`files/lib/fileTree.ts`) drawn with `TreeList`, `FolderRow` and `FileRow`.
- Draw code with `CodeRows` (`code/CodeRows.ts`): numbered, highlighted lines of which only those in view are in the DOM. `code/lib/tokenClass.ts` gives a highlight scope its color.

# Git button

`app/GitButton.ts` is the button in the toolbar after the worktree's tabs. A press does the next thing git can do in the worktree, and the chevron at its end opens a menu of all that can be done now. It springs out when there is something to do and is gone when there is nothing. The branch and its uncommitted lines (`+4 -1`, nothing without any) are under the composer (`git/WorktreeBranch.ts` in `thread/ThreadFooter.ts`), with the folder only in the tip. That has the home folder as `~` (`tildePath`), which `App` gets from the server (`homeDir` of `GET /host`).

- The operations (`GitOperation` in `git/lib/gitOperations.ts`) are of two kinds. A push, the merges and the removal of the worktree need no agent: they go through the server's `pushBranch`, `mergeFromBase` (takes what is new in the base branch into the worktree's), `mergeIntoBase`, `mergePullRequest` and `removeWorktree`. `openPullRequest` only shows the panel. The others take judgement, a message to write or a conflict to settle, so they are for an agent.
- What an agent does is a git action (`GitAction` in `@hiramake/protocol`): a fixed prompt (`gitActionPrompts.ts` on the server), sent as a message in the thread that is shown, whose model and permission mode it goes by. So the agent knows what was done and why, and may ask for approval. While a turn runs the prompt waits in the queue, as the work may be half done. `gitAction` of the message says which one it is, in the log and in the queue.
- `availableGitOperations` (`git/lib/gitOperations.ts`) are those there is something to do for; for git actions it asks `canRunGitAction`, which the server checks too. The file also has their order in the menu and their labels. Their icons are in `GitButtonView.swift`, by the item's `value`.
- Once a merged pull request has all of the worktree's branch, and nothing is uncommitted, the button removes the worktree (`removeWorktree`), after the same question as in the sidebar. Pushing and merging are then left out, as after a squash the commits still look as if they were to be merged.
- `mergePullRequest` merges on GitHub, after a question of the app's (`ConfirmMergePullRequest`). It names the commit the user saw (`headOid`), so that GitHub refuses if another has been pushed since, and never deletes the branch, which the worktree has checked out. With `auto` GitHub merges it itself once it can.
- `fixChecks` and `addressReview` are git actions for an agent, which reads the logs and the comments with `gh`.
- `nextGitOperation` picks what the button itself does: with conflicts, in yellow, it is to resolve them; else the removal once all is merged, the commit, pushed at once where the remote takes it, then the push, what an open pull request needs next (`pullRequestSteps`: its conflicts, failed checks, requested changes, the merge, or only to be looked at), the local merge, and taking in the base branch. Whenever an operation can be done, one of these can. While one is on its way, the button only says so.
- `App` runs `PushBranch`, `MergeFromBase` or `MergeIntoBase` (`runGitOperation`), and shows a toast, or `SendGitAction`. Where a composer for a new thread is shown, there is no thread to send to: `App` hands the action to that `NewThreadPanel` (`gitAction` in its props), which starts one with the model picked there (`StartGitAction`). The thread takes the composer's tab, or the one after it if something is written in the composer. One operation runs at a time in a worktree: `gitOperations` has it until it is over or sent, and then the thread's `gitAction` in `ThreadState` does, while the turn that carries it out runs.
- The server pushes to the branch of the same name, whatever the upstream is, and never by force (`GitService.push`). It merges locally, in the folder that has the base branch checked out if there is one, and finds conflicts beforehand, so no folder is left in the middle of a merge (`Git.merge`). 「競合を解決」 goes on from there: its agent takes the base branch into the worktree, the remote's and the local one, and resolves what conflicts, or only finishes the merge or rebase that is under way.
- In the timeline and in the queue such a message is only the action's name (`GIT_OPERATION_LABELS`). `GitActionMessage` (`thread/GitActionMessage.ts`) has a button at its card's edge that opens the prompt, in a popover that the app draws (`GitPromptPopover.swift`), so there is none in the workbench. `ShowGitPrompt` (`thread/lib/GitPromptMounts.ts`) keeps it at the button as the timeline grows, and closes it when the user scrolls.
- A prompt is Markdown, and its heading is the title of a thread that begins with it (`promptTitle` in `@hiramake/protocol`).
- A new git action needs a prompt, a case in `canRunGitAction`, and a label and an icon.

# Tabs

The threads' tabs (`app/WorktreeView.ts`) are reordered by dragging. The app shows the drag (`TabStrip.swift`), and the page hears of it on the drop (`MovedTab`, which `App` applies). The side panel's are not reordered. A single tab has no tab bar: its title stands there, without a button to close it (`OnlyTab`).

- A thread's title is its first message until a model has made a short one of it (`ThreadNaming.ts` on the server, which appends a `ThreadRenamed`). The model is the thread's own, or the one picked under 「エージェント」 in the settings (`threadNaming`). If that fails, the next message tries again.
- ⌘N (`MainMenu.swift`) puts a fresh composer in the place of the thread that is shown (`ClickedReplaceThread`), which is then in the history. It does nothing while none is shown or the one shown runs (`canReplaceThread` in Swift). A single tab also has a pencil for it next to the "+", at the same times; a tab bar has none.
- Closing the last thread's tab, which the bar allows only next to those of the full side panel, leaves a fresh composer, and in a worktree without threads (`isUnusedWorktree`) also runs `DiscardWorktree`, which removes the worktree. The server refuses if it finds a thread or changes in it (`KeptWorktree`); for changes the app then asks with the usual removal dialog.
- The tabs are there again, in their order, when the app next starts: a handler in `App` that changes `tabs` also runs `saveOpenTabs`. Drafts are not saved.

# Splitting components

Keep each `view` short and the DOM easy to follow: split it into small named pieces by DOM region.

- A region is a view function in CapitalCase, `(h: Html.H<XxxMessage>, ...)` (or `<M>(h: Html.H<M>, ...)` when it sends no message), with a one-line JSDoc. A function that composes several regions starts with a tree comment of its DOM: each element's tag and a short name for it (`aside sidebar ├─ SidebarHeader ...`).
- Group a component's regions in files named after them (`app/SidePanel.ts`, `thread/Composer.ts`), next to the component.
- Every file in a feature folder that is not a component or view function goes in its `lib/` subfolder: Model schemas, messages and events, pure logic, Mounts (`app/lib/tabs.ts`, `terminal/lib/TerminalMounts.ts`).
- When regions in other files send the component's messages, put its Model schema, messages and events in `lib/<Component>Model.ts` (`app/lib/AppModel.ts`, `thread/lib/ThreadPanelModel.ts`), so the regions don't import the component file.
- Use `XxxDef.fragment` (with an unexported `XxxDef = Html.component({...})`) only for a part that needs the component's own `h`: `h.children`, `h.queries` or `h.isRunning`. Otherwise compute those in `view` and pass them in.
- Make a part its own child component when it owns Model state, runs Commands, or isolates a heavy or frequently-updating subtree behind minimal props so `propsEqual` skips re-renders. When a stateful child lives inside a bound panel (such as `ThreadPanel` or `GitDiffPanel`), bind it with `Component.child` / `Component.childMany` so its state and running Commands survive tab/worktree switches. A child is a leaf in `HtmlScene` tests: test extracted children directly in their own `HtmlScene`, drive them from parent `HtmlScene` tests with `childEmit`, and test cross-component interactions with `HtmlPlay`.
- Put pure logic the view and `update` share in lowercase modules in `lib/` (`app/lib/tabs.ts`, `app/lib/selection.ts`, `git/lib/diffEntries.ts`).

# Styling with Tailwind CSS

The views in `src` and `workbench` are styled with Tailwind CSS v4 utilities in `h.<tag>.class(...)`. `@rsbuild/plugin-tailwindcss` builds them; there is no `tailwind.config`, and components have no CSS files.

- `src/styles/global.css` is the only stylesheet the app imports. It declares the layer order, imports Tailwind (scanning `src` only), `theme.css` and `@xterm/xterm/css/xterm.css` (in `@layer vendor`), and holds the document-level rules in `@layer base` (including the `[popover]` reset). The workbench imports `workbench/workbench.css` instead, which adds its own sources and drawing utilities.
- `src/styles/theme.css` holds the `@theme`: colors, fonts, text sizes, shadows and easings. Text sizes are denser than Tailwind's (`text-base` is 14px, `text-sm` 13px, `text-xs` 12px, `text-2xs` 11px, `text-3xs` 10px) and set no line height. Spacing is Tailwind's (4px a step, quarter steps allowed: `py-1.75` is 7px).
- Write whole class names: Tailwind finds them by scanning the source, so never build one from parts (`` `bg-${tone}` ``). Map a variant to a complete string instead.
- Never put two utilities for one property on one element: the stylesheet's order picks the winner, not the order in `class(...)`. Choose between them (`isActive ? "border-ui bg-bg-2" : "border-transparent"`) rather than adding an override. The same goes for variants that can hold at once: make them exclusive (`group-not-data-expanded/toasts:data-behind:opacity-0`).
- Use the functions in `components/kit/lib/styles.ts` for buttons, icon buttons, inputs, select triggers and code blocks (`buttonClass("primary", "xs")`, `iconButtonClass()`); add a variant there when a caller needs a different look. Hoist a string used several times in one file to a `const xxxClass` in it, and one used by several files of a feature to its `lib/styles.ts`.
- Feature-wide strings already exist for the recurring shapes, as in `thread/lib/styles.ts` (the centered column, the alert).
- Use an arbitrary value (`max-h-[55vh]`) or property for a one-off, and an `@utility` in `global.css` only for what utilities cannot say clearly.
- Use `h.<tag>.style({ ... })` only for values known at run time (remembering explicit CSS units such as `px`).

## Look

The app follows the Agents window of Cursor / Grok Build, drawn in Flexoki. Keep to these when adding UI:

- Near-monochrome: one filled action per view, in `tx` on `bg` (`buttonClass("primary")`). Color marks state, not decoration.
- Show the selected row or tab with a fill, never a colored border or an underline.
- A thread is one centered column (`threadColumnClass`): the user's messages are cards at its right, as wide as their content up to 80% (`userCardClass`), the agent's replies sit straight on the page at its full width, and what it did in between is one quiet line that opens to its steps (`ActivityGroup`). Show little until the user asks for more.
- Say "finished" by showing nothing: mark only what runs (a pulsing blue dot), waits (a yellow dot) or failed (red text), and keep the words for screen readers with `sr-only`.
- Toolbar and row actions are icons with a tooltip (`withTip`) and an `aria-label`; row actions appear on hover and on keyboard focus.
- Corners: `rounded-2xl` for cards and the composer, `rounded-xl` for frames and popups, `rounded-lg` for rows, tabs, buttons and fields.

## Colors (Flexoki)

The only colors are [Flexoki](https://stephango.com/flexoki)'s: Tailwind's default palette is removed. Views use the semantic colors, which follow `color-scheme` through `light-dark()`, so never write a `dark:` variant and reach for a palette step (`base-850`, `red-400`) only when defining a semantic color.

- `bg`, `bg-2`: the app's background, and a raised or hovered surface on it.
- `side`, `side-2`, `side-3`: the ground of a sidebar, a hovered row, and the selected row. The app draws them, in its main window and in the settings'.
- `ui`, `ui-2`, `ui-3`: borders and control fills. An element filled with `ui` takes a `ui-2` border.
- `tx`, `tx-2`, `tx-3`: primary, secondary and faint text. `tx-3` is too low in contrast to read, so keep it for marks such as chevrons and line numbers.
- `re`, `or`, `ye`, `gr`, `cy`, `bl`, `pu`, `ma`: accents. Blue is for focus, links, checked controls and running, green for success, yellow for warnings and approvals, red for errors, purple for subagents, orange for skills. Pull requests have GitHub's colors instead: green open, gray a draft, purple merged. Never color its icon by its checks, as a red one is closed: the sidebar has a red cross beside it once a check has failed, and nothing while they run or have passed. Text on an accent fill is `text-bg`.
- `<accent>-bg`, `-bg-2`, `-ui`, `-tx` (red, orange, yellow, green, blue and purple): a soft fill, a strong fill, a border and the text for tinted badges, notices and diff lines. Use them together, not an accent with an opacity.
- Outside CSS, the terminal reads the palette in `terminal/lib/terminalTheme.ts`.

# UI kit (`effect/ui/kit`)

Build interactive controls with `effect/ui/kit` rather than raw elements with handlers.

- Buttons: `Button(h, { onPress, props: { disabled, type } })`. Text fields: `Input(h, { onUpdate, props: { value } })`. Keep `<textarea>`, `<details>` and `<hr>` native (the kit has no textarea).
- Tabs, toolbars, menus, collapsibles and radio groups: use the kit's `Tabs`, `Toolbar`, `Menu`, `Collapsible` and `RadioGroup` directly. They are controlled: store their open or selected state in the Model and update it from `onEmit` (`RequestedOpen`/`RequestedClose`, `Selected`, `Picked`, `Toggled`).
- Use the wrappers in `components/kit/` for the common styled cases: `withTip` (a tooltip on a button, replacing `title`), `selectMenu` (a labeled select), `checkbox` (picking items of a list), `withToasts` (the toast viewport the App wraps itself in), `searchField` (a filter over a list), `virtualRows` (a long list of rows of one height), and `CenterState` / `LoadingState` (a pane with nothing to show, or still loading).
- Draw a sent file with `AttachmentView`, whose images enlarge on a click (`thread/AttachedImage.ts`) over the element with `threadPaneClass`.
- Show transient notices (such as "Copied path") with the `ShowToast` Command, not a Model flag. `AppNoDeps` provides `ShowToast.layer` and `Toaster.layer` itself.
- Kit popups (positioners and the toast viewport) are popovers, whose browser box `global.css` resets: give a positioner `z-50` and style the popup inside it. Render tooltip contents only while open, and menu contents only while `mounted` (a closing menu still shows them), so closed popups add no text to the DOM.
- Tests that render components are in `test/components/`, a file per component or, for `App`, per area (`app-tabs`, `app-layout`, ...). What they share is in its `lib/`: `layers.ts` (fake Layers for what a test doesn't use) and `scene.ts` (child props, selects, kit events). The builders are those of `src/fixtures/`.
- In `HtmlScene` tests, kit children are leaves, so you cannot click their parts: drive them with `s.childEmit(Kit, key, Event)` (or `s.givenChild(SelectMenu, key, { open: true })` to render an open select). `HtmlPlay` runs them for real.

# Icons

The icons are hiramake's own, a file each in `src/components/icon/svg`, and the app shows the same files. Before drawing or changing one, read `ICONS.md` in the repository's root. Use `Icon` and `defineIcon` from `src/components/icon/Icon.ts` to render them in the views.

- Import them with ES import attributes (`with { type: "text" }`), so that they work in Rsbuild, Bun tests and TypeScript; never use `?raw`:
  `import settingsSvg from "../icon/svg/settings.svg" with { type: "text" }`. Add a new one to the gallery in `Icon.cases.ts`.
- Render inline with `Icon(h, settingsSvg, { size, label })`, or name one at module scope with `const SettingsIcon = defineIcon(settingsSvg, defaults)` and call `SettingsIcon(h, options?)`.
- `Icon` returns the `h.svg` builder directly, so chain `.class(...)` and `.style(...)` onto it. Icons inherit CSS `color` via `currentColor`.
- Omit `label` for decorative icons (sets `aria-hidden="true"`), and pass `label` for standalone meaningful icons (sets `role="img"` and `aria-label`). Default `size` is `16` (accepts px numbers or CSS lengths such as `"1em"`).
- Show what is under way with `LoadingIcon(h, { size })` (`icon/LoadingIcon.ts`), in `text-bl` where it stands for something that runs, never with a pulsing dot. It is still with reduced motion. A pane that loads has it from `LoadingState`, or `EmptyState` with `loading`. The app draws the same one in the sidebar, the tabs and the git button.
- Draw a file with `FileIcon(h, name)` (`icon/FileIcon.ts`), which picks the icon by the name.
- Use `CloseIcon` from `icon/glyphs.ts` for buttons that close something, rather than "×" text.
- Draw a provider's logo with `ProviderLogo(h, provider, { size, label })` from `components/icon/ProviderLogo.ts`. These are not `Icon`s: they are brand-colored SVG files next to it, imported as URLs (no import attribute) and shown with `<img>`, so they do not follow `currentColor`. Both are the official files, byte for byte: `claude.svg` is "Claude Spark - Clay.svg" from the Anthropic press kit (https://www.anthropic.com/press-kit), and `antigravity.svg` is "Icon - full color" from https://antigravity.google/press. Do not edit, recolor, or minify them: both brands forbid altering their logos. Adjust how they sit in the UI with classes in `ProviderLogo.ts` instead (it crops the margin inside `antigravity.svg` with `object-view-box`).

# UI workbench (component cases)

`bun run workbench` opens a browser page (http://localhost:4210) that shows the UI's components with mock data, without the server.

- Put a component's states in `<Component>.cases.ts` next to it, built with `Case.make(<Component>NoDeps, { ... })` from `effect/ui/testing`. The workbench (`workbench/`) and `test/cases.test.ts` find every `*.cases.ts` on their own.
- Every case must bring all the Layers it needs: fake Commands and Queries from `src/fixtures/`, never `HiramakeClient` (`filesLayer` and `fileQueriesLayer` in `fixtures/files.ts` for a worktree's files). Build data with the fixture builders (`makeThread`, `toolCall`, `makeGitStatus`, ...) and add new builders there rather than in a case file.
- Whole-app cases (`App.cases.ts`) feed the workspace and the threads' timelines through `fixtures/live.ts` (`liveWorkspaceLayer` with `sampleThreadsLayer`, or `liveReplayLayer` for a turn that plays out over time) and answer the child panels' `HiramakeClient` requests with `fakeServerLayer`. Terminals draw scripted output through `terminalSocketLayer` (it replaces `TerminalSocket`, the Reference the terminal mount opens its WebSocket with).
- Use `messages` to reach a state through the real `update` (for example, a draft that is being sent with a Command that never finishes), and `model` only for states no message reaches.
- URLs: `?case=ThreadPanel/streaming` shows one case, `?component=ThreadPanel` shows all of them stacked, `&w=480|720|960|1280` sets the frame width, and `&theme=light|dark` sets `color-scheme` on `:root` so CSS `light-dark()` tokens switch (default `dark`).
- `?page=palette` (the sidebar's "Palette" link) shows every color token from `theme.css` as swatches, a WCAG contrast table of text colors on the backgrounds, the tinted pairs in use, specimens of the shared styles, and a few real cases (`PALETTE_CASES` in `workbench/registry.ts`). Use it when tuning the palette; add a pair to `PAIRS` in `workbench/palette.ts` when a new tinted badge or notice appears.
