#if os(macOS)
import Darwin
import Foundation

public struct Command: Sendable {
  public let executable: String
  public let arguments: [String]
  public let environment: [String: String]

  public init(executable: String, arguments: [String], environment: [String: String]) {
    self.executable = executable
    self.arguments = arguments
    self.environment = environment
  }
}

/// A child process in a session of its own: a Ctrl+C in the terminal the app was started from does not reach it, and
/// `killAll` ends it with everything it started. `Process` of Foundation has no way to ask for that.
struct ChildProcess: Sendable {
  let pid: pid_t
  /// Its standard input, when asked for; otherwise it reads nothing.
  let input: FileHandle?
  let output: FileHandle
  let errorOutput: FileHandle

  init(_ command: Command, withInput: Bool) throws {
    let output = try PipeEnds()
    let errorOutput = try PipeEnds()
    let input = withInput ? try PipeEnds() : nil

    var actions: posix_spawn_file_actions_t?
    posix_spawn_file_actions_init(&actions)
    defer { posix_spawn_file_actions_destroy(&actions) }
    if let input {
      posix_spawn_file_actions_adddup2(&actions, input.read, STDIN_FILENO)
    } else {
      posix_spawn_file_actions_addopen(&actions, STDIN_FILENO, "/dev/null", O_RDONLY, 0)
    }
    posix_spawn_file_actions_adddup2(&actions, output.write, STDOUT_FILENO)
    posix_spawn_file_actions_adddup2(&actions, errorOutput.write, STDERR_FILENO)

    var attributes: posix_spawnattr_t?
    posix_spawnattr_init(&attributes)
    defer { posix_spawnattr_destroy(&attributes) }
    // It gets the three above and no other open file of the app.
    posix_spawnattr_setflags(&attributes, Int16(POSIX_SPAWN_SETSID | POSIX_SPAWN_CLOEXEC_DEFAULT))

    var arguments = ([command.executable] + command.arguments).map { strdup($0) } + [nil]
    var environment = command.environment.map { strdup("\($0.key)=\($0.value)") } + [nil]
    defer { (arguments + environment).forEach { free($0) } }

    var pid: pid_t = 0
    let error = posix_spawn(&pid, command.executable, &actions, &attributes, &arguments, &environment)
    close(output.write)
    close(errorOutput.write)
    if let input { close(input.read) }
    self.pid = pid
    self.output = FileHandle(fileDescriptor: output.read, closeOnDealloc: true)
    self.errorOutput = FileHandle(fileDescriptor: errorOutput.read, closeOnDealloc: true)
    self.input = input.map { FileHandle(fileDescriptor: $0.write, closeOnDealloc: true) }
    guard error == 0 else {
      throw SpawnFailure(message: "\(command.executable): \(String(cString: strerror(error)))")
    }
    // Writing to a child that is gone fails, instead of ending the app with a signal.
    if let input { _ = fcntl(input.write, F_SETNOSIGPIPE, 1) }
  }

  /// Waits until it is gone. Its exit code, or nil if a signal ended it.
  func waitUntilExit() -> Int32? {
    var status: Int32 = 0
    while waitpid(pid, &status, 0) == -1 && errno == EINTR {}
    return status & 0x7f == 0 ? (status >> 8) & 0xff : nil
  }

  /// Ends it and what it started at once. Only while `waitUntilExit` has not returned: the number may be reused then.
  func killAll() {
    kill(-pid, SIGKILL)
  }
}

struct SpawnFailure: Error {
  let message: String
}

private struct PipeEnds {
  let read: Int32
  let write: Int32

  init() throws {
    var ends: [Int32] = [0, 0]
    guard pipe(&ends) == 0 else { throw SpawnFailure(message: String(cString: strerror(errno))) }
    (read, write) = (ends[0], ends[1])
  }
}
#endif
