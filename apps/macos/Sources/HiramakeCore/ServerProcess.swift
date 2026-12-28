import Foundation
import Security

/// Where the server listens, and what it asks of every request.
public struct ServerConnection: Sendable, Equatable {
  public let url: String
  /// The UI's page: the server's own, or in development that of the Rsbuild dev server.
  public let webURL: String
  public let token: String
}

/// The server as a child of the app (`apps/server/src/ManagedStart.ts` is the other end). It gets a new
/// token on stdin, and ends when stdin closes, so it never outlives the app, not even one that crashed.
public final class ServerProcess: @unchecked Sendable {
  public enum Event: Sendable, Equatable {
    case ready(ServerConnection)
    /// It is gone, or never was there; `reason` has the end of what it printed.
    case ended(reason: String)
  }

  /// What the line with the server's URL and the UI's starts with.
  private static let ready = "HIRAMAKE_READY "
  /// How much of the output to show when the server does not start.
  private static let keptLines = 15

  private let command: Command
  /// How long it may take to end its threads before it is killed, with everything it started.
  private let stopTimeout: TimeInterval
  private let language: AppLanguage
  private let onEvent: @MainActor @Sendable (Event) -> Void
  private let token = ServerProcess.randomToken()

  /// Guards all below.
  private let queue = DispatchQueue(label: "app.hiramake.server")
  private var child: ChildProcess?
  private var lines: [String] = []

  public init(
    _ command: Command,
    stopTimeout: TimeInterval = 10,
    language: AppLanguage = .fallback,
    onEvent: @escaping @MainActor @Sendable (Event) -> Void
  ) {
    self.command = command
    self.stopTimeout = stopTimeout
    self.language = language
    self.onEvent = onEvent
  }

  public func start() {
    queue.async { self.spawn() }
  }

  /// Lets the server end its threads and terminals. `ended` tells when it is gone.
  public func stop() {
    queue.async {
      guard let child = self.child else { return }
      try? child.input?.close()
      self.queue.asyncAfter(deadline: .now() + self.stopTimeout) { self.child?.killAll() }
    }
  }

  private func spawn() {
    let child: ChildProcess
    do {
      child = try ChildProcess(command, withInput: true)
    } catch {
      return report(.ended(reason: (error as? SpawnFailure)?.message ?? error.localizedDescription))
    }
    self.child = child
    try? child.input?.write(contentsOf: Data("\(token)\n".utf8))

    let drained = DispatchGroup()
    for output in [child.output, child.errorOutput] {
      drained.enter()
      Thread.detachNewThread {
        LineReader.read(output) { line in self.queue.async { self.received(line) } }
        drained.leave()
      }
    }
    let exit = DispatchSource.makeProcessSource(identifier: child.pid, eventMask: .exit, queue: queue)
    exit.setEventHandler {
      exit.cancel()
      let code = child.waitUntilExit()
      self.child = nil
      // For the rest of its output, but not for as long as something it started keeps that open.
      DispatchQueue.global().async {
        _ = drained.wait(timeout: .now() + 1)
        self.queue.async {
          let s = self.language.strings.server
          let status = code.map { s.exitCode(code: "\($0)") } ?? s.terminatedBySignal
          self.report(.ended(reason: ([status] + self.lines).joined(separator: "\n")))
        }
      }
    }
    exit.resume()
  }

  private func received(_ line: String) {
    if line.hasPrefix(Self.ready) {
      let urls = line.dropFirst(Self.ready.count).split(separator: " ").map(String.init)
      if urls.count == 2 { return report(.ready(ServerConnection(url: urls[0], webURL: urls[1], token: token))) }
    }
    lines.append(line)
    if lines.count > Self.keptLines { lines.removeFirst() }
    FileHandle.standardError.write(Data("\(line)\n".utf8))
  }

  private func report(_ event: Event) {
    let onEvent = onEvent
    DispatchQueue.main.async { onEvent(event) }
  }

  private static func randomToken() -> String {
    var bytes = [UInt8](repeating: 0, count: 32)
    precondition(SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess)
    return bytes.map { String(format: "%02x", $0) }.joined()
  }
}

enum LineReader {
  /// Gives each line of `handle` until it ends, the last also without a line end.
  static func read(_ handle: FileHandle, onLine: (String) -> Void) {
    var rest = Data()
    while true {
      let chunk = handle.availableData
      if chunk.isEmpty { break }
      rest.append(chunk)
      while let end = rest.firstIndex(of: UInt8(ascii: "\n")) {
        onLine(String(decoding: rest[rest.startIndex..<end], as: UTF8.self))
        rest.removeSubrange(rest.startIndex...end)
      }
    }
    if !rest.isEmpty { onLine(String(decoding: rest, as: UTF8.self)) }
  }
}
