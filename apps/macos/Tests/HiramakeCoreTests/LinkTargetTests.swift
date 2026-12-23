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
  ("hiramake:settings", .settings),
  ("hiramake:other", .nowhere),
])
func onlyTheUIOpensInTheWindow(url: String, target: LinkTarget) throws {
  let page = try #require(URL(string: "http://127.0.0.1:4100/#code=0"))
  #expect(LinkTarget(of: try #require(URL(string: url)), page: page) == target)
}
