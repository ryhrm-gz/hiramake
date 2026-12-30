import Foundation
import Testing

@testable import HiramakeCore

@Test func theConnectionsAreReadAsTheServerSendsThem() throws {
  let connections = try JSONDecoder().decode(McpConnections.self, from: fixtureData("mcpConnections"))
  let used = try Date("2026-12-29T08:22:47Z", strategy: .iso8601)
  func statuses(after seconds: TimeInterval, in language: AppLanguage) -> [String] {
    connections.apps.map { $0.status(at: used.addingTimeInterval(seconds), in: language) }
  }
  #expect(statuses(after: 5 * 60 + 2, in: .ja) == ["接続済み・5 分前に使用", "接続済み・未使用", "未接続", "未接続"])
  #expect(statuses(after: 2, in: .ja)[0] == "接続済み・たった今使用")
  #expect(statuses(after: 3 * 3600 + 60, in: .en)[0] == "Connected · Used 3 hr ago")
  #expect(statuses(after: 49 * 3600 + 60, in: .en)[0] == "Connected · Used 2 days ago")
  #expect(connections.command.hasSuffix("hrmk mcp"))
}
