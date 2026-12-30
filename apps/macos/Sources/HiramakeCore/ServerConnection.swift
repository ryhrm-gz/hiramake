/// Where the server listens, and what it asks of every request.
public struct ServerConnection: Sendable, Equatable {
  public let url: String
  /// The UI's page: the server's own, or in development that of the Rsbuild dev server.
  public let webURL: String
  public let token: String

  public init(url: String, webURL: String, token: String) {
    self.url = url
    self.webURL = webURL
    self.token = token
  }
}
