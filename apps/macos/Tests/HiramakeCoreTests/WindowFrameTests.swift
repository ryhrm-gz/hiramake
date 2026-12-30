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
  .createRepository,
  .addExistingRepository,
  .dismissError,
  .toggleRepository(cwd: "/code/app", open: false),
  .createWorktree(repositoryCwd: "/code/app"),
  .renameRepository(cwd: "/code/app", name: "App"),
  .removeRepository(cwd: "/code/app"),
  .pickRepositoryIcon(cwd: "/code/app", icon: nil),
  .createProject,
  .renameProject(projectId: "p1", name: "Login"),
  .pauseProject(projectId: "p1"),
  .resumeProject(projectId: "p1"),
  .deleteProject(projectId: "p1"),
  .selectWorktree(path: "/wt/two"),
  .removeWorktree(path: "/wt/two"),
  .openInEditor(path: "/wt/two"),
  .openInTerminal(path: "/wt/two"),
  .copyPath("/wt/two"),
  .runSetup(path: "/wt/two"),
  .focusPane(pane: "pane-0"),
  .selectTab(pane: "pane-0", key: "t2"),
  .moveTab(pane: "pane-0", key: "t1", to: 2),
  .dropTab(pane: "pane-0", key: "files", side: .right),
  .closeTab(pane: "pane-0", key: "t1"),
  .newThread(pane: "pane-0"),
  .replaceThread(pane: "pane-0"),
  .pickTool(pane: "pane-0", .terminal),
  .pickGitOperation("commit"),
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
  .projectForm(.edit(name: "設定", goal: "")),
  .projectForm(.toggleRepository(id: "r2", picked: true)),
  .projectForm(.addRepository),
  .projectForm(.pickModel(.antigravity, "gemini")),
  .projectForm(.pickEffort("high")),
  .projectForm(.submit),
  .projectForm(.close),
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
  func label(_ state: WorktreeGitState.PullRequest.State, in language: AppLanguage) -> String {
    WorktreeGitState.PullRequest(number: 12, state: state, checksFailed: true).label(in: language)
  }
  #expect(label(.open, in: .en) == "Pull Request #12")
  #expect(label(.draft, in: .en) == "Pull Request #12 (Draft)")
  #expect(label(.merged, in: .en) == "Pull Request #12 (Merged)")
  #expect(label(.open, in: .ja) == "プルリクエスト #12")
  #expect(label(.draft, in: .ja) == "プルリクエスト #12（ドラフト）")
  #expect(label(.merged, in: .ja) == "プルリクエスト #12（マージ済み）")
}

