import Foundation

/// What stands for a repository in the sidebar, as the server has it: one character, or a small PNG as a data URL.
public enum RepositoryIcon: Equatable, Sendable {
  case character(String)
  case image(Data)

  private static let pngURL = "data:image/png;base64,"

  /// Nil for the folder, also in place of an image that cannot be read.
  public init?(_ icon: String?) {
    guard let icon, !icon.isEmpty else { return nil }
    if icon.hasPrefix(Self.pngURL) {
      guard let png = Data(base64Encoded: String(icon.dropFirst(Self.pngURL.count))) else { return nil }
      self = .image(png)
    } else {
      self = .character(icon)
    }
  }

  /// The last character typed in a field, which replaces the one before.
  public init?(typed: String) {
    guard let last = typed.last(where: { !$0.isWhitespace }) else { return nil }
    self = .character(String(last))
  }

  public var text: String {
    switch self {
    case .character(let character): character
    case .image(let png): Self.pngURL + png.base64EncodedString()
    }
  }
}
