import Foundation
import HiramakeCore
import HiramakeMac
import Testing

private actor FakeCliServer: SettingsServer {
  struct Failure: LocalizedError {
    var errorDescription: String? { "update failed" }
  }

  private var clis: [ProviderKind: AgentCli]
  private var shouldFail: Set<ProviderKind> = []

  init(_ clis: [AgentCli]) {
    self.clis = Dictionary(uniqueKeysWithValues: clis.map { ($0.provider, $0) })
  }

  func setFail(_ provider: ProviderKind, _ fail: Bool) {
    if fail { shouldFail.insert(provider) } else { shouldFail.remove(provider) }
  }

  func setCli(_ cli: AgentCli) { clis[cli.provider] = cli }

  func settings() throws -> ServerSettings { throw Failure() }
  func update(_ change: SettingsChange) throws -> ServerSettings { throw Failure() }
  func repositories() -> [Repository] { [] }
  func update(_ commands: RepositoryCommands, ofRepositoryAt cwd: String) -> RepositoryCommands { commands }
  func models(refresh: Bool) -> [ProviderCatalog] { [] }
  func agentClis() -> [AgentCli] { ProviderKind.allCases.compactMap { clis[$0] } }
  func mcpConnections() throws -> McpConnections { throw Failure() }
  func setMcpConnection(of app: String, connected: Bool) throws -> McpConnections { throw Failure() }

  func updateAgentCli(of provider: ProviderKind) throws -> AgentCliUpdate {
    if shouldFail.contains(provider) { throw Failure() }
    let from = clis[provider]?.version
    let next = clis[provider]?.availableUpdate ?? from
    let updated = AgentCli(provider: provider, version: next, availableUpdate: nil, error: nil)
    clis[provider] = updated
    return AgentCliUpdate(from: from, cli: updated, output: "Updated")
  }
}

@MainActor
struct CliUpdateToolbarModelTests {
  @Test func staysHiddenWhenNoUpdatesAreAvailable() async {
    let server = FakeCliServer([
      AgentCli(provider: .claude, version: "2.1.0"),
      AgentCli(provider: .antigravity, version: "1.6.7"),
    ])
    let store = SettingsStore()
    store.connect(to: server)
    let model = CliUpdateToolbarModel(store: store, completionHold: .milliseconds(30))

    await store.loadAgentClis()
    #expect(!model.isVisible)
    #expect(model.visibleProviders.isEmpty)
  }

  @Test func pinsProvidersWhilePopoverIsOpenAndHidesOnClose() async {
    let server = FakeCliServer([
      AgentCli(provider: .claude, version: "2.0.9", availableUpdate: "2.1.0"),
      AgentCli(provider: .antigravity, version: "1.6.7"),
    ])
    let store = SettingsStore()
    store.connect(to: server)
    let model = CliUpdateToolbarModel(store: store, completionHold: .milliseconds(30))

    await store.loadAgentClis()
    #expect(model.isVisible)
    #expect(model.visibleProviders == [.claude])

    model.isOpen = true
    await store.updateAgentCli(of: .claude)
    // Stays visible inside the open popover so the user can see the completed row.
    #expect(model.isVisible)
    #expect(model.visibleProviders == [.claude])

    model.isOpen = false
    #expect(!model.isVisible)
    #expect(model.visibleProviders.isEmpty)
  }

  @Test func showsBriefCompletionWhenUpdateFinishesWhilePopoverIsClosed() async {
    let server = FakeCliServer([
      AgentCli(provider: .claude, version: "2.0.9", availableUpdate: "2.1.0"),
    ])
    let store = SettingsStore()
    store.connect(to: server)
    let model = CliUpdateToolbarModel(store: store, completionHold: .milliseconds(40))

    await store.loadAgentClis()
    model.handleUpdatesChange([.claude: .running])
    await store.updateAgentCli(of: .claude)
    model.handleUpdatesChange(store.agentCliUpdates)

    #expect(model.isShowingCompletion)
    #expect(model.isVisible)
    #expect(model.visibleProviders == [.claude])

    try? await Task.sleep(for: .milliseconds(100))
    #expect(!model.isShowingCompletion)
    #expect(!model.isVisible)
  }

  @Test func keepsWhatWasJustUpdatedAsThePopoverOpens() async {
    let server = FakeCliServer([
      AgentCli(provider: .claude, version: "2.0.9", availableUpdate: "2.1.0"),
    ])
    let store = SettingsStore()
    store.connect(to: server)
    let model = CliUpdateToolbarModel(store: store, completionHold: .milliseconds(30))

    await store.loadAgentClis()
    model.handleUpdatesChange([.claude: .running])
    await store.updateAgentCli(of: .claude)
    model.handleUpdatesChange(store.agentCliUpdates)

    model.isOpen = true
    #expect(model.visibleProviders == [.claude])
    model.isOpen = false
    #expect(!model.isVisible)
  }

  @Test func keepsFailedProviderVisibleUntilResolved() async {
    let server = FakeCliServer([
      AgentCli(provider: .claude, version: "2.0.9", availableUpdate: "2.1.0"),
    ])
    await server.setFail(.claude, true)
    let store = SettingsStore()
    store.connect(to: server)
    let model = CliUpdateToolbarModel(store: store, completionHold: .milliseconds(30))

    await store.loadAgentClis()
    await store.updateAgentCli(of: .claude)
    #expect(model.failedProviders == [.claude])
    #expect(model.isVisible)

    // Updated externally: reloading clears the stale failure and hides the button.
    await server.setCli(AgentCli(provider: .claude, version: "2.1.0", availableUpdate: nil))
    await store.loadAgentClis()
    #expect(model.failedProviders.isEmpty)
    #expect(!model.isVisible)
  }
}
