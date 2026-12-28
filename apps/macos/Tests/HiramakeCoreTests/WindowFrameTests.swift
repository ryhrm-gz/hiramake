import Foundation
import Testing

@testable import HiramakeCore

/// What the page and the app tell each other, as `test/window.test.ts` has checked it against the protocol.
private struct Fixture {
  let parts: [[String: Any]]
  let actions: [[String: Any]]

  init() throws {
    let json = try #require(JSONSerialization.jsonObject(with: fixtureData("window")) as? [String: [[String: Any]]])
    parts = try #require(json["parts"])
    actions = try #require(json["actions"])
  }
}

/// Every action, in the order of the fixture.
private let actions: [WindowAction] = [
  .createProject,
  .addExistingProject,
  .dismissError,
  .toggleProject(cwd: "/code/app", open: false),
  .createWorktree(projectCwd: "/code/app"),
  .renameProject(cwd: "/code/app", name: "App"),
  .removeProject(cwd: "/code/app"),
  .pickProjectIcon(cwd: "/code/app", icon: nil),
  .selectWorktree(path: "/wt/two"),
  .removeWorktree(path: "/wt/two"),
  .openInEditor(path: "/wt/two"),
  .openInTerminal(path: "/wt/two"),
  .copyPath("/wt/two"),
  .runSetup(path: "/wt/two"),
  .selectTab(key: "t2"),
  .moveTab(key: "t1", to: 2),
  .closeTab(key: "t1"),
  .newTab,
  .replaceThread,
  .newFullPanelTerminal,
  .selectFullPanelTab(.changes),
  .closeFullPanelTab(nil),
  .pickGitOperation("commit"),
  .newPanelTerminal,
  .selectPanelTab(.files),
  .closePanelTab(nil),
  .togglePanel,
  .toggleFullPanel,
  .toggleTerminal,
  .toggleRun(id: "r1"),
  .composer(id: "t1", .edit(text: "hi", edit: 4)),
  .composer(id: "t1", .addFile(key: "k3", name: "b.png")),
  .composer(id: "t1", .uploadedFile(key: "k3", shot)),
  .composer(id: "t1", .failedUpload(key: "k3", message: "down")),
  .composer(id: "t1", .rejectFiles(message: "too large")),
  .composer(id: "t1", .removeFile(key: "k1")),
  .composer(id: "t1", .pickModel(.antigravity, "gemini")),
  .composer(id: "t1", .pickEffort("high")),
  .composer(id: "t1", .submit(.queue)),
  .composer(id: "t1", .interrupt),
  .composer(id: "t1", .compact),
  .closeGitPrompt(id: "m1"),
  .closeCommentForm(id: "c1"),
  .submitComment(id: "c1", "Does it?", send: true),
  .closeMenu(id: "s1"),
  .pickMenuItem(id: "s1", "t-2"),
]

private let shot = Attachment(id: "att-1", name: "shot.png", mimeType: "image/png", size: 2048)

@MainActor
private func frameWithEveryPart() throws -> WindowFrame {
  let frame = WindowFrame()
  for part in try Fixture().parts { try frame.receive(JSONSerialization.data(withJSONObject: part)) }
  return frame
}

@Test func aPullRequestIsNamedWithItsState() {
  func label(_ state: WorktreeGitState.PullRequest.State) -> String {
    WorktreeGitState.PullRequest(number: 12, state: state, checksFailed: true).label
  }
  #expect(label(.open) == "プルリクエスト #12")
  #expect(label(.draft) == "プルリクエスト #12（ドラフト）")
  #expect(label(.merged) == "プルリクエスト #12（マージ済み）")
}

