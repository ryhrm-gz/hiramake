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
  var setups: [WorktreeSetup] = []
  var refusesSetups = false
  private var duringRead: (@Sendable () async -> Void)?
  let catalogs: [ProviderCatalog]

  init(catalogs: [ProviderCatalog] = []) {
    self.catalogs = catalogs
  }

  /// Has `body` run after the next answer is made up, and before it arrives.
  func duringNextRead(_ body: @escaping @Sendable () async -> Void) { duringRead = body }

  private func answer<Value>(_ value: Value) async -> Value {
    let body = duringRead
    duringRead = nil
    await body?()
    return value
  }

  func settings() async -> ServerSettings { await answer(stored) }

  func update(_ change: SettingsChange) throws -> ServerSettings {
    changes.append(change)
    if case .worktreeRoot(let root?) = change, !root.hasPrefix("/") { throw Refused() }
    change.apply(to: &stored)
    return stored
  }

  func projects() async -> [Project] {
    await answer([Project(projectId: "p1", cwd: "/code/app", worktreeSetup: setups.last ?? WorktreeSetup())])
  }

  func update(_ setup: WorktreeSetup, ofProjectAt cwd: String) throws -> WorktreeSetup {
    if refusesSetups { throw Refused() }
    let isBlank = setup.setupCommand.allSatisfy(\.isWhitespace)
    setups.append(isBlank ? WorktreeSetup() : setup)
    return setups.last!
  }

  func refuseSetups(_ refuses: Bool) { refusesSetups = refuses }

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

  @Test func whatIsSavedWhileTheSettingsAreReadStays() async throws {
    await connect()
    let project = try #require(store.projects.first)
    await server.duringNextRead { [store] in
      await store.save(.pullPrimaryBranch(false))?.value
      await store.type("make", asSetupOf: project)
      await store.saveSetupCommands()
    }
    await store.reload()
    #expect(store.settings?.pullPrimaryBranch == false)
    #expect(store.projects.first?.worktreeSetup.setupCommand == "make")
  }

  @Test func nothingIsChangedWithoutAServer() async {
    await connect()
    store.connect(to: nil)
    #expect(store.settings == nil)
    #expect(store.save(.pullPrimaryBranch(false)) == nil)
  }

  @Test func aSetupCommandIsSavedOnceItIsTyped() async throws {
    await connect()
    let project = try #require(store.projects.first)
    store.type("mak", asSetupOf: project)
    store.type("make", asSetupOf: project)
    #expect(store.setupCommand(of: project) == "make")
    #expect(await server.setups == [])
    // As when the field loses the focus because its window closes.
    async let first: Void = store.saveSetupCommands()
    async let second: Void = store.saveSetupCommands()
    _ = await (first, second)
    #expect(await server.setups == [WorktreeSetup(setupCommand: "make")])
    #expect(store.projects.first?.worktreeSetup.setupCommand == "make")
  }

  @Test func aSetupCommandIsShownAsTheServerHasIt() async throws {
    await connect()
    store.type(" ", asSetupOf: try #require(store.projects.first))
    await store.saveSetupCommands()
    #expect(store.setupCommand(of: try #require(store.projects.first)) == "")
  }

  @Test func aSetupCommandThatIsNotSavedStaysAsTyped() async throws {
    await connect()
    let project = try #require(store.projects.first)
    store.type("make", asSetupOf: project)
    await server.refuseSetups(true)
    await store.saveSetupCommands()
    #expect(store.saveError == "refused")
    await store.reload()
    #expect(store.setupCommand(of: project) == "make")
    // Nor is it lost while no server runs.
    store.connect(to: nil)
    await store.saveSetupCommands()
    await server.refuseSetups(false)
    store.connect(to: server)
    await store.saveSetupCommands()
    #expect(await server.setups == [WorktreeSetup(setupCommand: "make")])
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
    #expect(store.efforts(for: choice) == [.low, .high, .xhigh])
    #expect(store.choice(choice, with: "sonnet").effort == .high)
    #expect(store.choice(choice, with: "haiku").effort == nil)
  }

  @Test func aModelThatIsGoneIsStillListedWhereItIsChosen() async {
    await connect()
    let menu = store.menu(for: ModelChoice(provider: .claude, model: "old"))
    #expect(menu.agents[0].models.map(\.value) == ["", "old", "sonnet", "haiku"])
    #expect(menu.modelLabel == "old")
  }

  @Test func theMenuNamesTheModelThatADefaultStandsFor() async {
    await connect()
    #expect(store.menu(for: ModelChoice(provider: .claude)).modelLabel == "Sonnet")
    await store.save(.defaultModel(.claude, "haiku"))?.value
    let menu = store.menu(for: ModelChoice(provider: .claude))
    #expect(menu.modelLabel == "Haiku" && menu.effort == nil)
    // The settings' own default is not what it stands for there.
    #expect(store.defaultsMenu(of: .claude).agents[0].models[0].resolved == "Sonnet")
    #expect(store.menu(for: nil, noneLabel: "None").modelLabel == "None")
  }

  @Test func aPickInTheMenuChangesTheChoice() async {
    await connect()
    let choice = ModelChoice(provider: .claude, model: "sonnet", effort: .high)
    #expect(store.menu(for: choice).effort?.options.map(\.value) == ["", "low", "high"])
    #expect(store.choice(choice, picking: .effort("low")) == ModelChoice(provider: .claude, model: "sonnet", effort: .low))
    #expect(store.choice(choice, picking: .effort(""))?.effort == nil)
    #expect(store.choice(choice, picking: .model(.claude, "")) == ModelChoice(provider: .claude, effort: .high))
    #expect(store.choice(choice, picking: .model(.antigravity, "")) == ModelChoice(provider: .antigravity))
    #expect(store.choice(choice, picking: .none) == nil)
    #expect(store.choice(nil, picking: .model(.claude, "haiku")) == ModelChoice(provider: .claude, model: "haiku"))
  }

  @Test func modelsAreRefreshedOnRequest() async {
    await connect()
    #expect(await server.refreshes == 0)
    await store.loadModels(refresh: true)
    #expect(await server.refreshes == 1)
  }
}