@MainActor
@Test func thePageTellsEachPart() throws {
  let frame = try frameWithEveryPart()
  let sidebar = try #require(frame.sidebar)
  #expect(sidebar.repositories.map(\.disambiguator) == ["code", nil])
  #expect(sidebar.repositories[0].worktrees.compactMap(\.setupStatus) == SidebarState.Worktree.SetupStatus.allCases)
  // A repository's own worktree has its path.
  #expect(sidebar.repositories[0].id != sidebar.repositories[0].worktrees[0].id)
  #expect(sidebar.projects.map(\.name) == ["ログインの改善", "Docs"] && sidebar.projects.map(\.paused) == [false, true])
  #expect(sidebar.repositories[1].worktrees.prefix(6).map(\.projectStatus) == ProjectThreadStatus.allCases)
  #expect(sidebar.repositories[0].worktrees.allSatisfy { $0.projectStatus == nil })
  #expect(frame.git["/wt/two"]?.changedFiles == 3)
  #expect(frame.git["/wt/two"]?.pullRequest?.checksFailed == true)
  #expect(frame.git["/wt/two"]?.standing == .conflicts && frame.runs["/wt/two"]?.names == ["dev"])
  let pane = try #require(frame.pane("pane-0")?.state)
  #expect(pane.tabs.prefix(3).map(\.provider) == [.claude, .antigravity, nil])
  let files = ["src/Git.ts", "package.json", "docs/図.png", "bun.lock", "mise.toml", "README.md"].map(ToolTab.file)
  #expect(
    pane.tabs.compactMap(\.tool)
      == [.changes, .pullRequest, .files, .history, .run, .projectThreads, .projectMemos, .projectSettings]
      + [.terminal(1), .terminal(12)] + files)
  #expect(pane.tabs.compactMap(\.file) == FileKind.allCases)
  #expect(pane.activeKey == "t1" && pane.focused && pane.top && !pane.alone && !pane.project)
  #expect(frame.panePlaces["pane-0"]?.frame == CGRect(x: 260, y: 0, width: 773, height: 712))
  #expect(frame.gitButton?.main.value == "commitAndPush")
  #expect(frame.toolbarButtons?.runs.map(\.running) == [true, false])
  let composer = try #require(frame.composer("t1"))
  #expect(composer.id == "t1" && composer.state.variant == .start && composer.state.provider == .claude)
  #expect(composer.state.role == .lead)
  let draft = composer.state.draft
  #expect(draft.text == "/review @src/a.ts\n\n> It works.\n\nDoes it?" && draft.edit == 3)
  #expect(draft.quotes == ["> It works."] && draft.submits == 1)
  #expect(composer.state.draft.attachments.map(\.attachment) == [shot, nil])
  let menu = composer.state.modelMenu
  #expect(menu.agents.map(\.provider) == ProviderKind.allCases)
  #expect(composer.state.context == ContextUsage(
    usedTokens: 103_540, maxTokens: 167_000, autoCompact: true,
    parts: .init(tools: 55_500, conversation: 34_040, system: 8_000, memory: 6_000)))
  #expect(composer.state.usageLines == [UsageStopLine(window: .fiveHour, remaining: 10)])
  #expect(composer.state.mentionable.map(\.provider) == [.antigravity])
  #expect(composer.state.threads == [ThreadName(threadId: "t-2", title: "Fix the login", provider: .claude)])
  #expect(composer.state.terminals.map(\.name) == ["terminal-1", "run-dev", "run-test"])
  #expect(composer.state.terminals.map(\.run) == [nil, .running, .exited])
  #expect(menu.modelLabel == "Opus" && menu.effortLabel == nil && !menu.isFixed)
  #expect(frame.composerPlaces["t1"] == ComposerPlace(
        x: 286.5, y: 600, width: 720, height: 96, covered: false,
        pane: PagePlace(x: 260, y: 52, width: 773, height: 660)))
  let prompt = try #require(frame.gitPrompt)
  #expect(prompt.id == "m1" && prompt.state.text == "# コミット\n\n変更をコミットする。")
  #expect(prompt.state.button.frame == CGRect(x: 276.5, y: 320, width: 20, height: 20))
  let form = try #require(frame.commentForms["c1"])
  #expect(form.passage == "It works." && form.end.frame == CGRect(x: 512.5, y: 240, width: 0, height: 22) && form.canSend)
  let project = try #require(frame.projectForm)
  #expect(project.name == "設定画面" && project.goal == "新しい部品だけで書く" && !project.creating)
  #expect(project.repositories.map(\.name) == ["app", "docs"] && project.repositories.map(\.picked) == [true, false])
  #expect(project.modelMenu.modelLabel == "Opus" && project.modelMenu.effortLabel == "High")
  #expect(project.error == "Claude Code が見つかりません")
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
@Test func aProjectNeedsANameAndARepository() throws {
  let part = try #require(try Fixture().parts.first { $0["part"] as? String == "ProjectForm" })
  func form(_ change: [String: Any] = [:]) throws -> ProjectFormState {
    let state = try #require(part["state"] as? [String: Any]).merging(change) { $1 }
    return try JSONDecoder().decode(ProjectFormState.self, from: JSONSerialization.data(withJSONObject: state))
  }
  func repository(_ name: String, picked: Bool) -> [String: Any] {
    ["repositoryId": name, "name": name, "folder": "~/\(name)", "picked": picked]
  }
  #expect(try form().canCreate(named: "設定"))
  // By what is typed, not by what the page has of it.
  #expect(try !form().canCreate(named: " "))
  #expect(try !form(["creating": true]).canCreate(named: "設定"))
  #expect(try !form(["connected": false]).canCreate(named: "設定"))

  let none = try form(["repositories": [repository("app", picked: false)]])
  #expect(!none.canCreate(named: "設定") && none.pickedLabel(in: .ja) == nil)
  let several = try form(["repositories": ["app", "docs", "web"].map { repository($0, picked: $0 != "app") }])
  #expect(several.pickedLabel(in: .ja) == "docs ほか 1 件" && several.pickedLabel(in: .en) == "docs and 1 more")
  #expect(try form().pickedLabel(in: .ja) == "app")
}

