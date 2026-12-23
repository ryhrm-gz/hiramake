import Foundation
import Testing

@testable import HiramakeCore

private struct Refused: LocalizedError {
  var errorDescription: String? { "refused" }
}

/// Keeps the settings as the server does. It refuses a relative worktree root.
private actor FakeServer: SettingsServer {
  var stored = ServerSettings()
  var changes: [SettingsChange] = []
  var refreshes = 0
  let catalogs: [ProviderCatalog]

  init(catalogs: [ProviderCatalog] = []) {
    self.catalogs = catalogs
  }

  func settings() -> ServerSettings { stored }

  func update(_ change: SettingsChange) throws -> ServerSettings {
    changes.append(change)
    if case .worktreeRoot(let root?) = change, !root.hasPrefix("/") { throw Refused() }
    change.apply(to: &stored)
    return stored
  }

  func projects() -> [Project] { [Project(projectId: "p1", cwd: "/code/app")] }

  func update(_ setup: WorktreeSetup, ofProjectAt cwd: String) -> WorktreeSetup {
    WorktreeSetup(copyFiles: setup.copyFiles, setupCommand: setup.setupCommand.trimmingCharacters(in: .whitespaces))
  }

  func models(refresh: Bool) -> [ProviderCatalog] {
    if refresh { refreshes += 1 }
    return catalogs
  }
}

@MainActor
struct SettingsStoreTests {
  private let server = FakeServer(catalogs: [
    ProviderCatalog(
      provider: .claude,
      models: [
        ProviderModel(id: "sonnet", name: "Sonnet", supportedEfforts: [.low, .high]),
        ProviderModel(id: "haiku", name: "Haiku", supportedEfforts: []),
      ],
      defaultModelId: "sonnet")
  ])
  private let store = SettingsStore()

  private func connect() async {
    store.connect(to: server)
    await store.loadModels(refresh: false)
    await store.reload()
  }

  @Test func aChangeShowsAtOnceAndIsSaved() async {
    await connect()
    let save = store.save(.pullPrimaryBranch(false))
    #expect(store.settings?.pullPrimaryBranch == false)
    await save?.value
    #expect(await server.stored.pullPrimaryBranch == false)
    #expect(store.saveError == nil)
  }

  @Test func aRefusedChangeIsTakenBack() async {
    await connect()
    let refused = store.save(.worktreeRoot("relative"))
    let saved = store.save(.deleteBranchWithWorktree(false))
    await refused?.value
    #expect(store.saveError == "refused")
    await saved?.value
    #expect(store.settings?.worktreeRoot == nil)
    #expect(store.settings?.deleteBranchWithWorktree == false)
    #expect(await server.changes == [.worktreeRoot("relative"), .deleteBranchWithWorktree(false)])
    // It is still to be shown when the window has read the settings again.
    await store.reload()
    #expect(store.saveError == "refused")
  }

  @Test func aRefusedSubmissionIsTheCallersToShow() async throws {
    await connect()
    await #expect(throws: Refused.self) { try await store.submit(.worktreeRoot("relative")) }
    #expect(store.settings?.worktreeRoot == nil)
    #expect(store.saveError == nil)
    // It does not hold up the next one.
    try await store.submit(.worktreeRoot("/worktrees"))
    #expect(store.settings?.worktreeRoot == "/worktrees")
  }

  @Test func nothingIsChangedWithoutAServer() async {
    await connect()
    store.connect(to: nil)
    #expect(store.settings == nil)
    #expect(store.save(.pullPrimaryBranch(false)) == nil)
  }

  @Test func aProjectHasTheSetupTheServerMadeOfIt() async throws {
    await connect()
    try await store.save(WorktreeSetup(setupCommand: " make "), of: try #require(store.projects.first))
    #expect(store.projects.first?.worktreeSetup.setupCommand == "make")
  }

  @Test func aHiddenModelIsNoLongerTheDefault() async {
    await connect()
    await store.save(.defaultModel(.claude, "sonnet"))?.value
    store.setModel("sonnet", of: .claude, isVisible: false)
    #expect(store.settings?.agent(.claude).visibleModels == ["haiku"])
    #expect(store.settings?.agent(.claude).defaultModel == nil)
    #expect(store.defaultModels(of: .claude).map(\.id) == ["haiku"])
    // All of them is not a choice of these: a model that comes later is visible as well.
    store.setModel("sonnet", of: .claude, isVisible: true)
    #expect(store.settings?.agent(.claude).visibleModels == nil)
  }

  @Test func anotherModelKeepsTheEffortAsFarAsItCan() async {
    await connect()
    let choice = ModelChoice(provider: .claude, effort: .xhigh)
    #expect(store.efforts(for: choice) == [.xhigh, .low, .high])
    #expect(store.choice(choice, with: "sonnet").effort == .high)
    #expect(store.choice(choice, with: "haiku").effort == nil)
  }

  @Test func aModelThatIsGoneIsStillListedWhereItIsChosen() async {
    await connect()
    #expect(store.models(for: ModelChoice(provider: .claude, model: "old")).map(\.id) == ["old", "sonnet", "haiku"])
  }

  @Test func modelsAreRefreshedOnRequest() async {
    await connect()
    #expect(await server.refreshes == 0)
    await store.loadModels(refresh: true)
    #expect(await server.refreshes == 1)
  }
}