@MainActor
@Test func thePageTellsEachPart() throws {
  let frame = try frameWithEveryPart()
  let sidebar = try #require(frame.sidebar)
  #expect(sidebar.projects.map(\.disambiguator) == ["code", nil])
  #expect(sidebar.projects[0].worktrees.compactMap(\.setupStatus) == SidebarState.Worktree.SetupStatus.allCases)
  // A project's own worktree has its path.
  #expect(sidebar.projects[0].id != sidebar.projects[0].worktrees[0].id)
  #expect(frame.git["/wt/two"]?.changedFiles == 3)
  #expect(frame.git["/wt/two"]?.pullRequest?.checksFailed == true)
  #expect(frame.tabBar?.tabs.map(\.provider) == [.claude, .antigravity, nil])
  #expect(frame.tabBar?.panel?.tabs.active == .files)
  #expect(frame.gitButton?.main.value == "commitAndPush")
  #expect(frame.sidePanel?.tabs.items == [.changes, .pullRequest, .files, .history, .run, .resources, .terminal(1), .terminal(12)])
  #expect(frame.panelButtons?.terminalRunning == true && frame.panelButtons?.runs.map(\.running) == [true, false])
  let composer = try #require(frame.composer)
  #expect(composer.id == "t1" && composer.state.variant == .start && composer.state.provider == .claude)
  let draft = composer.state.draft
  #expect(draft.text == "/review @src/a.ts\n\n> It works.\n\nDoes it?" && draft.edit == 3)
  #expect(draft.quotes == ["> It works."] && draft.submits == 1)
  #expect(composer.state.draft.attachments.map(\.attachment) == [shot, nil])
  let menu = composer.state.modelMenu
  #expect(menu.agents.map(\.provider) == ProviderKind.allCases)
  #expect(composer.state.context == ContextUsage(
    usedTokens: 103_540, maxTokens: 167_000, autoCompact: true,
    parts: .init(tools: 55_500, conversation: 34_040, system: 8_000, memory: 6_000)))
  #expect(composer.state.mentionable.map(\.provider) == [.antigravity])
  #expect(composer.state.threads == [ThreadName(threadId: "t-2", title: "Fix the login", provider: .claude)])
  #expect(menu.modelLabel == "Opus" && menu.effortLabel == nil && !menu.isFixed)
  #expect(frame.composerPlaces["t1"] == ComposerPlace(
        x: 286.5, y: 600, width: 720, height: 96, covered: false,
        pane: PagePlace(x: 260, y: 52, width: 773, height: 660)))
  let prompt = try #require(frame.gitPrompt)
  #expect(prompt.id == "m1" && prompt.state.text == "# コミット\n\n変更をコミットする。")
  #expect(prompt.state.button.frame == CGRect(x: 276.5, y: 320, width: 20, height: 20))
  let form = try #require(frame.commentForms["c1"])
  #expect(form.passage == "It works." && form.end.frame == CGRect(x: 512.5, y: 240, width: 0, height: 22) && form.canSend)
  let open = try #require(frame.menu)
  #expect(open.id == "s1" && open.state.side == .top && open.state.width == 344)
  #expect(open.state.groups.map { $0.map(\.value) } == [["new-thread"], ["t-2", "b", "notice"]])
  #expect(open.state.groups[0][0].icon == .plus && open.state.groups[1][0].thread?.place == "app · fix/login")
  #expect(open.state.groups[1].map(\.picked) == [false, true, false])
  #expect(open.state.groups[1].map(\.enabled) == [true, true, false])
}

