import Foundation

/// Where a URL that the UI goes to opens. The window shows the UI only: any other page would have it in its place, with
/// no way back.
public enum LinkTarget: Sendable, Equatable {
  case window
  /// The app's settings window, by the URL that `apps/ui/src/services/AppSettings.ts` opens.
  case settings
  /// The user's browser or mail app.
  case otherApp
  case nowhere

  /// `page` is a URL of the UI itself.
  public init(of url: URL, page: URL) {
    if url.scheme == page.scheme && url.host() == page.host() && url.port == page.port {
      self = .window
    } else if url.absoluteString == "hiramake:settings" {
      self = .settings
    } else if ["http", "https", "mailto"].contains(url.scheme) {
      self = .otherApp
    } else {
      // As a file dropped where the UI takes none.
      self = .nowhere
    }
  }
}