@MainActor
@Test func eachPaneCanShowAComposer() throws {
  let frame = try frameWithEveryPart()
  let part = try #require(Fixture().parts.first { $0["part"] as? String == "Composer" })
  let next = part.merging(["id": "t2"]) { $1 }
  try frame.receive(JSONSerialization.data(withJSONObject: next))
  #expect(frame.composers.map(\.id) == ["t1", "t2"])
  try frame.receive(Data(#"{ "part": "Composer", "id": "t1", "state": null }"#.utf8))
  #expect(frame.composers.map(\.id) == ["t2"] && frame.composer("t1") == nil)
  try frame.receive(Data(#"{ "part": "Composer", "id": "t2", "state": null }"#.utf8))
  #expect(frame.composers.isEmpty)
  try frame.receive(Data(#"{ "part": "ComposerPlace", "id": "t1", "state": null }"#.utf8))
  #expect(frame.composerPlaces.isEmpty)
}

@MainActor
@Test func thePageHasAMessageSentOnceForEachTimeItAsks() throws {
  let frame = try frameWithEveryPart()
  let shown = try #require(frame.composer("t1"))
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
  let shown = try #require(frame.composer("t1"))
  #expect(!shown.state.draft.quotes.isEmpty && frame.takeQuote(of: shown))
  #expect(!frame.takeQuote(of: shown))
}

@MainActor
@Test func aMessageIsSentOnceItsFilesAreThere() throws {
  let state = try #require(try frameWithEveryPart().composer("t1")?.state)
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
  let part = try #require(try Fixture().parts.first { $0["part"] as? String == "Composer" })
  func placeholder(_ change: [String: Any], in language: AppLanguage = .en) throws -> String {
    let state = try #require(part["state"] as? [String: Any]).merging(change) { $1 }
    return try JSONDecoder().decode(ComposerState.self, from: JSONSerialization.data(withJSONObject: state))
      .placeholder(in: language)
  }
  // The turn that runs comes first, whatever the thread is in its project.
  #expect(try placeholder([:]) == "Send a follow-up…")
  #expect(try placeholder([:], in: .ja) == "追加の指示を入力…")
  let quiet: [String: Any] = ["turnStartedAt": NSNull()]
  func quietly(_ role: Any, _ variant: String) throws -> String {
    try placeholder(quiet.merging(["role": role, "variant": variant]) { $1 })
  }
  let strings = AppLanguage.en.strings.composer
  #expect(try quietly(NSNull(), "start") == strings.placeholderStart)
  #expect(try quietly(NSNull(), "reply") == strings.placeholderReply(provider: "Claude"))
  #expect(try quietly("lead", "reply") == strings.placeholderLead)
  #expect(try quietly("member", "reply") == strings.placeholderMember)
}

@MainActor
@Test func theRunningTurnTellsItsTime() throws {
  let state = try #require(try frameWithEveryPart().composer("t1")?.state)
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
  try frame.receive(Data(#"{ "part": "Pane", "id": "pane-0", "state": null }"#.utf8))
  #expect(frame.panes.isEmpty && frame.focusedPane == nil)
  #expect(frame.sidebar != nil)

  frame.reset()
  #expect(frame.sidebar == nil && frame.gitButton == nil && frame.toolbarButtons == nil && frame.panePlaces.isEmpty)
  #expect(frame.composers.isEmpty && frame.composerPlaces.isEmpty && frame.gitPrompt == nil)
  #expect(frame.commentForms.isEmpty && frame.projectForm == nil && frame.menu == nil)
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

/// The page tells of a pane with these tabs, of threads that don't run.
@MainActor
private func tellPane(
  _ frame: WindowFrame, _ id: String, tabs: [String], active: String?, focused: Bool = true, top: Bool = true,
  alone: Bool = false, project: Bool = false
) throws {
  let items = tabs.map { key in
    let tool = ToolTab(rawValue: key).map { #""\#($0.rawValue)""# } ?? "null"
    let provider = tool == "null" && !key.hasPrefix("new-") ? #""claude""# : "null"
    return #"""
      { "key": "\#(key)", "title": "", "naming": false, "tool": \#(tool), "provider": \#(provider), "running": false,
        "approvals": 0, "unread": false, "failed": false }
      """#
  }.joined(separator: ",")
  let state = #"""
    { "path": "/a", "project": \#(project), "activeKey": \#(active.map { #""\#($0)""# } ?? "null"), "tabs": [\#(items)], "focused": \#(focused),
      "top": \#(top), "alone": \#(alone) }
    """#
  try frame.receive(Data(#"{ "part": "Pane", "id": "\#(id)", "state": \#(state) }"#.utf8))
}

@MainActor
private func tellPlace(_ frame: WindowFrame, _ id: String, _ place: CGRect) throws {
  let state = #"{ "x": \#(place.minX), "y": \#(place.minY), "width": \#(place.width), "height": \#(place.height) }"#
  try frame.receive(Data(#"{ "part": "PanePlace", "id": "\#(id)", "state": \#(state) }"#.utf8))
}

@MainActor
@Test func whatIsPickedOrMovedShowsAtOnce() throws {
  let frame = try frameWithEveryPart()
  var sent: [WindowAction] = []
  frame.send = { sent.append($0) }
  // The pane is the one the user is in already, which the page knows.
  let told = actions.filter { $0 != .focusPane(pane: "pane-0") }
  for action in actions { frame.perform(action) }
  #expect(sent == told)
  #expect(frame.sidebar?.repositories[0].collapsed == true)
  #expect(frame.sidebar?.projects[0].name == "Login")
  #expect(frame.sidebar?.activePath == "/wt/two")
  let pane = try #require(frame.pane("pane-0")?.state)
  #expect(pane.activeKey == "t2")
  // What is closed, opened or dropped is the page's to show.
  #expect(pane.tabs.prefix(4).map(\.key) == ["t2", "new-1", "t1", "changes"] && pane.tabs.count == 19)

  // A tab that is not open is the page's to open, and one that is gone stays gone.
  frame.perform(.selectTab(pane: "pane-0", key: "terminal-3"))
  #expect(frame.pane("pane-0")?.state.activeKey == "t2")
  sent = []
  frame.perform(.moveTab(pane: "pane-0", key: "gone", to: 0))
  frame.perform(.moveTab(pane: "pane-1", key: "t1", to: 0))
  #expect(sent.isEmpty && frame.pane("pane-0")?.state.tabs.map(\.key) == pane.tabs.map(\.key))
}

@MainActor
@Test func theUserIsInThePaneWhoseTabOrComposerTheyPicked() throws {
  let frame = WindowFrame()
  var sent: [WindowAction] = []
  frame.send = { sent.append($0) }
  try tellPane(frame, "pane-0", tabs: ["t1", "t2"], active: "t1")
  try tellPane(frame, "pane-1", tabs: ["files", "terminal-1"], active: "files", focused: false)
  #expect(frame.panes.map(\.id) == ["pane-0", "pane-1"] && frame.focusedPane?.id == "pane-0")
  #expect(frame.pane(showing: "files")?.id == "pane-1" && frame.pane(showing: "t2") == nil)

  frame.perform(.focusPane(pane: "pane-1"))
  #expect(frame.focusedPane?.id == "pane-1" && sent == [.focusPane(pane: "pane-1")])
  // Again says nothing new, nor does a pane that is gone.
  frame.perform(.focusPane(pane: "pane-1"))
  frame.perform(.focusPane(pane: "pane-9"))
  #expect(sent.count == 1 && frame.focusedPane?.id == "pane-1")

  frame.perform(.selectTab(pane: "pane-0", key: "t2"))
  #expect(frame.focusedPane?.id == "pane-0" && frame.focusedPane?.state.activeKey == "t2")
  #expect(frame.panes.map(\.state.focused) == [true, false])
}

@MainActor
@Test func onlyAShownThreadThatDoesNotRunCanBeReplaced() throws {
  let frame = try frameWithEveryPart()
  func canReplace() -> Bool { frame.pane("pane-0")?.state.canReplaceThread == true }
  frame.perform(.selectTab(pane: "pane-0", key: "t2"))
  #expect(canReplace())
  frame.perform(.selectTab(pane: "pane-0", key: "changes"))
  #expect(!canReplace())
  // It runs.
  frame.perform(.selectTab(pane: "pane-0", key: "t1"))
  #expect(!canReplace())
  frame.perform(.selectTab(pane: "pane-0", key: "new-1"))
  #expect(!canReplace())
}

@MainActor
@Test func aCommandIsForThePaneTheUserIsIn() throws {
  let frame = WindowFrame()
  try tellPane(frame, "pane-0", tabs: ["t1", "t2", "new-1"], active: "t2")
  try tellPane(frame, "pane-1", tabs: ["files", "terminal-1"], active: "terminal-1", focused: false)
  #expect(frame.action(for: .closeTab) == .closeTab(pane: "pane-0", key: "t2"))
  #expect(frame.action(for: .nextTab) == .selectTab(pane: "pane-0", key: "new-1"))
  #expect(frame.action(for: .previousTab) == .selectTab(pane: "pane-0", key: "t1"))
  #expect(frame.action(for: .newTab) == .newThread(pane: "pane-0"))
  #expect(frame.action(for: .replaceThread) == .replaceThread(pane: "pane-0"))

  // As the page tells of a press in the terminal.
  try tellPane(frame, "pane-0", tabs: ["t1", "t2", "new-1"], active: "t2", focused: false)
  try tellPane(frame, "pane-1", tabs: ["files", "terminal-1"], active: "terminal-1")
  #expect(frame.action(for: .closeTab) == .closeTab(pane: "pane-1", key: "terminal-1"))
  // The first comes after the last.
  #expect(frame.action(for: .nextTab) == .selectTab(pane: "pane-1", key: "files"))
  #expect(frame.action(for: .newTab) == .newThread(pane: "pane-1"))
  #expect(frame.action(for: .replaceThread) == nil)

  // Its only tab can be closed, as the pane goes with it.
  try tellPane(frame, "pane-1", tabs: ["terminal-1"], active: "terminal-1")
  #expect(frame.action(for: .closeTab) == .closeTab(pane: "pane-1", key: "terminal-1"))
  #expect(frame.action(for: .nextTab) == nil && frame.action(for: .previousTab) == nil)
}

@MainActor
@Test func aCommandWithNothingToDoItOnIsOff() throws {
  let frame = WindowFrame()
  #expect(ShortcutCommand.allCases.allSatisfy { frame.action(for: $0) == nil })
  // The only tab there is: a thread or tool closes to a new thread, while a composer stays for ⌘W to close the window.
  try tellPane(frame, "pane-0", tabs: ["t1"], active: "t1", alone: true)
  #expect(frame.pane("pane-0")?.state.hasOnlyTab == true)
  #expect(frame.action(for: .newTab) == .newThread(pane: "pane-0"))
  #expect(frame.action(for: .replaceThread) == .replaceThread(pane: "pane-0"))
  #expect(frame.action(for: .closeTab) == .closeTab(pane: "pane-0", key: "t1"))
  #expect([.nextTab, .previousTab].allSatisfy { frame.action(for: $0) == nil })

  try tellPane(frame, "pane-0", tabs: ["files"], active: "files", alone: true)
  #expect(frame.action(for: .closeTab) == .closeTab(pane: "pane-0", key: "files"))

  try tellPane(frame, "pane-0", tabs: ["new-1"], active: "new-1", alone: true)
  #expect([.closeTab, .replaceThread, .nextTab, .previousTab].allSatisfy { frame.action(for: $0) == nil })
}

@MainActor
@Test func theThreadOfAProjectsLeadStaysAndIsTheOnlyOne() throws {
  let frame = WindowFrame()
  func tell(_ tabs: [String], active: String, alone: Bool = false) throws -> PaneState {
    try tellPane(frame, "pane-0", tabs: tabs, active: active, alone: alone, project: true)
    return try #require(frame.pane("pane-0")?.state)
  }
  var pane = try tell(["t1", "projectThreads", "projectMemos"], active: "t1")
  #expect(pane.tabs.map(pane.canClose) == [false, true, true])
  #expect(pane.toolKinds == [.projectThreads, .projectMemos, .projectSettings])
  #expect([.newTab, .replaceThread, .closeTab].allSatisfy { frame.action(for: $0) == nil })
  #expect(frame.action(for: .nextTab) == .selectTab(pane: "pane-0", key: "projectThreads"))
  pane = try tell(["t1", "projectThreads"], active: "projectThreads")
  #expect(frame.action(for: .closeTab) == .closeTab(pane: "pane-0", key: "projectThreads"))
  pane = try tell(["projectThreads"], active: "projectThreads", alone: true)
  #expect(pane.tabs.map(pane.canClose) == [false])

  // A worktree has none of the project's, and all else.
  try tellPane(frame, "pane-0", tabs: ["t1", "changes"], active: "t1")
  let worktree = try #require(frame.pane("pane-0")?.state)
  #expect(worktree.toolKinds == [.changes, .pullRequest, .files, .history, .run, .terminal])
  #expect(worktree.tabs.map(worktree.canClose) == [true, true])
}

@MainActor
@Test func theThreadsAtWorkAreCountedByProjectAndWorktree() throws {
  let frame = try frameWithEveryPart()
  #expect(
    frame.sidebar?.runningCounts == ["project:p1": 2, "project:p2": 2, "/wt/two": 1, "/wt/working": 1, "/wt/docs": 2])
}

@MainActor
@Test func theTerminalIsShownByItsShortcutOnceTheButtonsAreThere() throws {
  let frame = WindowFrame()
  #expect(frame.action(for: .toggleTerminal) == nil)
  try frame.receive(Data(#"{ "part": "ToolbarButtons", "id": "", "state": { "runs": [] } }"#.utf8))
  #expect(frame.action(for: .toggleTerminal) == .toggleTerminal)
  // The repository has no command to run.
  #expect(frame.action(for: .toggleRun) == nil)
}

@MainActor
@Test func theOnlyRunCommandIsStartedByItsShortcut() throws {
  let frame = try frameWithEveryPart()
  // Which of the two is for the user to pick.
  #expect(frame.action(for: .toggleRun) == nil)
  let run = #"{ "runId": "r1", "name": "Dev", "running": false }"#
  let state = #"{ "runs": [\#(run)] }"#
  try frame.receive(Data(#"{ "part": "ToolbarButtons", "id": "", "state": \#(state) }"#.utf8))
  #expect(frame.action(for: .toggleRun) == .toggleRun(id: "r1"))
}

@Test func aTerminalGoesByItsNumber() {
  #expect(ToolTab(rawValue: "terminal-12") == .terminal(12) && ToolTab.terminal(12).rawValue == "terminal-12")
  #expect(["terminal-", "terminal-x", "tasks"].allSatisfy { ToolTab(rawValue: $0) == nil })
  #expect(ToolTab.terminal(3).kind == .terminal && ToolTab.pullRequest.kind == .pullRequest)
}

@Test func aFileGoesByItsPath() {
  #expect(ToolTab(rawValue: "file:src/a:b.ts") == .file("src/a:b.ts"))
  #expect(ToolTab.file("src/a:b.ts").rawValue == "file:src/a:b.ts" && ToolTab.file("a.ts").kind == nil)
}

/// Two panes side by side below the toolbar, and a third below the second.
@MainActor
private func frameWithThreePanes() throws -> WindowFrame {
  let frame = WindowFrame()
  try tellPane(frame, "pane-0", tabs: ["t1", "t2"], active: "t1")
  try tellPane(frame, "pane-1", tabs: ["files"], active: "files", focused: false)
  try tellPane(frame, "pane-2", tabs: ["terminal-1"], active: "terminal-1", focused: false, top: false)
  try tellPlace(frame, "pane-0", CGRect(x: 0, y: 0, width: 600, height: 852))
  try tellPlace(frame, "pane-1", CGRect(x: 600, y: 0, width: 600, height: 452))
  try tellPlace(frame, "pane-2", CGRect(x: 600, y: 452, width: 600, height: 400))
  return frame
}

@MainActor
private func drop(_ frame: WindowFrame, at point: CGPoint, from source: String) -> PaneDrop? {
  PaneDrop(at: point, from: source, panes: frame.panes, places: frame.panePlaces, toolbarHeight: 52)
}

@MainActor
@Test func aDraggedTabLandsAmongAPanesTabsOrAtASideOfIt() throws {
  let frame = try frameWithThreePanes()
  // In the middle of another pane, and on its tabs: in the toolbar, or at the pane's own top.
  let body = CGRect(x: 600, y: 52, width: 600, height: 400)
  #expect(drop(frame, at: CGPoint(x: 900, y: 250), from: "pane-0") == PaneDrop(pane: "pane-1", side: nil, frame: body))
  #expect(drop(frame, at: CGPoint(x: 900, y: 20), from: "pane-0")?.side == nil)
  let lower = CGRect(x: 600, y: 496, width: 600, height: 356)
  #expect(drop(frame, at: CGPoint(x: 620, y: 470), from: "pane-0") == PaneDrop(pane: "pane-2", side: nil, frame: lower))

  // Near an edge it gets that half, in a pane of its own.
  #expect(
    drop(frame, at: CGPoint(x: 1150, y: 250), from: "pane-0")
      == PaneDrop(pane: "pane-1", side: .right, frame: CGRect(x: 900, y: 52, width: 300, height: 400)))
  #expect(drop(frame, at: CGPoint(x: 900, y: 90), from: "pane-0")?.side == .top)
  #expect(
    drop(frame, at: CGPoint(x: 900, y: 830), from: "pane-0")
      == PaneDrop(pane: "pane-2", side: .bottom, frame: CGRect(x: 600, y: 674, width: 600, height: 178)))
  #expect(drop(frame, at: CGPoint(x: 640, y: 700), from: "pane-0")?.side == .left)
}

@MainActor
@Test func aTabThatWouldStayWhereItIsLandsNowhere() throws {
  let frame = try frameWithThreePanes()
  // Among its own pane's tabs.
  #expect(drop(frame, at: CGPoint(x: 300, y: 400), from: "pane-0") == nil)
  #expect(drop(frame, at: CGPoint(x: 300, y: 20), from: "pane-0") == nil)
  // One of several splits its own pane.
  #expect(drop(frame, at: CGPoint(x: 560, y: 400), from: "pane-0")?.side == .right)
  // A pane's only tab has all of it already.
  #expect(drop(frame, at: CGPoint(x: 1150, y: 250), from: "pane-1") == nil)
  // Outside the page.
  #expect(drop(frame, at: CGPoint(x: 1300, y: 400), from: "pane-0") == nil)
}