/// The page tells of the prompt `id`, or that it is gone.
@MainActor
private func tellPrompt(_ frame: WindowFrame, _ id: String, isOpen: Bool = true) throws {
  let button = #"{ "x": 0, "y": 0, "width": 20, "height": 20 }"#
  let state = isOpen ? #"{ "text": "Commit.", "button": \#(button) }"# : "null"
  try frame.receive(Data(#"{ "part": "GitPrompt", "id": "\#(id)", "state": \#(state) }"#.utf8))
}

@MainActor
@Test func aGitPromptThatWasClosedStaysSoUntilThePageOpensItAgain() throws {
  let frame = WindowFrame()
  try tellPrompt(frame, "m1")
  frame.perform(.closeGitPrompt(id: "m1"))
  #expect(frame.gitPrompt == nil)
  // The page has not heard of it yet.
  try tellPrompt(frame, "m1")
  #expect(frame.gitPrompt == nil)
  try tellPrompt(frame, "m1", isOpen: false)
  try tellPrompt(frame, "m1")
  #expect(frame.gitPrompt?.id == "m1")
}

@MainActor
@Test func aGitPromptClosesTheOneBefore() throws {
  let frame = WindowFrame()
  var sent: [WindowAction] = []
  frame.send = { sent.append($0) }
  try tellPrompt(frame, "m1")
  try tellPrompt(frame, "m2")
  #expect(sent == [.closeGitPrompt(id: "m1")])
  try tellPrompt(frame, "m1", isOpen: false)
  #expect(frame.gitPrompt?.id == "m2")
}

/// The page tells of the menu `id`, or that it is gone.
@MainActor
private func tellMenu(_ frame: WindowFrame, _ id: String, isOpen: Bool = true) throws {
  let button = #"{ "x": 0, "y": 0, "width": 20, "height": 20 }"#
  let state = isOpen ? #"{ "groups": [], "width": null, "side": "bottom", "button": \#(button) }"# : "null"
  try frame.receive(Data(#"{ "part": "Menu", "id": "\#(id)", "state": \#(state) }"#.utf8))
}

@MainActor
@Test(arguments: [WindowAction.closeMenu(id: "s1"), .pickMenuItem(id: "s1", "a")])
func aMenuIsGoneAtOnceAndUntilThePageOpensItAgain(action: WindowAction) throws {
  let frame = WindowFrame()
  var sent: [WindowAction] = []
  frame.send = { sent.append($0) }
  try tellMenu(frame, "s1")
  frame.perform(action)
  #expect(frame.menu == nil && sent == [action])
  // The page has not heard of it yet.
  try tellMenu(frame, "s1")
  #expect(frame.menu == nil)
  try tellMenu(frame, "s1", isOpen: false)
  try tellMenu(frame, "s1")
  #expect(frame.menu?.id == "s1")
}

@MainActor
@Test func aCommentFormStaysUntilThePageClosesIt() throws {
  let frame = try frameWithEveryPart()
  func tell(_ id: String, _ state: String) throws {
    try frame.receive(Data(#"{ "part": "CommentForm", "id": "\#(id)", "state": \#(state) }"#.utf8))
  }
  try tell("c2", #"{ "passage": "+a", "end": { "x": 0, "y": 0, "width": 0, "height": 20 }, "canSend": false }"#)
  frame.perform(.closeCommentForm(id: "c1"))
  #expect(frame.commentForms.keys.sorted() == ["c1", "c2"])
  try tell("c1", "null")
  #expect(frame.commentForms.keys.sorted() == ["c2"])
}

@MainActor
@Test func theComposerOfTheTabBeforeDoesNotTakeAwayTheNext() throws {
  let frame = try frameWithEveryPart()
  let part = try #require(Fixture().parts.first { $0["part"] as? String == "Composer" })
  let next = part.merging(["id": "t2"]) { $1 }
  try frame.receive(JSONSerialization.data(withJSONObject: next))
  try frame.receive(Data(#"{ "part": "Composer", "id": "t1", "state": null }"#.utf8))
  #expect(frame.composer?.id == "t2")
  try frame.receive(Data(#"{ "part": "Composer", "id": "t2", "state": null }"#.utf8))
  #expect(frame.composer == nil)
  try frame.receive(Data(#"{ "part": "ComposerPlace", "id": "t1", "state": null }"#.utf8))
  #expect(frame.composerPlaces.isEmpty)
}

@MainActor
@Test func thePageHasAMessageSentOnceForEachTimeItAsks() throws {
  let frame = try frameWithEveryPart()
  let shown = try #require(frame.composer)
  // Also if it has asked before the composer was there.
  #expect(shown.state.draft.submits == 1 && frame.takeSubmit(of: shown))
  #expect(!frame.takeSubmit(of: shown))
  // The page starts over once it is loaded anew.
  frame.reset()
  #expect(frame.takeSubmit(of: shown))
}

@MainActor
@Test func aPassageThatThePageAddsIsToldOfOnce() throws {
  let frame = try frameWithEveryPart()
  let shown = try #require(frame.composer)
  #expect(!shown.state.draft.quotes.isEmpty && frame.takeQuote(of: shown))
  #expect(!frame.takeQuote(of: shown))
}

@MainActor
@Test func aMessageIsSentOnceItsFilesAreThere() throws {
  let state = try #require(try frameWithEveryPart().composer?.state)
  // `log.txt` is still on its way.
  #expect(!state.canSend("hi"))
  #expect(state.takesFiles)
  let composer = try #require(try Fixture().parts.first { $0["part"] as? String == "Composer" })
  var told = try #require(composer["state"] as? [String: Any])
  var draft = try #require(told["draft"] as? [String: Any])
  draft["attachments"] = Array(try #require(draft["attachments"] as? [Any]).dropLast())
  told["draft"] = draft
  let ready = try JSONDecoder().decode(ComposerState.self, from: JSONSerialization.data(withJSONObject: told))
  #expect(ready.draft.attachments.count == 1 && ready.canSend("hi"))
}

@MainActor
@Test func theEmptyTextBoxSaysWhatToWrite() throws {
  let state = try #require(try frameWithEveryPart().composer?.state)
  #expect(state.placeholder == "追加の指示を入力…")
}

@MainActor
@Test func theRunningTurnTellsItsTime() throws {
  let state = try #require(try frameWithEveryPart().composer?.state)
  let start = try Date("2026-12-24T09:00:00Z", strategy: .iso8601)
  #expect(state.running)
  #expect(state.elapsed(at: start.addingTimeInterval(139.9)) == "2:19")
  #expect(state.elapsed(at: start.addingTimeInterval(3725)) == "1:02:05")
  #expect(state.elapsed(at: start.addingTimeInterval(-1)) == "0:00")
}

@Test func aComposerThatGrowsKeepsItsPlace() {
  let place = ComposerPlace(
    x: 10, y: 500, width: 700, height: 100, covered: false, pane: PagePlace(x: 0, y: 0, width: 720, height: 620))
  #expect(place.frame(height: 140, variant: .reply) == CGRect(x: 10, y: 460, width: 700, height: 140))
  #expect(place.frame(height: 140, variant: .start) == CGRect(x: 10, y: 480, width: 700, height: 140))
}

@MainActor
@Test func aPartThatIsGoneIsNotShown() throws {
  let frame = try frameWithEveryPart()
  try frame.receive(Data(#"{ "part": "WorktreeGit", "id": "/wt/two", "state": null }"#.utf8))
  #expect(frame.git.isEmpty)
  try frame.receive(Data(#"{ "part": "TabBar", "id": "", "state": null }"#.utf8))
  #expect(frame.tabBar == nil)
  #expect(frame.sidebar != nil)

  frame.reset()
  #expect(frame.sidebar == nil && frame.gitButton == nil && frame.sidePanel == nil && frame.panelButtons == nil)
  #expect(frame.composer == nil && frame.composerPlaces.isEmpty && frame.gitPrompt == nil)
  #expect(frame.commentForms.isEmpty && frame.menu == nil)
  #expect(throws: (any Error).self) { try frame.receive(Data(#"{ "part": "Footer", "id": "", "state": null }"#.utf8)) }
}

@Test func anActionIsSentAsThePageTakesIt() throws {
  let expected = try Fixture().actions
  #expect(expected.count == actions.count)
  for (action, expected) in zip(actions, expected) {
    let id = action.id
    let (part, action) = action.message
    #expect(["part": part.rawValue, "id": id, "action": action] as NSDictionary == expected as NSDictionary)
  }
}

@MainActor
@Test func whatIsPickedOrMovedShowsAtOnce() throws {
  let frame = try frameWithEveryPart()
  var sent: [WindowAction] = []
  frame.send = { sent.append($0) }
  for action in actions { frame.perform(action) }
  #expect(sent == actions)
  #expect(frame.sidebar?.projects[0].collapsed == true)
  #expect(frame.sidebar?.activePath == "/wt/two")
  #expect(frame.tabBar?.activeKey == "t2")
  #expect(frame.tabBar?.panel == .init(
    tabs: .init(items: [.changes, .files], active: .changes), front: true,
    order: ["changes", "t2", "t1", "new-1", "files"]))
  #expect(frame.sidePanel?.tabs.active == .files)

  // A tab that is not open yet is the page's to open, and one that is gone stays gone.
  frame.perform(.selectFullPanelTab(.terminal(1)))
  #expect(frame.tabBar?.panel?.tabs.active == .changes)
  frame.perform(.moveTab(key: "gone", to: 0))
  #expect(frame.tabBar?.panel?.order == ["changes", "t2", "t1", "new-1", "files"])
  // Those of the side panel move among the threads' too.
  frame.perform(.moveTab(key: "files", to: 1))
  #expect(frame.tabBar?.panel?.order == ["changes", "files", "t2", "t1", "new-1"])
}

@MainActor
@Test func theThreadsTabsMoveAndTheLauncherStaysLast() throws {
  let frame = WindowFrame()
  func tell(panel: String) throws {
    let tabs = ["t1", "t2"].map {
      #"{ "key": "\#($0)", "title": "", "naming": false, "provider": null, "running": false, "approvals": 0, "unread": false }"#
    }.joined(separator: ",")
    let state = #"{ "path": "/a", "activeKey": "t1", "tabs": [\#(tabs)], "panel": \#(panel) }"#
    try frame.receive(Data(#"{ "part": "TabBar", "id": "", "state": \#(state) }"#.utf8))
  }
  try tell(panel: "null")
  frame.perform(.moveTab(key: "t1", to: 1))
  #expect(frame.tabBar?.tabs.map(\.key) == ["t2", "t1"])

  try tell(panel: #"{ "tabs": { "items": [], "active": null }, "front": true, "order": ["t1", "t2"] }"#)
  frame.perform(.moveTab(key: "t1", to: 1))
  let bar = try #require(frame.tabBar)
  #expect(bar.items.last == .panel(nil) && bar.items.count == 3 && bar.panel?.order == ["t2", "t1"])
  frame.perform(.moveTab(key: "t1", to: 2))
  #expect(frame.tabBar?.panel?.order == ["t2", "t1"])
}

@MainActor
@Test func onlyAShownThreadThatDoesNotRunCanBeReplaced() throws {
  let frame = try frameWithEveryPart()
  frame.perform(.selectTab(key: "t2"))
  #expect(frame.tabBar?.canReplaceThread == true)
  frame.perform(.selectFullPanelTab(.changes))
  #expect(frame.tabBar?.canReplaceThread == false)
  // It runs.
  frame.perform(.selectTab(key: "t1"))
  #expect(frame.tabBar?.canReplaceThread == false)
  frame.perform(.selectTab(key: "new-1"))
  #expect(frame.tabBar?.canReplaceThread == false)
}

@MainActor
@Test func aCommandIsForWhatIsShown() throws {
  let frame = try frameWithEveryPart()
  // The files are in front, of `t1`, the changes, `t2`, `new-1` and the files.
  frame.perform(.selectFullPanelTab(.files))
  #expect(frame.action(for: .closeTab) == .closeFullPanelTab(.files))
  #expect(frame.action(for: .nextTab) == .selectTab(key: "t1"))
  #expect(frame.action(for: .previousTab) == .selectTab(key: "new-1"))
  #expect(frame.action(for: .replaceThread) == nil)

  frame.perform(.selectTab(key: "t2"))
  #expect(frame.action(for: .closeTab) == .closeTab(key: "t2"))
  #expect(frame.action(for: .nextTab) == .selectTab(key: "new-1"))
  #expect(frame.action(for: .previousTab) == .selectFullPanelTab(.changes))
  #expect(frame.action(for: .replaceThread) == .replaceThread)
  #expect(frame.action(for: .toggleTerminal) == .toggleTerminal)
  // Which of the two is for the user to pick.
  #expect(frame.action(for: .toggleRun) == nil)
}

@MainActor
@Test func closingATabIsForThePaneTheUserIsIn() throws {
  let frame = try frameWithEveryPart()
  func tellPanel(open: Bool, active: String?) throws {
    let tabs = active.map { #"{ "items": ["\#($0)"], "active": "\#($0)" }"# } ?? #"{ "items": [], "active": null }"#
    try frame.receive(
      Data(#"{ "part": "SidePanel", "id": "", "state": { "open": \#(open), "width": 520, "tabs": \#(tabs) } }"#.utf8))
  }
  frame.perform(.selectTab(key: "t2"))
  try tellPanel(open: true, active: "terminal-1")
  #expect(frame.action(for: .closeTab) == .closeTab(key: "t2"))
  // As the page tells of a press in the terminal.
  frame.pane = .panel
  #expect(frame.action(for: .closeTab) == .closePanelTab(.terminal(1)))
  // Without tabs it is the launcher's, which closes the panel.
  try tellPanel(open: true, active: nil)
  #expect(frame.action(for: .closeTab) == .closePanelTab(nil))

  frame.perform(.composer(id: "t2", .edit(text: "hi", edit: 1)))
  #expect(frame.action(for: .closeTab) == .closeTab(key: "t2"))
  frame.perform(.selectPanelTab(nil))
  #expect(frame.action(for: .closeTab) == .closePanelTab(nil))
  // What only comes from the page, as an upload that ends, says nothing of where the user is.
  frame.perform(.composer(id: "t2", .failedUpload(key: "k", message: "down")))
  #expect(frame.pane == .panel)

  try tellPanel(open: false, active: nil)
  #expect(frame.action(for: .closeTab) == .closeTab(key: "t2"))
  // Open again, it is not where the user is yet.
  try tellPanel(open: true, active: "files")
  #expect(frame.action(for: .closeTab) == .closeTab(key: "t2"))
}

@MainActor
@Test func aCommandWithNothingToDoItOnIsOff() throws {
  let frame = WindowFrame()
  #expect(ShortcutCommand.allCases.allSatisfy { frame.action(for: $0) == nil })
  // The only tab there is.
  let tab = #"""
    { "key": "t1", "title": "", "naming": false, "provider": "claude", "running": false, "approvals": 0, "unread": false }
    """#
  try frame.receive(
    Data(
      #"{ "part": "TabBar", "id": "", "state": { "path": "/a", "activeKey": "t1", "tabs": [\#(tab)], "panel": null } }"#.utf8))
  #expect(frame.action(for: .newTab) == .newTab && frame.action(for: .replaceThread) == .replaceThread)
  #expect([.closeTab, .nextTab, .previousTab].allSatisfy { frame.action(for: $0) == nil })
}

@MainActor
@Test(arguments: [(false, false, true, false), (true, false, true, true), (true, true, false, true)])
func theSidePanelsCommandsGoByItsButtons(open: Bool, full: Bool, canToggle: Bool, canResize: Bool) throws {
  let frame = WindowFrame()
  let state = #"{ "open": \#(open), "full": \#(full), "terminalRunning": false, "runs": [] }"#
  try frame.receive(Data(#"{ "part": "PanelButtons", "id": "", "state": \#(state) }"#.utf8))
  #expect((frame.action(for: .togglePanel) != nil) == canToggle)
  #expect((frame.action(for: .toggleFullPanel) != nil) == canResize)
  // The project has no command to run.
  #expect(frame.action(for: .toggleRun) == nil)
}

@MainActor
@Test func theOnlyRunCommandIsStartedByItsShortcut() throws {
  let frame = WindowFrame()
  let run = #"{ "runId": "r1", "name": "Dev", "running": false }"#
  let state = #"{ "open": false, "full": false, "terminalRunning": false, "runs": [\#(run)] }"#
  try frame.receive(Data(#"{ "part": "PanelButtons", "id": "", "state": \#(state) }"#.utf8))
  #expect(frame.action(for: .toggleRun) == .toggleRun(id: "r1"))
}

@Test func aPanelWithoutTabsHasItsLauncher() {
  #expect(SidePanelTabs(items: [], active: nil).shown == [nil])
  #expect(SidePanelTabs(items: [.files], active: .files).shown == [.files])
}

@Test func theTerminalsAreToldApartByTheOrderTheyWereOpenedIn() {
  let tabs = SidePanelTabs(items: [.terminal(7), .files, .terminal(3)], active: .files)
  #expect(tabs.items.map(tabs.title) == ["ターミナル 2", "ファイル", "ターミナル"])
  #expect(["terminal-", "terminal-x", "tasks"].allSatisfy { SidePanelTab(rawValue: $0) == nil })
}

@Test(arguments: [(520.0, 1400.0, 520.0), (900, 1200, 540), (520, 700, 340), (100, 1400, 340)])
func theSidePanelLeavesRoomForTheChat(width: Double, window: Double, expected: Double) {
  let state = SidePanelState(open: true, width: width, tabs: .init(items: [], active: nil))
  #expect(state.width(inWindowOf: window) == expected)
}
