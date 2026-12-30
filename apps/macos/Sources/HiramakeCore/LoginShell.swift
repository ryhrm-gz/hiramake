#if os(macOS)
import Darwin
import Foundation

/// The environment the user has in a terminal. An app started by Finder has none of it: without the `PATH` from the
/// shell's profile, neither the agents nor the tools they run would be found.
public enum LoginShell {
  private static let marker = "__HIRAMAKE_ENVIRONMENT__"
  /// Of the shell that was asked, not of the user.
  private static let ownVariables: Set<String> = ["_", "SHLVL", "PWD", "OLDPWD"]

  /// `base` with what the login shell sets on top. Only `base` when the shell fails or does not answer in time.
  public static func environment(
    base: [String: String] = ProcessInfo.processInfo.environment,
    shell: String? = nil,
    timeout: TimeInterval = 10
  ) async -> [String: String] {
    let shell = shell ?? userShell(base)
    return await withCheckedContinuation { continuation in
      DispatchQueue.global(qos: .userInitiated).async {
        let own = ask(shell, base: base, timeout: timeout) ?? [:]
        continuation.resume(returning: base.merging(own) { _, new in new })
      }
    }
  }

  private static func userShell(_ base: [String: String]) -> String {
    if let shell = base["SHELL"], !shell.isEmpty { return shell }
    if let entry = getpwuid(getuid()), let shell = entry.pointee.pw_shell { return String(cString: shell) }
    return "/bin/zsh"
  }

  private static func ask(_ shell: String, base: [String: String], timeout: TimeInterval) -> [String: String]? {
    // Interactive, as `PATH` is often set in `.zshrc`. Whatever a profile prints comes before the first marker.
    let script = "/usr/bin/printf \(marker); /usr/bin/env -0; /usr/bin/printf \(marker)"
    let command = Command(executable: shell, arguments: ["-i", "-l", "-c", script], environment: base)
    guard let child = try? ChildProcess(command, withInput: false) else { return nil }

    drain(child.errorOutput)
    let own = answer(in: child.output, within: timeout)
    if own == nil { child.killAll() }
    // The shell, and what a profile left running, can go on writing.
    drain(child.output)
    Thread.detachNewThread { _ = child.waitUntilExit() }
    return own
  }

  /// What the shell has told of its environment, as soon as it is there: something that a profile started can keep
  /// `output` open for as long as it runs. Nil if it ends or `timeout` is over before.
  private static func answer(in output: FileHandle, within timeout: TimeInterval) -> [String: String]? {
    let deadline = Date(timeIntervalSinceNow: timeout)
    var printed = Data()
    while true {
      var ready = pollfd(fd: output.fileDescriptor, events: Int16(POLLIN), revents: 0)
      let count = poll(&ready, 1, Int32(max(deadline.timeIntervalSinceNow, 0) * 1000))
      if count == -1 && errno == EINTR { continue }
      guard count > 0 else { return nil }
      let chunk = output.availableData
      if chunk.isEmpty { return nil }
      printed.append(chunk)
      if let environment = parse(printed) { return environment }
    }
  }

  private static func drain(_ output: FileHandle) {
    Thread.detachNewThread { while !output.availableData.isEmpty {} }
  }

  static func parse(_ output: Data) -> [String: String]? {
    let parts = String(decoding: output, as: UTF8.self).components(separatedBy: marker)
    guard parts.count == 3 else { return nil }
    var environment: [String: String] = [:]
    for entry in parts[1].split(separator: "\0") {
      guard let end = entry.firstIndex(of: "=") else { continue }
      let name = String(entry[..<end])
      if !ownVariables.contains(name) { environment[name] = String(entry[entry.index(after: end)...]) }
    }
    return environment
  }
}
#endif
