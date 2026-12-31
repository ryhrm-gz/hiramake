import Foundation
import Testing

@testable import HiramakeCore

// A row of the sidebar is drawn again only when its state has changed. So each thing the page tells is changed here on
// its own, in the parts of `Fixtures/window.json`, and the rows that show it must differ. What is not known here fails.

private typealias Fields = [String: Any]

/// The rows whose state is not the same as before, by the place of the project, the repository or the worktree.
private struct Changed: Equatable {
  var projects: [Int] = []
  var repositories: [Int] = []
  /// Of the first repository.
  var worktrees: [Int] = []
}

@MainActor
private struct Sidebar {
  let state: Fields
  let git: Fields
  let runs: Fields
  /// The one git tells of, and in which a command runs, `/wt/two`.
  static let gitWorktree = 2

  init() throws {
    let json = try #require(JSONSerialization.jsonObject(with: fixtureData("window")) as? [String: [Fields]])
    func told(_ part: String) throws -> Fields {
      try #require(json["parts"]?.first { $0["part"] as? String == part }?["state"] as? Fields)
    }
    state = try told("Sidebar")
    git = try told("WorktreeGit")
    runs = try told("WorktreeRuns")
  }

  var project: Fields { (state["projects"] as! [Fields])[0] }
  var repository: Fields { (state["repositories"] as! [Fields])[0] }
  var worktree: Fields { (repository["worktrees"] as! [Fields])[Self.gitWorktree] }

  func with(project change: Fields) -> Fields {
    var projects = state["projects"] as! [Fields]
    projects[0].merge(change) { $1 }
    return state.merging(["projects": projects]) { $1 }
  }

  func with(repository change: Fields) -> Fields {
    var repositories = state["repositories"] as! [Fields]
    repositories[0].merge(change) { $1 }
    return state.merging(["repositories": repositories]) { $1 }
  }

  func with(worktree change: Fields) -> Fields {
    var worktrees = repository["worktrees"] as! [Fields]
    worktrees[Self.gitWorktree].merge(change) { $1 }
    return with(repository: ["worktrees": worktrees])
  }

  private func rows(
    _ state: Fields, _ git: Fields, _ runs: Fields
  ) throws -> ([ProjectRowState], [RepositoryRowState], [WorktreeRowState]) {
    let frame = WindowFrame()
    for (part, id, state) in [("Sidebar", "", state), ("WorktreeGit", "/wt/two", git), ("WorktreeRuns", "/wt/two", runs)] {
      try frame.receive(JSONSerialization.data(withJSONObject: ["part": part, "id": id, "state": state]))
    }
    let sidebar = try #require(frame.sidebar)
    return (
      sidebar.projects.map { sidebar.row(of: $0) },
      sidebar.repositories.map { sidebar.row(of: $0) },
      sidebar.repositories[0].worktrees.map { sidebar.row(of: $0, git: frame.git[$0.path], runs: frame.runs[$0.path]) }
    )
  }

  func changed(state: Fields? = nil, git: Fields? = nil, runs: Fields? = nil) throws -> Changed {
    let before = try rows(self.state, self.git, self.runs)
    let after = try rows(state ?? self.state, git ?? self.git, runs ?? self.runs)
    return Changed(
      projects: before.0.indices.filter { before.0[$0] != after.0[$0] },
      repositories: before.1.indices.filter { before.1[$0] != after.1[$0] },
      worktrees: before.2.indices.filter { before.2[$0] != after.2[$0] })
  }
}

/// Another value of the same kind; none in place of an object.
private func other(than value: Any?) throws -> Any {
  switch value {
  case let flag as NSNumber where CFGetTypeID(flag) == CFBooleanGetTypeID(): !flag.boolValue
  case let number as NSNumber: number.intValue + 1
  case let text as String: text + "x"
  case is Fields: NSNull()
  default: throw CocoaError(.featureUnsupported)
  }
}

