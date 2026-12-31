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
  var commands: [RepositoryCommands] = []
  var refusesCommands = false
  var refusesPrompts = false
  private var duringRead: (@Sendable () async -> Void)?
  private let catalogs = [
    ProviderCatalog(
      provider: .claude,
      permissionModes: [
        ProviderPermissionMode(id: "plan", name: "Plan"),
        ProviderPermissionMode(id: "bypassPermissions", name: "Bypass permissions"),
      ],
      models: [
        ProviderModel(id: "sonnet", name: "Sonnet", supportedEfforts: [.low, .high]),
        ProviderModel(id: "haiku", name: "Haiku", supportedEfforts: []),
      ],
      defaultModelId: "sonnet")
  ]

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
    if case .prompt = change, refusesPrompts { throw Refused() }
    change.apply(to: &stored)
    return stored
  }

  func repositories() async -> [Repository] {
    await answer([Repository(repositoryId: "p1", cwd: "/code/app", commands: commands.last ?? RepositoryCommands())])
  }

  func update(_ typed: RepositoryCommands, ofRepositoryAt cwd: String) throws -> RepositoryCommands {
    if refusesCommands { throw Refused() }
    func orNone(_ command: String) -> String { command.allSatisfy(\.isWhitespace) ? "" : command }
    commands.append(
      RepositoryCommands(setup: orNone(typed.setup), runs: typed.runs, teardown: orNone(typed.teardown)))
    return commands.last!
  }

  func refusePrompts(_ refuses: Bool) { refusesPrompts = refuses }

  func refuseCommands(_ refuses: Bool) { refusesCommands = refuses }

  func models(refresh: Bool) -> [ProviderCatalog] {
    if refresh { refreshes += 1 }
    return catalogs
  }

  private var claude = AgentCli(provider: .claude, version: "2.0.9", availableUpdate: "2.1.0")

  func agentClis() -> [AgentCli] { [claude] }

  /// There is one new version.
  func updateAgentCli(of provider: ProviderKind) throws -> AgentCliUpdate {
    if provider != .claude { throw Refused() }
    let from = claude.version
    claude.version = "2.1.0"
    claude.availableUpdate = nil
    return AgentCliUpdate(from: from, cli: claude, output: "")
  }

  private var connections = McpConnections(
    apps: [
      McpConnection(app: "codex", name: "Codex", connected: false),
      McpConnection(app: "cursor", name: "Cursor", connected: false),
    ],
    command: "hrmk mcp")

  func mcpConnections() -> McpConnections { connections }

  /// The settings of Cursor can't be read.
  func setMcpConnection(of app: String, connected: Bool) throws -> McpConnections {
    guard app == "codex" else { throw Refused() }
    connections.apps[0].connected = connected
    return connections
  }
}

@MainActor
struct SettingsStoreTests {
  private let server = FakeServer()
  private let store = SettingsStore()

  private func connect() async {
    store.connect(to: server)
    await store.loadModels(refresh: false)
    await store.reload()
  }

  @Test func aChangeShowsAtOnceAndIsSaved() async {
    await connect()
    let save = store.save(.pullMainWorktree(false))
    #expect(store.settings?.pullMainWorktree == false)
    await save?.value
    #expect(await server.stored.pullMainWorktree == false)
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
    let repository = try #require(store.repositories.first)
    await server.duringNextRead { [store] in
      await store.save(.pullMainWorktree(false))?.value
      await store.editCommands(of: repository) { $0.setup = "make" }
      await store.saveCommands()
    }
    await store.reload()
    #expect(store.settings?.pullMainWorktree == false)
    #expect(store.repositories.first?.commands.setup == "make")
  }

  @Test func anotherAppIsConnectedAndDisconnected() async {
    await connect()
    await store.loadMcpConnections()
    #expect(store.mcpConnections?.apps.map(\.connected) == [false, false])
    await store.setMcpConnection(of: "codex", connected: true)
    await store.setMcpConnection(of: "cursor", connected: true)
    #expect(store.mcpConnections?.apps.map(\.connected) == [true, false])
    #expect(store.mcpErrors == ["cursor": "refused"] && store.changingMcpApps.isEmpty)
    await store.setMcpConnection(of: "codex", connected: false)
    #expect(store.mcpConnections?.apps.map(\.connected) == [false, false])
  }

  @Test func planIsOfferedAsAPermissionModeOnlyWhileItIsChosen() async {
    await connect()
    #expect(store.permissionModes(of: .claude).map(\.name) == ["Bypass permissions"])
    await store.save(.permissionMode(.claude, "plan"))?.value
    #expect(store.permissionModes(of: .claude).map(\.name) == ["Plan", "Bypass permissions"])
  }

