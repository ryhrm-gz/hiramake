import Foundation

/// Where a URL that the UI goes to opens. The window shows the UI only: any other page would have it in its place, with
/// no way back.
public enum LinkTarget: Sendable, Equatable {
  case window
  /// The user's browser or mail app.
  case otherApp
  case nowhere

  /// `page` is a URL of the UI itself.
  public init(of url: URL, page: URL) {
    if url.scheme == page.scheme && url.host() == page.host() && url.port == page.port {
      self = .window
    } else if ["http", "https", "mailto"].contains(url.scheme) {
      self = .otherApp
    } else {
      // As a file dropped where the UI takes none.
      self = .nowhere
    }
  }
}

/// Whether a frame in the UI may go to `url`: only to a page that an agent made, on the server at `server`
/// (`artifactPage.ts`). Such a page can load nothing, but it could still take what it knows to an address elsewhere by
/// going there, on its own or behind a link. So it is not opened in the user's browser either.
public func canOpenInFrame(_ url: URL, server: URL) -> Bool {
  LinkTarget(of: url, page: server) == .window && url.path().hasPrefix("/artifacts/")
}