@MainActor
@Test func aRowChangesWithWhatItShowsOfTheWholeSidebar() throws {
  let sidebar = try Sidebar()
  let all = Changed(projects: [0, 1], repositories: [0, 1], worktrees: [0, 1, 2, 3])
  let expected: [String: Changed] = [
    "connected": all,
    // The one that was picked and the one that is now.
    "activePath": Changed(worktrees: [0, 2]),
    "removingRepository": Changed(repositories: [0, 1]),
    // But for the repository's own worktree, and the one that is being deleted, which could not be removed before.
    "confirmingRemoval": Changed(projects: [0, 1], repositories: [0, 1], worktrees: [1, 2]),
    // Shown at the bottom, at the top, or in an alert.
    "addingRepository": Changed(),
    "activeThreadId": Changed(),
    "isNewThread": Changed(),
    "error": Changed(),
  ]
  #expect(Set(sidebar.state.keys) == Set(expected.keys).union(["projects", "repositories", "threads"]))
  for (key, changed) in expected {
    let value = key == "activePath" ? "/wt/two" : try other(than: sidebar.state[key])
    #expect(try sidebar.changed(state: sidebar.state.merging([key: value]) { $1 }) == changed, "\(key)")
  }
}

@MainActor
@Test func onlyTheProjectsOwnRowChangesWithIt() throws {
  let sidebar = try Sidebar()
  for key in sidebar.project.keys {
    let state = sidebar.with(project: [key: try other(than: sidebar.project[key])])
    #expect(try sidebar.changed(state: state) == Changed(projects: [0]), "\(key)")
  }
}

@MainActor
@Test func aRepositoriesRowChangesWithAllButItsWorktrees() throws {
  let sidebar = try Sidebar()
  for key in sidebar.repository.keys where key != "worktrees" {
    let state = sidebar.with(repository: [key: try other(than: sidebar.repository[key])])
    #expect(try sidebar.changed(state: state) == Changed(repositories: [0]), "\(key)")
  }
}

@MainActor
@Test func onlyTheWorktreesOwnRowChangesWithIt() throws {
  let sidebar = try Sidebar()
  let row = Changed(worktrees: [Sidebar.gitWorktree])
  // The app does not read the branch: `label` has it.
  for key in sidebar.worktree.keys where key != "branch" {
    let value = try ["setupStatus": "running", "projectStatus": "review"][key] ?? other(than: sidebar.worktree[key])
    #expect(try sidebar.changed(state: sidebar.with(worktree: [key: value])) == row, "\(key)")
  }
  for key in sidebar.git.keys where key != "path" {
    let value = key == "standing" ? "removable" : try other(than: sidebar.git[key])
    #expect(try sidebar.changed(git: sidebar.git.merging([key: value]) { $1 }) == row, "\(key)")
  }
  #expect(try sidebar.changed(runs: sidebar.runs.merging(["names": ["dev", "docs"]]) { $1 }) == row)
}

@MainActor
@Test func aRowKnowsWhatCanBeDone() throws {
  let frame = WindowFrame()
  let state = try Sidebar().state
  func tell(_ change: Fields) throws -> SidebarState {
    let json: Fields = ["part": "Sidebar", "id": "", "state": state.merging(change) { $1 }]
    try frame.receive(JSONSerialization.data(withJSONObject: json))
    return try #require(frame.sidebar)
  }
  func canRemove(_ sidebar: SidebarState) -> [Bool] {
    sidebar.repositories[0].worktrees.map { sidebar.row(of: $0, git: nil, runs: nil).canRemove }
  }
  let sidebar = try tell([:])
  // The second one is creating a worktree.
  #expect(sidebar.repositories.map { sidebar.row(of: $0).canCreate } == [true, false])
  #expect(sidebar.repositories.map { sidebar.row(of: $0).canRemove } == [true, true])
  #expect(sidebar.repositories.map { sidebar.row(of: $0).canRename } == [true, true])
  let offline = try tell(["connected": false])
  #expect(!offline.repositories.contains { offline.row(of: $0).canRename })
  // Neither the repository's own nor the one that is being deleted.
  #expect(canRemove(sidebar) == [false, true, true, false])
  for change in [["connected": false], ["confirmingRemoval": true]] {
    let sidebar = try tell(change)
    #expect(!sidebar.repositories.contains { sidebar.row(of: $0).canRemove } && !canRemove(sidebar).contains(true))
  }
  let removing = try tell(["removingRepository": true])
  #expect(!removing.repositories.contains { removing.row(of: $0).canRemove } && canRemove(removing).contains(true))
  #expect(sidebar.repositories.map { sidebar.row(of: $0).canChangeIcon } == [true, true])
  let unconnected = try tell(["connected": false])
  #expect(!unconnected.repositories.contains { unconnected.row(of: $0).canChangeIcon })
}