  @Test func theChosenPermissionModeIsOfferedAlsoWhenTheProviderDoesNotListIt() async {
    let bypass = ProviderPermissionMode(id: "bypassPermissions", name: "Bypass permissions")
    await connect()
    #expect(store.permissionModes(of: .claude) == [bypass])
    await store.save(.permissionMode(.claude, "gone"))?.value
    #expect(store.permissionModes(of: .claude) == [ProviderPermissionMode(id: "gone", name: "gone"), bypass])
  }

  @Test func nothingIsChangedWithoutAServer() async {
    await connect()
    store.connect(to: nil)
    #expect(store.settings == nil)
    #expect(store.save(.pullMainWorktree(false)) == nil)
  }

  @Test func commandsAreSavedOnceTheyAreTyped() async throws {
    await connect()
    let repository = try #require(store.repositories.first)
    store.editCommands(of: repository) { $0.setup = "mak" }
    store.editCommands(of: repository) { $0.setup = "make" }
    let run = RunCommand(runId: "r1", name: "App", command: "make run")
    store.editCommands(of: repository) { $0.runs.append(run) }
    #expect(store.commands(of: repository) == RepositoryCommands(setup: "make", runs: [run]))
    #expect(await server.commands == [])
    // As when the field loses the focus because its window closes.
    async let first: Void = store.saveCommands()
    async let second: Void = store.saveCommands()
    _ = await (first, second)
    #expect(await server.commands == [RepositoryCommands(setup: "make", runs: [run])])
    #expect(store.repositories.first?.commands == RepositoryCommands(setup: "make", runs: [run]))
    // The others stay as they are.
    store.editCommands(of: try #require(store.repositories.first)) { $0.teardown = "make clean" }
    await store.saveCommands()
    #expect(await server.commands.last == RepositoryCommands(setup: "make", runs: [run], teardown: "make clean"))
  }

  @Test func aCommandIsShownAsTheServerHasIt() async throws {
    await connect()
    store.editCommands(of: try #require(store.repositories.first)) { $0.setup = " " }
    await store.saveCommands()
    #expect(store.commands(of: try #require(store.repositories.first)).setup == "")
  }

  @Test func aCommandThatIsNotSavedStaysAsTyped() async throws {
    await connect()
    let repository = try #require(store.repositories.first)
    store.editCommands(of: repository) { $0.setup = "make" }
    await server.refuseCommands(true)
    await store.saveCommands()
    #expect(store.saveError == "refused")
    await store.reload()
    #expect(store.commands(of: repository).setup == "make")
    // Nor is it lost while no server runs.
    store.connect(to: nil)
    await store.saveCommands()
    await server.refuseCommands(false)
    store.connect(to: server)
    await store.saveCommands()
    #expect(await server.commands == [RepositoryCommands(setup: "make")])
  }

  @Test func aPromptIsSavedOnceItIsTyped() async {
    await connect()
    store.editPrompt(.commit) { $0.edit("text", of: .commit, to: "Commi", in: .en) }
    store.editPrompt(.commit) { $0.edit("text", of: .commit, to: "Commit", in: .en) }
    #expect(store.prompt(.commit).text("text", of: .commit, in: .en) == "Commit")
    #expect(await server.changes == [])
    async let first: Void = store.saveTyped()
    async let second: Void = store.saveTyped()
    _ = await (first, second)
    let commit = PromptSetting(choice: .custom, custom: .init(from: .en, parts: ["text": "Commit"]))
    #expect(await server.changes == [.prompt(.commit, commit)])
    #expect(store.settings?.prompt(.commit) == commit)
    #expect(store.settings?.prompt(.branchName).isStandard == true)
  }

  @Test func aPromptThatIsNotSavedStaysAsTyped() async {
    await connect()
    await server.refusePrompts(true)
    store.editPrompt(.commit) { $0.edit("text", of: .commit, to: "Commit", in: .en) }
    await store.savePrompts()
    #expect(store.saveError == "refused")
    await store.reload()
    #expect(store.prompt(.commit).used?.parts == ["text": "Commit"])
    await server.refusePrompts(false)
    await store.savePrompts()
    #expect(await server.stored.prompt(.commit).used?.parts == ["text": "Commit"])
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

  @Test func anAgentThatHasBeenUpdatedIsAskedForItsModels() async {
    await connect()
    await store.loadAgentClis()
    #expect(store.agentClis[.claude]?.version == "2.0.9")
    #expect(store.updatableAgentClis.map(\.provider) == [.claude])
    await store.updateAllAgentClis()
    #expect(store.agentClis[.claude]?.version == "2.1.0")
    #expect(store.updatableAgentClis.isEmpty)
    #expect(await server.refreshes == 1)
    // Nothing is new this time.
    await store.updateAgentCli(of: .claude)
    #expect(await server.refreshes == 1)
    await store.updateAgentCli(of: .antigravity)
    #expect(store.agentCliUpdates[.antigravity] == .failed("refused"))
  }

  @Test func modelsAreRefreshedOnRequest() async {
    await connect()
    #expect(await server.refreshes == 0)
    await store.loadModels(refresh: true)
    #expect(await server.refreshes == 1)
  }
}
