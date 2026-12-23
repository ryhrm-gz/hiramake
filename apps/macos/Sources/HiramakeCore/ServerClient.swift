import Foundation

/// The few requests the app itself sends to the server; everything else is the UI's to do.
public struct ServerClient: Sendable {
  private let connection: ServerConnection
  private let session: URLSession

  public init(_ connection: ServerConnection) {
    self.connection = connection
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = 2
    // The server is on this machine, whatever proxy the network has.
    configuration.connectionProxyDictionary = [:]
    session = URLSession(configuration: configuration)
  }

  /// How many threads have a turn running.
  public func runningThreads() async throws -> Int {
    struct Answer: Decodable { let count: Int }
    return try await send("GET", "/threads/running", as: Answer.self).count
  }

  /// The UI's address with a code that logs one page in (`LoginApi`), so that the token is in no URL.
  public func loginURL() async throws -> URL {
    struct Answer: Decodable { let code: String }
    let code = try await send("POST", "/login-codes", as: Answer.self).code
    guard let url = URL(string: "\(connection.uiURL)/#code=\(code)") else { throw URLError(.badURL) }
    return url
  }

  private func send<Answer: Decodable>(_ method: String, _ path: String, as: Answer.Type) async throws -> Answer {
    guard let url = URL(string: connection.url + path) else { throw URLError(.badURL) }
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.setValue("Bearer \(connection.token)", forHTTPHeaderField: "Authorization")
    let (data, response) = try await session.data(for: request)
    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
    return try JSONDecoder().decode(Answer.self, from: data)
  }
}