@MainActor
@Test func aProjectIsPickedByTheFolderOfItsLeadAndLeftAloneWhileItIsDeleted() throws {
  let sidebar = try Sidebar()
  func row(_ change: Fields = [:], project: Fields = [:]) throws -> ProjectRowState {
    let state = sidebar.with(project: project).merging(change) { $1 }
    let shown = try JSONDecoder.withTimes.decode(SidebarState.self, from: JSONSerialization.data(withJSONObject: state))
    return shown.row(of: shown.projects[0])
  }
  let plain = try row()
  #expect(!plain.isActive && plain.canChange && plain.canDelete)
  #expect(try row(["activePath": sidebar.project["path"]!]).isActive)
  #expect(try row(["confirmingRemoval": true]).canChange && !row(["confirmingRemoval": true]).canDelete)
  for locked in [try row(["connected": false]), try row(project: ["deleting": true])] {
    #expect(!locked.canChange && !locked.canDelete)
  }
}

/// What the row of `/wt/two` says in a word, if nothing goes on in it but for what is told here.
@MainActor
private func word(_ worktree: Fields = [:], standing: String? = nil) throws -> WorktreeWord? {
  let sidebar = try Sidebar()
  let quiet: Fields = ["approvalCount": 0, "runningCount": 0, "stopped": NSNull(), "setupStatus": "completed"]
  let state = sidebar.with(worktree: quiet.merging(worktree) { $1 })
  let git = sidebar.git.merging(["standing": standing ?? NSNull()]) { $1 }
  let frame = WindowFrame()
  for (part, id, state) in [("Sidebar", "", state), ("WorktreeGit", "/wt/two", git)] {
    try frame.receive(JSONSerialization.data(withJSONObject: ["part": part, "id": id, "state": state]))
  }
  let shown = try #require(frame.sidebar)
  return shown.row(of: shown.repositories[0].worktrees[Sidebar.gitWorktree], git: frame.git["/wt/two"], runs: nil).word
}

@MainActor
@Test func aRowSaysTheFirstThingThereIsToTellInAWord() throws {
  #expect(try word() == nil)
  for standing in WorktreeGitState.Standing.allCases {
    #expect(try word(standing: standing.rawValue) == .standing(standing))
  }
  // Each comes before all that follow it.
  let stopped: Fields = ["resumesAt": NSNull()]
  let steps: [(Fields, WorktreeWord)] = [
    (["approvalCount": 2], .approvals(2)),
    (["deleting": true], .deleting),
    (["setupStatus": "running"], .settingUp),
    (["setupStatus": "failed"], .setupFailed),
  ]
  for (index, step) in steps.enumerated() {
    let rest = steps[(index + 1)...].reduce(into: ["stopped": stopped]) { $0.merge($1.0) { $1 } }
    #expect(try word(rest.merging(step.0) { $1 }, standing: "conflicts") == step.1)
  }
  for standing in [WorktreeGitState.Standing.conflicts, .changesRequested] {
    #expect(try word(["stopped": stopped], standing: standing.rawValue) == .standing(standing))
  }
}

