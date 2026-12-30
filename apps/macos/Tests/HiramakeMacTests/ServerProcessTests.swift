import Foundation
import Testing

import HiramakeCore

@testable import HiramakeMac

/// Runs `script` in place of the server, and gives its events one after another.
private func start(_ script: String, stopTimeout: TimeInterval = 10, outputTimeout: TimeInterval = 1) -> (
  server: ServerProcess, events: AsyncStream<ServerProcess.Event>.Iterator
) {
  start(
    Command(executable: "/bin/sh", arguments: ["-c", script], environment: [:]), stopTimeout: stopTimeout,
    outputTimeout: outputTimeout)
}

private func start(_ command: Command, stopTimeout: TimeInterval = 10, outputTimeout: TimeInterval = 1) -> (
  server: ServerProcess, events: AsyncStream<ServerProcess.Event>.Iterator
) {
  let (stream, continuation) = AsyncStream.makeStream(of: ServerProcess.Event.self)
  let server = ServerProcess(command, stopTimeout: stopTimeout, outputTimeout: outputTimeout) {
    continuation.yield($0)
  }
  server.start()
  return (server, stream.makeAsyncIterator())
}

private func isAlive(_ pid: pid_t) -> Bool { kill(pid, 0) == 0 }

/// Whether `pid` goes away soon. A killed process is still there until its parent, or launchd in place of one that is
/// gone, has taken note of its end.
private func ends(_ pid: pid_t) async throws -> Bool {
  let deadline = ContinuousClock.now + .seconds(5)
  while isAlive(pid) && ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
  return !isAlive(pid)
}

@Suite struct ServerProcessTests {
  @Test func givesTheTokenOnStdinAndEndsTheServerByClosingIt() async throws {
    var (server, events) = start(
      """
      read token; echo "some log"; echo "HIRAMAKE_READY http://127.0.0.1:1/$token http://localhost:2"
      read rest; echo "stdin closed"; exit 0
      """)
    guard case .ready(let connection) = await events.next() else { return #expect(Bool(false), "not ready") }
    #expect(connection.token.count == 64)
    #expect(connection.url == "http://127.0.0.1:1/\(connection.token)")
    #expect(connection.webURL == "http://localhost:2")

    server.stop()
    #expect(await events.next() == .ended(reason: "Exit code 0\nsome log\nstdin closed"))
  }

  @Test func eachServerHasATokenOfItsOwn() async {
    let script = "read token; echo \"HIRAMAKE_READY $token page\"; read rest"
    var (first, firstEvents) = start(script)
    var (second, secondEvents) = start(script)
    #expect(await firstEvents.next() != secondEvents.next())
    first.stop()
    second.stop()
  }

  @Test func tellsWhyAServerDidNotStart() async {
    var (_, missing) = start(Command(executable: "/no/such/server", arguments: [], environment: [:]))
    #expect(await missing.next() == .ended(reason: "/no/such/server: No such file or directory"))

    var (_, broken) = start("echo 'the reason' >&2; exit 3")
    #expect(await broken.next() == .ended(reason: "Exit code 3\nthe reason"))

    var (_, chatty) = start("for i in $(/usr/bin/seq 1 40); do echo line $i; done; kill -9 $$")
    let kept = (26...40).map { "line \($0)" }
    #expect(await chatty.next() == .ended(reason: (["Terminated by signal"] + kept).joined(separator: "\n")))
  }

  @Test func killsAServerThatDoesNotEndWithWhatItStarted() async throws {
    var (server, events) = start(
      "/bin/sleep 60 & echo \"HIRAMAKE_READY $! page\"; while :; do /bin/sleep 60; done", stopTimeout: 0.3)
    guard case .ready(let connection) = await events.next() else { return #expect(Bool(false), "not ready") }
    let started = try #require(pid_t(connection.url))
    #expect(isAlive(started))

    server.stop()
    #expect(await events.next() == .ended(reason: "Terminated by signal"))
    #expect(try await ends(started))
  }

  @Test func doesNotWaitForWhatTheServerLeftRunning() async throws {
    var (_, events) = start("/bin/sleep 5 & exit 1", outputTimeout: 0.1)
    let startedAt = Date()
    #expect(await events.next() == .ended(reason: "Exit code 1"))
    #expect(Date().timeIntervalSince(startedAt) < 4)
  }
}
