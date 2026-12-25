import Foundation
import Testing

/// Defaults of their own in a folder that is gone afterwards. Those with a mere name would leave a file in the user's
/// `Library/Preferences` each time, even once they are removed.
@MainActor
func withTemporaryDefaults<Result>(_ use: @MainActor (UserDefaults) async throws -> Result) async throws -> Result {
  let folder = FileManager.default.temporaryDirectory.appending(path: "hiramake-defaults-\(UUID().uuidString)")
  try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
  defer { try? FileManager.default.removeItem(at: folder) }
  return try await use(try #require(UserDefaults(suiteName: folder.appending(path: "defaults").path)))
}
