import Foundation

/// The requests the app itself sends to the server; everything else is the UI's to do.
public struct ServerClient: Sendable {
  private let connection: ServerConnection
  private let session: URLSession

  public init(_ connection: ServerConnection) {
    self.connection = connection
    let configuration = URLSessionConfiguration.ephemeral
    // The server is on this machine, whatever proxy the network has.
    configuration.connectionProxyDictionary = [:]
    session = URLSession(configuration: configuration)
  }

  /// How many threads have a turn running.
  public func runningThreads() async throws -> Int {
    struct Answer: Decodable { let count: Int }
    return try await send("GET", "/threads/running", timeout: 2, as: Answer.self).count
  }

  /// The UI's address with a code that logs one page in (`LoginApi`), so that the token is in no URL.
  public func loginURL() async throws -> URL {
    struct Answer: Decodable { let code: String }
    let code = try await send("POST", "/login-codes", timeout: 2, as: Answer.self).code
    guard let url = URL(string: "\(connection.uiURL)/#code=\(code)") else { throw URLError(.badURL) }
    return url
  }

  private func send<Answer: Decodable>(
    _ method: String, _ path: String, _ body: (any Encodable)? = nil, timeout: TimeInterval = 10, as: Answer.Type
  ) async throws -> Answer {
    var request = try request(path, timeout: timeout)
    request.httpMethod = method
    if let body {
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONEncoder().encode(body)
    }
    let (data, response) = try await session.data(for: request)
    guard (response as? HTTPURLResponse)?.statusCode == 200 else {
      throw (try? JSONDecoder().decode(Refusal.self, from: data)) ?? URLError(.badServerResponse)
    }
    return try JSONDecoder().decode(Answer.self, from: data)
  }

  private func request(_ path: String, timeout: TimeInterval) throws -> URLRequest {
    guard let url = URL(string: connection.url + path) else { throw URLError(.badURL) }
    var request = URLRequest(url: url, timeoutInterval: timeout)
    request.setValue("Bearer \(connection.token)", forHTTPHeaderField: "Authorization")
    return request
  }

  /// An error that says itself what is wrong, such as `InvalidSettings`.
  private struct Refusal: LocalizedError, Decodable {
    let message: String
    var errorDescription: String? { message }
  }
}

extension ServerClient: NotificationSource {
  public func notifications() -> AsyncThrowingStream<NotificationMessage, any Error> {
    AsyncThrowingStream { continuation in
      let reading = Task {
        do {
          // The server sends something every five seconds, if only to show that it is there.
          let (bytes, response) = try await session.bytes(for: request("/notifications", timeout: 20))
          guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
          // Server-Sent Events, each with its JSON on one line.
          for try await line in bytes.lines where line.hasPrefix("data: ") {
            continuation.yield(try JSONDecoder().decode(NotificationMessage.self, from: Data(line.dropFirst(6).utf8)))
          }
          continuation.finish()
        } catch {
          continuation.finish(throwing: error)
        }
      }
      continuation.onTermination = { _ in reading.cancel() }
    }
  }
}

extension ServerClient: SettingsServer {
  private struct SettingsAnswer: Decodable { let settings: ServerSettings }

  public func settings() async throws -> ServerSettings {
    try await send("GET", "/settings", as: SettingsAnswer.self).settings
  }

  public func update(_ change: SettingsChange) async throws -> ServerSettings {
    try await send("PUT", "/settings", change, as: SettingsAnswer.self).settings
  }

  public func projects() async throws -> [Project] {
    struct Answer: Decodable { let projects: [Project] }
    return try await send("GET", "/projects", as: Answer.self).projects
  }

  public func update(_ setup: WorktreeSetup, ofProjectAt cwd: String) async throws -> WorktreeSetup {
    struct Body: Encodable {
      let cwd: String
      let worktreeSetup: WorktreeSetup
    }
    struct Answer: Decodable { let worktreeSetup: WorktreeSetup }
    let body = Body(cwd: cwd, worktreeSetup: setup)
    return try await send("PUT", "/projects/worktree-setup", body, as: Answer.self).worktreeSetup
  }

  public func models(refresh: Bool) async throws -> [ProviderCatalog] {
    struct Answer: Decodable { let providers: [ProviderCatalog] }
    let (method, path) = refresh ? ("POST", "/providers/models/refresh") : ("GET", "/providers/models")
    // The server starts each agent for them.
    return try await send(method, path, timeout: 60, as: Answer.self).providers
  }
}