@MainActor
@Test func aWorktreeIsNotCalledDoneWhileItsThreadsAreNot() throws {
  for standing in ["mergeable", "removable"] {
    #expect(try word(["runningCount": 1], standing: standing) == nil)
    #expect(try word(["stopped": ["resumesAt": NSNull()]], standing: standing) == .stopped(.init(resumesAt: nil)))
  }
  #expect(try word(["runningCount": 1], standing: "conflicts") == .standing(.conflicts))
}

@MainActor
@Test func aThreadOfAProjectSaysWhatItNeedsOfTheUser() throws {
  #expect(try word(["projectStatus": "needsYou"], standing: "conflicts") == .project(.needsYou))
  #expect(try word(["projectStatus": "needsYou", "approvalCount": 1]) == .approvals(1))
  #expect(try word(["projectStatus": "review"]) == .project(.review))
  #expect(try word(["projectStatus": "waiting"]) == .project(.waiting))
  // What there is to do about it says more than that it is to be looked at.
  #expect(try word(["projectStatus": "review"], standing: "mergeable") == .standing(.mergeable))
  // The mark says that it is at work, also between two turns.
  #expect(try word(["projectStatus": "working"], standing: "mergeable") == nil)
  #expect(try word(["projectStatus": "completed"]) == nil)
  #expect(try word(["projectStatus": "completed"], standing: "removable") == .standing(.removable))
}

@Test func aStoppedWorktreeSaysWhenItGoesOn() throws {
  let now = try Date("2026-08-01T03:00:00Z", strategy: .iso8601)
  let tokyo = try #require(TimeZone(identifier: "Asia/Tokyo"))
  func text(in hours: Double?, _ language: AppLanguage) -> String {
    SidebarState.Worktree.Stopped(resumesAt: hours.map { now + $0 * 3600 }).text(now: now, timeZone: tokyo, in: language)
      // Foundation has a narrow space before PM.
      .replacing("\u{202F}", with: " ")
  }
  #expect(text(in: 3, .ja) == "15:00 に再開" && text(in: 3, .en) == "Resumes 3:00 PM")
  // Tomorrow, but no such time comes before it.
  #expect(text(in: 20, .ja) == "8:00 に再開")
  #expect(text(in: 72, .ja) == "8月4日 に再開" && text(in: 72, .en) == "Resumes Aug 4")
  #expect(text(in: nil, .ja) == "停止中" && text(in: nil, .en) == "Stopped")
}

@MainActor
@Test func aThreadRowResolvesRepositoryIconAndDropsGitForArchivedThreads() throws {
  let sidebar = try Sidebar()
  let frame = WindowFrame()
  for (part, id, state) in [
    ("Sidebar", "", sidebar.state),
    ("WorktreeGit", "/wt/two", sidebar.git),
    ("WorktreeGit", "/wt/docs", sidebar.git),
  ] {
    try frame.receive(JSONSerialization.data(withJSONObject: ["part": part, "id": id, "state": state]))
  }
  let shown = try #require(frame.sidebar)
  let icons = Dictionary(shown.repositories.map { ($0.cwd, $0.icon) }, uniquingKeysWith: { first, _ in first })
  let active = shown.row(
    of: shown.threads[0],
    repositoryIcon: icons[shown.threads[0].repositoryCwd] ?? nil,
    git: frame.git[shown.threads[0].worktreePath],
    displayFields: SidebarDisplayField.defaultSet)
  let archived = shown.row(
    of: shown.threads[1],
    repositoryIcon: icons[shown.threads[1].repositoryCwd] ?? nil,
    git: frame.git[shown.threads[1].worktreePath],
    displayFields: SidebarDisplayField.defaultSet)
  #expect(active.repositoryIcon == "🚀")
  #expect(active.git != nil && active.isActive)
  #expect(archived.repositoryIcon == nil)
  #expect(archived.git == nil && !archived.isActive)
}
