import Foundation
import Testing

@testable import HiramakeCore

/// A shell that is the script `body`; what it was asked to run is in `$4`.
private func withShell(_ body: String, _ use: (String) async throws -> Void) async throws {
  let file = FileManager.default.temporaryDirectory.appending(path: "hiramake-shell-\(UUID().uuidString)")
  try "#!/bin/sh\n\(body)\n".write(to: file, atomically: true, encoding: .utf8)
  try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: file.path)
  defer { try? FileManager.default.removeItem(at: file) }
  try await use(file.path)
}

@Suite struct LoginShellTests {
  @Test func addsWhatTheShellSetsWhateverItPrints() async throws {
    try await withShell(
      """
      echo "Welcome back"; echo "a warning" >&2
      PATH=/opt/tools:/usr/bin; MULTI='two
      lines=2'; export PATH MULTI
      eval "$4"
      echo "Goodbye"
      """
    ) { shell in
      let environment = await LoginShell.environment(base: ["PATH": "/usr/bin", "KEPT": "yes"], shell: shell)
      #expect(environment["PATH"] == "/opt/tools:/usr/bin")
      #expect(environment["MULTI"] == "two\nlines=2")
      #expect(environment["KEPT"] == "yes")
      #expect(environment["SHLVL"] == nil)
    }
  }

  @Test func doesNotWaitForWhatTheProfileLeavesRunning() async throws {
    // In a session of its own, as a daemon is, and with the shell's output still open.
    let daemon = #"/usr/bin/perl -MPOSIX -e 'exit if fork; setsid; sleep 5'"#
    let clock = ContinuousClock()
    let answered = try await clock.measure {
      try await withShell("PATH=/opt/tools; export PATH\n\(daemon)\neval \"$4\"") {
        #expect(await LoginShell.environment(base: [:], shell: $0)["PATH"] == "/opt/tools")
      }
    }
    #expect(answered < .seconds(4))
    let gaveUp = try await clock.measure {
      try await withShell("\(daemon)\n/bin/sleep 60") {
        #expect(await LoginShell.environment(base: [:], shell: $0, timeout: 0.3) == [:])
      }
    }
    #expect(gaveUp < .seconds(4))
  }

  @Test func keepsTheBaseWhenTheShellFailsOrHangs() async throws {
    let base = ["PATH": "/usr/bin"]
    #expect(await LoginShell.environment(base: base, shell: "/no/such/shell") == base)
    try await withShell("exit 1") { #expect(await LoginShell.environment(base: base, shell: $0) == base) }
    try await withShell("/bin/sleep 60") {
      #expect(await LoginShell.environment(base: base, shell: $0, timeout: 0.3) == base)
    }
  }
}
