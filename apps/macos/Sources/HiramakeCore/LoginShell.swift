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

    let deadline = DispatchWorkItem { child.killAll() }
    DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: deadline)
    DispatchQueue.global().async { _ = try? child.errorOutput.readToEnd() }
    let output = (try? child.output.readToEnd()) ?? Data()
    deadline.cancel()
    _ = child.waitUntilExit()
    return parse(output)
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
