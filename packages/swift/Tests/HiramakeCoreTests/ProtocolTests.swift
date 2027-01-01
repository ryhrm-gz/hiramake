import Foundation
import Testing

@testable import HiramakeCore

/// The server's settings as `test/protocol.test.ts` has checked them against the protocol.
private struct Fixture: Decodable {
  struct Provider: Decodable {
    let effortLevels: [EffortLevel]
  }
  struct Catalog: Decodable { let providers: [ProviderCatalog] }

  struct PromptLayout: Decodable {
    let sections: [[String]]
    let variables: [String]
  }

  let providers: [ProviderKind: Provider]
  let prompts: [Prompt: PromptLayout]
  let catalog: Catalog
  let repositories: [Repository]
  let before: ServerSettings
  let after: ServerSettings

  static var data: Data { get throws { try fixtureData("settings") } }
}

private func json(_ data: Data) throws -> [String: Any] {
  try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
}

/// The changes that lead from `before` to `after`, in the order of the fixture.
private let changes: [SettingsChange] = [
  .worktreeRoot(nil),
  .autoDeleteWorktree(.after24Hours),
  .deleteThreadsWithWorktree(false),
  .deleteBranchWithWorktree(false),
  .pullMainWorktree(false),
  .coAuthor(false),
  .branchPrefix("me/"),
  .naming(ModelChoice(provider: .claude)),
  .naming(nil),
  .prompt(.commit, PromptSetting(choice: .custom, custom: .init(from: .en, parts: ["text": "Commit it."]))),
  .prompt(.commit, PromptSetting(choice: .builtIn(.ja), custom: .init(from: .en, parts: ["text": "Commit it."]))),
  .prompt(.threadTitle, PromptSetting()),
  .permissionMode(.claude, "bypassPermissions"),
  .defaultEffort(.claude, .medium),
  .visibleModels(.claude, ["haiku"], clearsDefaultModel: true),
  .defaultModel(.antigravity, nil),
  .defaultEffort(.antigravity, nil),
  .visibleModels(.antigravity, nil, clearsDefaultModel: false),
  .mcpPermissionMode(.bypassPermissions),
  .autoResumeOnUsageReset(true),
]

@Test func aChangeIsSentAsTheServerTakesIt() throws {
  let expected = try #require(try json(Fixture.data)["changes"] as? [[String: Any]])
  #expect(expected.count == changes.count)
  for (change, expected) in zip(changes, expected) {
    #expect(try json(JSONEncoder().encode(change)) as NSDictionary == expected as NSDictionary)
  }
}

@Test func aChangeAppliesAsOnTheServer() throws {
  let fixture = try JSONDecoder().decode(Fixture.self, from: Fixture.data)
  var settings = fixture.before
  for change in changes { change.apply(to: &settings) }
  #expect(settings == fixture.after)
}

@Test func theAppHasEverySetting() throws {
  func names(_ value: Any) -> Set<String> { Set(Mirror(reflecting: value).children.compactMap(\.label)) }
  let settings = try #require(try json(Fixture.data)["before"] as? [String: Any])
  let agent = try #require((settings["agents"] as? [String: [String: Any]])?["claude"])
  #expect(names(ServerSettings()) == Set(settings.keys))
  #expect(names(AgentSettings()) == Set(agent.keys))
}

@Test func theAppHasEveryChoice() throws {
  let fixture = try JSONDecoder().decode(Fixture.self, from: Fixture.data)
  #expect(Set(fixture.providers.keys) == Set(ProviderKind.allCases))
  for (provider, choices) in fixture.providers {
    #expect(provider.effortLevels == choices.effortLevels)
  }
}

@Test func theAppHasEveryPrompt() throws {
  let fixture = try JSONDecoder().decode(Fixture.self, from: Fixture.data)
  #expect(Set(fixture.prompts.keys) == Set(Prompt.allCases))
  #expect(Prompt.gitActions + Prompt.generated == Prompt.allCases)
  for (prompt, layout) in fixture.prompts {
    #expect(prompt.sections == layout.sections)
    #expect(prompt.variables.map(\.rawValue) == layout.variables)
    for language in AppLanguage.allCases {
      #expect(prompt.parts.allSatisfy { !prompt.builtIn($0, in: language).isEmpty })
    }
  }
}

@Test func repositoriesAndModelsAreRead() throws {
  let fixture = try JSONDecoder().decode(Fixture.self, from: Fixture.data)
  let commands = RepositoryCommands(
    setup: "bun install", runs: [RunCommand(runId: "r1", name: "Dev", command: "bun dev")],
    teardown: "docker compose down")
  #expect(
    fixture.repositories == [
      Repository(repositoryId: "p1", cwd: "/code/app", commands: commands),
      Repository(repositoryId: "p2", cwd: "/code/site", givenName: "Website", commands: RepositoryCommands()),
    ])
  #expect(fixture.repositories.map(\.name) == ["app", "Website"])
  let claude = try #require(fixture.catalog.providers.first)
  #expect(
    claude.permissionModes == [
      ProviderPermissionMode(id: "default", name: "Manual", description: "Prompts"),
      ProviderPermissionMode(id: "plan", name: "Plan"),
    ])
  #expect(claude.efforts(of: nil) == [.low, .high])
  #expect(claude.efforts(of: "claude-sonnet") == [.low, .high])
  #expect(claude.efforts(of: "haiku") == [])
  #expect(fixture.catalog.providers.last?.error == "not installed")
}

@Test func theAgentsCommandsAreRead() throws {
  struct Fixture: Decodable {
    let clis: [AgentCli]
    let updates: [AgentCliUpdate]
  }
  let fixture = try JSONDecoder().decode(Fixture.self, from: fixtureData("agentClis"))
  #expect(
    fixture.clis == [
      AgentCli(provider: .claude, version: "2.0.9", availableUpdate: "2.1.0"),
      AgentCli(provider: .antigravity, error: "not installed"),
      AgentCli(provider: .grok, version: "2.0.31"),
    ])
  #expect(fixture.clis.map(\.hasUpdate) == [true, false, false])
  #expect(fixture.updates.map(\.isNewVersion) == [true, false, false])
  #expect(fixture.updates.map { $0.summary(in: .en) } == ["Updated from 2.0.9.", "Up to date", "Version did not change."])
  #expect(fixture.updates.map { $0.summary(in: .ja) } == ["2.0.9 から更新しました。", "Up to date", "バージョンに変更はありませんでした。"])
}
