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

  /// Whether a frame in the UI may show `url`.
  public func canOpenInFrame(_ url: URL) -> Bool {
    URL(string: connection.url).map { HiramakeCore.canOpenInFrame(url, server: $0) } ?? false
  }

  /// How many threads have a turn running.
  public func runningThreads() async throws -> Int {
    struct Answer: Decodable { let count: Int }
    return try await send("GET", "/threads/running", timeout: 2, as: Answer.self).count
  }

  /// The UI's address with a code that logs one page in (`LoginApi`), so that the token is in no URL.
  public func loginURL(timeout: TimeInterval = 2) async throws -> URL {
    struct Answer: Decodable { let code: String }
    let code = try await send("POST", "/login-codes", timeout: timeout, as: Answer.self).code
    guard let url = URL(string: "\(connection.webURL)/#code=\(code)") else { throw URLError(.badURL) }
    return url
  }

  /// Sets the server's display language (`HostApi.setLanguage`).
  public func setLanguage(_ language: AppLanguage) async throws {
    struct Body: Encodable { let language: AppLanguage }
    try await tell("PUT", "/host/language", Body(language: language), timeout: 5)
  }

  private func send<Answer: Decodable>(
    _ method: String, _ path: String, query: KeyValuePairs<String, String> = [:], _ body: (any Encodable)? = nil,
    timeout: TimeInterval = 10, refusal: any (Error & Decodable).Type = Refusal.self, as: Answer.Type
  ) async throws -> Answer {
    var request = try request(path, query: query, timeout: timeout)
    request.httpMethod = method
    if let body {
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONEncoder().encode(body)
    }
    return try await answer(to: request, refusal: refusal, as: Answer.self)
  }

  /// For what the server answers without a word.
  private func tell(
    _ method: String, _ path: String, _ body: (any Encodable)? = nil, timeout: TimeInterval = 10
  ) async throws {
    var request = try request(path, timeout: timeout)
    request.httpMethod = method
    if let body {
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONEncoder().encode(body)
    }
    let (_, response) = try await session.data(for: request)
    let status = (response as? HTTPURLResponse)?.statusCode
    if status == 401 { throw Unauthorized() }
    guard status == 204 else { throw URLError(.badServerResponse) }
  }

  private func answer<Answer: Decodable>(
    to request: URLRequest, refusal: any (Error & Decodable).Type = Refusal.self, as: Answer.Type
  ) async throws -> Answer {
    let (data, response) = try await session.data(for: request)
    let status = (response as? HTTPURLResponse)?.statusCode
    if status == 401 { throw Unauthorized() }
    guard status == 200 else {
      throw (try? JSONDecoder().decode(refusal, from: data)) ?? URLError(.badServerResponse)
    }
    return try JSONDecoder.withTimes.decode(Answer.self, from: data)
  }

  /// `query` may have anything in it, as a file's name or path.
  func request(
    _ path: String, query: KeyValuePairs<String, String> = [:], timeout: TimeInterval
  ) throws -> URLRequest {
    var components = URLComponents(string: connection.url + path)
    if !query.isEmpty {
      // `URLQueryItem` leaves a "+" as it is, which the server reads as a space.
      let pairs = query.map { key, value in
        "\(key)=\(value.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")"
      }
      components?.percentEncodedQuery = pairs.joined(separator: "&")
    }
    guard let url = components?.url else { throw URLError(.badURL) }
    var request = URLRequest(url: url, timeoutInterval: timeout)
    request.setValue("Bearer \(connection.token)", forHTTPHeaderField: "Authorization")
    return request
  }

  /// The server does not know the token, as that of a phone that was removed.
  public struct Unauthorized: Error {}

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

  public func repositories() async throws -> [Repository] {
    struct Answer: Decodable { let repositories: [Repository] }
    return try await send("GET", "/repositories", as: Answer.self).repositories
  }

  public func update(_ commands: RepositoryCommands, ofRepositoryAt cwd: String) async throws -> RepositoryCommands {
    struct Body: Encodable {
      let cwd: String
      let commands: RepositoryCommands
    }
    struct Answer: Decodable { let commands: RepositoryCommands }
    let body = Body(cwd: cwd, commands: commands)
    return try await send("PUT", "/repositories/commands", body, as: Answer.self).commands
  }

  public func models(refresh: Bool) async throws -> [ProviderCatalog] {
    struct Answer: Decodable { let providers: [ProviderCatalog] }
    let (method, path) = refresh ? ("POST", "/providers/models/refresh") : ("GET", "/providers/models")
    // The server starts each agent for them.
    return try await send(method, path, timeout: 60, as: Answer.self).providers
  }

  public func agentClis() async throws -> [AgentCli] {
    struct Answer: Decodable { let clis: [AgentCli] }
    return try await send("GET", "/providers/cli", timeout: 60, as: Answer.self).clis
  }

  public func updateAgentCli(of provider: ProviderKind) async throws -> AgentCliUpdate {
    // Longer than the server gives it.
    try await send("POST", "/providers/\(provider.rawValue)/cli/update", timeout: 720, as: AgentCliUpdate.self)
  }

  public func mcpConnections() async throws -> McpConnections {
    try await send("GET", "/mcp-connections", as: McpConnections.self)
  }

  public func setMcpConnection(of app: String, connected: Bool) async throws -> McpConnections {
    // The server runs a command of the app's for it, twice at most.
    try await send("PUT", "/mcp-connections/\(app)", ["connected": connected], timeout: 70, as: McpConnections.self)
  }
}

