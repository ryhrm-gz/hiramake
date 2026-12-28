import Foundation
import Testing

@testable import HiramakeCore

// A row of the sidebar is drawn again only when its state has changed. So each thing the page tells is changed here on
// its own, in the parts of `Fixtures/window.json`, and the rows that show it must differ. What is not known here fails.

private typealias Fields = [String: Any]

/// The rows whose state is not the same as before, by the project's or the worktree's place.
private struct Changed: Equatable {
  var projects: [Int] = []
  /// Of the first project.
  var worktrees: [Int] = []
}

@MainActor
private struct Sidebar {
  let state: Fields
  let git: Fields
  /// The one git tells of, `/wt/two`.
  static let gitWorktree = 2

  init() throws {
    let json = try #require(JSONSerialization.jsonObject(with: fixtureData("window")) as? [String: [Fields]])
    func told(_ part: String) throws -> Fields {
      try #require(json["parts"]?.first { $0["part"] as? String == part }?["state"] as? Fields)
    }
    state = try told("Sidebar")
    git = try told("WorktreeGit")
  }

  var project: Fields { (state["projects"] as! [Fields])[0] }
  var worktree: Fields { (project["worktrees"] as! [Fields])[Self.gitWorktree] }

  func with(project change: Fields) -> Fields {
    var projects = state["projects"] as! [Fields]
    projects[0].merge(change) { $1 }
    return state.merging(["projects": projects]) { $1 }
  }

  func with(worktree change: Fields) -> Fields {
    var worktrees = project["worktrees"] as! [Fields]
    worktrees[Self.gitWorktree].merge(change) { $1 }
    return with(project: ["worktrees": worktrees])
  }

  private func rows(_ state: Fields, _ git: Fields) throws -> ([ProjectRowState], [WorktreeRowState]) {
    let frame = WindowFrame()
    for (part, id, state) in [("Sidebar", "", state), ("WorktreeGit", "/wt/two", git)] {
      try frame.receive(JSONSerialization.data(withJSONObject: ["part": part, "id": id, "state": state]))
    }
    let sidebar = try #require(frame.sidebar)
    return (
      sidebar.projects.map { sidebar.row(of: $0) },
      sidebar.projects[0].worktrees.map { sidebar.row(of: $0, git: frame.git[$0.path]) }
    )
  }

  func changed(state: Fields? = nil, git: Fields? = nil) throws -> Changed {
    let before = try rows(self.state, self.git)
    let after = try rows(state ?? self.state, git ?? self.git)
    return Changed(
      projects: before.0.indices.filter { before.0[$0] != after.0[$0] },
      worktrees: before.1.indices.filter { before.1[$0] != after.1[$0] })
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
  let all = Changed(projects: [0, 1], worktrees: [0, 1, 2, 3])
  let expected: [String: Changed] = [
    "connected": all,
    // The one that was picked and the one that is now.
    "activePath": Changed(worktrees: [0, 2]),
    "removingProject": Changed(projects: [0, 1]),
    // But for the project's own worktree, and the one that is being deleted, which could not be removed before.
    "confirmingRemoval": Changed(projects: [0, 1], worktrees: [1, 2]),
    // Shown at the bottom, or in an alert.
    "addingProject": Changed(),
    "error": Changed(),
  ]
  #expect(Set(sidebar.state.keys) == Set(expected.keys).union(["projects"]))
  for (key, changed) in expected {
    let value = key == "activePath" ? "/wt/two" : try other(than: sidebar.state[key])
    #expect(try sidebar.changed(state: sidebar.state.merging([key: value]) { $1 }) == changed, "\(key)")
  }
}

@MainActor
@Test func aProjectsRowChangesWithAllButItsWorktrees() throws {
  let sidebar = try Sidebar()
  for key in sidebar.project.keys where key != "worktrees" {
    let state = sidebar.with(project: [key: try other(than: sidebar.project[key])])
    #expect(try sidebar.changed(state: state) == Changed(projects: [0]), "\(key)")
  }
}

@MainActor
@Test func onlyTheWorktreesOwnRowChangesWithIt() throws {
  let sidebar = try Sidebar()
  let row = Changed(worktrees: [Sidebar.gitWorktree])
  // The app does not read the branch: `label` has it.
  for key in sidebar.worktree.keys where key != "branch" {
    let value = key == "setupStatus" ? "running" : try other(than: sidebar.worktree[key])
    #expect(try sidebar.changed(state: sidebar.with(worktree: [key: value])) == row, "\(key)")
  }
  for key in sidebar.git.keys where key != "path" {
    let git = sidebar.git.merging([key: try other(than: sidebar.git[key])]) { $1 }
    #expect(try sidebar.changed(git: git) == row, "\(key)")
  }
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
    sidebar.projects[0].worktrees.map { sidebar.row(of: $0, git: nil).canRemove }
  }
  let sidebar = try tell([:])
  // The second one is creating a worktree.
  #expect(sidebar.projects.map { sidebar.row(of: $0).canCreate } == [true, false])
  #expect(sidebar.projects.map { sidebar.row(of: $0).canRemove } == [true, true])
  #expect(sidebar.projects.map { sidebar.row(of: $0).canRename } == [true, true])
  let offline = try tell(["connected": false])
  #expect(!offline.projects.contains { offline.row(of: $0).canRename })
  // Neither the project's own nor the one that is being deleted.
  #expect(canRemove(sidebar) == [false, true, true, false])
  for change in [["connected": false], ["confirmingRemoval": true]] {
    let sidebar = try tell(change)
    #expect(!sidebar.projects.contains { sidebar.row(of: $0).canRemove } && !canRemove(sidebar).contains(true))
  }
  let removing = try tell(["removingProject": true])
  #expect(!removing.projects.contains { removing.row(of: $0).canRemove } && canRemove(removing).contains(true))
  #expect(sidebar.projects.map { sidebar.row(of: $0).canChangeIcon } == [true, true])
  let unconnected = try tell(["connected": false])
  #expect(!unconnected.projects.contains { unconnected.row(of: $0).canChangeIcon })
}
