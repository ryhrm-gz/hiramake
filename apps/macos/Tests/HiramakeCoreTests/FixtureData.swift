import Foundation

/// What `Fixtures/<name>.json` holds.
func fixtureData(_ name: String) throws -> Data {
  try Data(contentsOf: URL(filePath: #filePath).deletingLastPathComponent().appending(path: "Fixtures/\(name).json"))
}