extension ServerClient: RepositoryServer {
  public func addRepository(at path: String, initGit: Bool) async throws {
    struct Body: Encodable {
      let cwd: String
      let initGit: Bool
    }
    try await sendRepository("/repositories", Body(cwd: path, initGit: initGit))
  }

  public func createRepository(at path: String) async throws {
    try await sendRepository("/repositories/new", ["cwd": path])
  }

  private func sendRepository(_ path: String, _ body: any Encodable) async throws {
    struct Answer: Decodable {}
    // Git may take its time with a large folder.
    _ = try await send("POST", path, body, timeout: 60, refusal: RepositoryError.self, as: Answer.self)
  }
}

extension ServerClient: MobileServer {
  public func mobile() async throws -> MobileState { try await send("GET", "/mobile", as: MobileState.self) }

  public func update(_ change: MobileChange) async throws -> MobileState {
    try await send("PUT", "/mobile", change, as: MobileState.self)
  }

  public func startPairing() async throws -> Pairing {
    try await send("POST", "/mobile/pairing", as: Pairing.self)
  }

  public func stopPairing() async throws { try await tell("DELETE", "/mobile/pairing") }

  public func renameDevice(_ id: MobileDevice.ID, to name: String) async throws -> MobileState {
    try await send("PUT", "/mobile/devices/\(id)", ["name": name], as: MobileState.self)
  }

  public func removeDevice(_ id: MobileDevice.ID) async throws -> MobileState {
    try await send("DELETE", "/mobile/devices/\(id)", as: MobileState.self)
  }
}

/// What a phone asks of the Mac for itself.
extension ServerClient {
  public func pair(code: String, name: String) async throws -> Paired {
    try await send("POST", "/device/pair", ["code": code, "name": name], as: Paired.self)
  }

  public func mobileHost() async throws -> MobileHost {
    try await send("GET", "/device/host", as: MobileHost.self)
  }

  public func setPushAddress(_ address: PushAddress) async throws { try await tell("PUT", "/device/push", address) }

  public func leave() async throws { try await tell("DELETE", "/device") }

  /// The folders in `path`, or in the user's home folder.
  public func folders(in path: String?) async throws -> HostFolder {
    let query: KeyValuePairs = path.map { ["path": $0] } ?? [:]
    return try await send("GET", "/host/folders", query: query, as: HostFolder.self)
  }
}

extension ServerClient: UsageSource {
  public func usage(of provider: ProviderKind) async throws -> ProviderUsage {
    // The server starts the agent for it.
    try await send("GET", "/providers/\(provider.rawValue)/usage", timeout: 60, as: ProviderUsage.self)
  }
}

extension ServerClient: ResourceSource {
  public func resources() async throws -> Resources {
    try await send("GET", "/host/resources", as: Resources.self)
  }

  public func stop(_ target: ResourceTarget) async throws {
    // The server first asks what is to end, and waits for it.
    try await tell("POST", "/host/resources/stop", target, timeout: 30)
  }
}

extension ServerClient: PromptSource {
  public func threads(matching query: String, except own: String) async throws -> [FoundThread] {
    struct Answer: Decodable { let threads: [FoundThread] }
    return try await send("GET", "/threads/search", query: ["query": query, "except": own], as: Answer.self).threads
  }

  public func files(in cwd: String, matching query: String) async throws -> [FileEntry] {
    struct Answer: Decodable { let entries: [FileEntry] }
    return try await send("GET", "/git/files", query: ["path": cwd, "query": query], as: Answer.self).entries
  }

  public func skills(of provider: ProviderKind, in cwd: String, current: Bool) async throws -> [ProviderSkill] {
    struct Answer: Decodable { let skills: [ProviderSkill] }
    // The server may start the agent for them.
    let path = "/providers/\(provider.rawValue)/skills"
    let query: KeyValuePairs = current ? ["cwd": cwd, "current": "true"] : ["cwd": cwd]
    return try await send("GET", path, query: query, timeout: 60, as: Answer.self).skills
  }
}

extension ServerClient: AttachmentServer {
  public func upload(_ data: Data, name: String, mimeType: String) async throws -> Attachment {
    var request = try request("/attachments", query: ["name": name, "mimeType": mimeType], timeout: 60)
    request.httpMethod = "POST"
    request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
    request.httpBody = data
    return try await answer(to: request, as: Attachment.self)
  }
}
