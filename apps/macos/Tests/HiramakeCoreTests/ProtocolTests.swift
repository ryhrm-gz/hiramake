import Foundation
import Testing

@testable import HiramakeCore

/// The server's settings as `test/protocol.test.ts` has checked them against the protocol.
private struct Fixture: Decodable {
  struct Provider: Decodable {
    let permissionModes: Set<PermissionMode>
    let effortLevels: [EffortLevel]
  }
  struct Catalog: Decodable { let providers: [ProviderCatalog] }

  let providers: [ProviderKind: Provider]
  let gitActions: [GitAction]
  let catalog: Catalog
  let projects: [Project]
  let before: ServerSettings
  let after: ServerSettings

  static var data: Data {
    get throws {
      try Data(contentsOf: URL(filePath: #filePath).deletingLastPathComponent().appending(path: "Fixtures/settings.json"))
    }
  }
}

private func json(_ data: Data) throws -> [String: Any] {
  try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
}

/// The changes that lead from `before` to `after`, in the order of the fixture.
private let changes: [SettingsChange] = [
  .worktreeRoot(nil),
  .deleteThreadsWithWorktree(false),
  .deleteBranchWithWorktree(false),
  .pullPrimaryBranch(false),
  .branchNaming(nil),
  .gitAction(.commit, ModelChoice(provider: .antigravity, model: "gemini", effort: .xhigh)),
  .gitAction(.createPullRequest, ModelChoice(provider: .claude)),
  .permissionMode(.claude, .bypassPermissions),
  .defaultEffort(.claude, .medium),
  .visibleModels(.claude, ["haiku"], clearsDefaultModel: true),
  .defaultModel(.antigravity, nil),
  .defaultEffort(.antigravity, nil),
  .visibleModels(.antigravity, nil, clearsDefaultModel: false),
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
    #expect(Set(provider.permissionModes) == choices.permissionModes)
    #expect(provider.effortLevels == choices.effortLevels)
  }
  #expect(fixture.gitActions == GitAction.allCases)
}

@Test func projectsAndModelsAreRead() throws {
  let fixture = try JSONDecoder().decode(Fixture.self, from: Fixture.data)
  let setup = WorktreeSetup(copyFiles: [".env"], setupCommand: "bun install")
  #expect(fixture.projects == [Project(projectId: "p1", cwd: "/code/app", worktreeSetup: setup)])
  #expect(fixture.projects.first?.name == "app")
  let claude = try #require(fixture.catalog.providers.first)
  #expect(claude.efforts(of: nil) == [.low, .high])
  #expect(claude.efforts(of: "claude-sonnet") == [.low, .high])
  #expect(claude.efforts(of: "haiku") == [])
  #expect(fixture.catalog.providers.last?.error == "not installed")
}
