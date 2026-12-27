import Foundation
import Testing

@testable import HiramakeCore

@Test(arguments: [
  ("http://127.0.0.1:4100/", LinkTarget.window),
  ("http://127.0.0.1:4100/#code=1", .window),
  ("http://127.0.0.1:3000/", .otherApp),
  ("http://127.0.0.1.example.com:4100/", .otherApp),
  ("https://127.0.0.1:4100/", .otherApp),
  ("https://example.com/", .otherApp),
  ("mailto:someone@example.com", .otherApp),
  ("file:///etc/passwd", .nowhere),
  ("vscode://open", .nowhere),
])
func onlyTheUIOpensInTheWindow(url: String, target: LinkTarget) throws {
  let page = try #require(URL(string: "http://127.0.0.1:4100/#code=0"))
  #expect(LinkTarget(of: try #require(URL(string: url)), page: page) == target)
}

@Test(arguments: [
  ("http://127.0.0.1:4101/artifacts/a?expires=1&signature=0", true),
  ("http://127.0.0.1:4101/", false),
  ("http://127.0.0.1:4101/attachments/a", false),
  ("http://localhost:3000/artifacts/a", false),
  ("https://example.com/artifacts/a?token=1", false),
  ("mailto:someone@example.com", false),
  ("about:blank", false),
])
func aFrameOnlyShowsWhatAnAgentMade(url: String, allowed: Bool) throws {
  let server = try #require(URL(string: "http://127.0.0.1:4101"))
  #expect(canOpenInFrame(try #require(URL(string: url)), server: server) == allowed)
}
