import Foundation
import HiramakeMac
import Testing

@MainActor
private final class App {
  /// How many run at each look, of which the last goes on.
  var threads: [Int?] = [0]
  /// The looks at which something is half written.
  var drafts = 0..<0
  var confirms = true
  private(set) var asked: [Int] = []
  private(set) var installs = 0
  private(set) var looks = 0
  let defaults: UserDefaults
  let model: AppUpdateModel
  private let suite = "AppUpdateModelTests-\(UUID().uuidString)"

  init() {
    defaults = UserDefaults(suiteName: suite)!
    model = AppUpdateModel(version: "0.1.0", defaults: defaults, pause: .milliseconds(5))
    model.countRunningThreads = { [unowned self] in
      defer { looks += 1 }
      return threads[min(looks, threads.count - 1)]
    }
    model.hasDrafts = { [unowned self] in drafts.contains(looks - 1) }
    model.confirmRestart = { [unowned self] in
      asked.append($0)
      return confirms
    }
  }

  isolated deinit { defaults.removePersistentDomain(forName: suite) }

  func makeReady() { model.isReady(release) { [unowned self] in installs += 1 } }

  /// Fails rather than waits for good.
  func wait(until isSo: () -> Bool) async throws {
    let end = ContinuousClock.now + .seconds(5)
    while !isSo() {
      try #require(ContinuousClock.now < end)
      try await Task.sleep(for: .milliseconds(1))
    }
  }
}

private let release = AppRelease(
  version: "0.2.0", notes: ["Grok"], page: URL(string: "https://example.com/v0.2.0"))

@MainActor
struct AppUpdateModelTests {
  @Test func tellsOnlyWhatIsReadyUnlessTheUserAsked() {
    let app = App()
    app.model.found(release)
    app.model.fail("offline")
    app.model.foundNone()
    #expect(!app.model.isVisible)
    app.makeReady()
    #expect(app.model.phase == .ready && app.model.from == "0.1.0" && app.model.release == release)
  }

  @Test func tellsHowWhatTheUserAskedForGoes() {
    let app = App()
    #expect(app.model.check() && app.model.phase == .checking)
    #expect(!app.model.check())
    app.model.found(release)
    #expect(app.model.phase == .downloading && app.model.isBusy)
    app.model.fail("offline")
    #expect(app.model.phase == .failed("offline") && app.model.hasFailed)
    #expect(app.model.check())
    app.makeReady()
    // There is nothing to ask for any more.
    #expect(!app.model.check() && app.model.phase == .ready)
  }

  @Test func tellsThatThereIsNoneWhileTheUserLooks() {
    let app = App()
    app.model.isOpen = true
    _ = app.model.check()
    app.model.foundNone()
    #expect(app.model.phase == .latest)
    app.model.isOpen = false
    #expect(!app.model.isVisible)

    _ = app.model.check()
    app.model.foundNone()
    #expect(!app.model.isVisible)
  }

  @Test func restartsAtOnceWhenNothingRuns() async {
    let app = App()
    app.makeReady()
    await app.model.restartNow()
    #expect(app.model.phase == .restarting && app.installs == 1 && app.asked.isEmpty)
    // Only once, however often it is pressed.
    await app.model.restartNow()
    #expect(app.installs == 1)
  }

  @Test func asksBeforeItInterruptsThreads() async {
    let app = App()
    app.threads = [2]
    app.confirms = false
    app.makeReady()
    await app.model.restartNow()
    #expect(app.asked == [2] && app.installs == 0 && app.model.phase == .ready)
    app.confirms = true
    await app.model.restartNow()
    #expect(app.asked == [2, 2] && app.installs == 1)
  }

  @Test func waitsUntilNoThreadRuns() async throws {
    let app = App()
    // One ends and the next starts right after it. Then the server doesn't answer, so nobody knows.
    app.threads = [1, 1, 0, 0, 1, 0, 0, nil, 0]
    app.makeReady()
    app.model.restartWhenIdle()
    #expect(app.model.phase == .waiting)
    try await app.wait { app.installs > 0 }
    #expect(app.looks == 11 && app.model.phase == .restarting && app.asked.isEmpty)
  }

  @Test func waitsForWhatIsHalfWritten() async throws {
    let app = App()
    app.drafts = 1..<4
    app.makeReady()
    app.model.restartWhenIdle()
    try await app.wait { app.installs > 0 }
    #expect(app.looks == 7)
  }

  @Test func tellsWhatTheRestartWaitsFor() async throws {
    let app = App()
    #expect(app.model.obstacle == .nothing)
    app.threads = [2, 0]
    app.drafts = 0..<1000
    app.makeReady()
    app.model.restartWhenIdle()
    try await app.wait { app.looks == 1 && app.model.runningThreads == 2 }
    #expect(app.model.obstacle == .threads(2))
    try await app.wait { app.model.runningThreads == 0 }
    #expect(app.model.obstacle == .draft && app.model.phase == .waiting)
    app.drafts = 0..<0
    #expect(app.model.obstacle == .nothing)
    try await app.wait { app.installs > 0 }
  }

  @Test func stopsWaiting() async throws {
    let app = App()
    app.threads = [1, 1, 0]
    app.makeReady()
    app.model.restartWhenIdle()
    try await app.wait { app.looks == 1 }
    app.model.stopWaiting()
    try await Task.sleep(for: .milliseconds(40))
    #expect(app.model.phase == .ready && app.installs == 0 && app.looks == 1)
  }

  @Test func looksAtTheThreadsWhileTheUserDoes() async throws {
    let app = App()
    app.threads = [2, 1]
    app.makeReady()
    app.model.isOpen = true
    try await app.wait { app.model.runningThreads == 1 }
    app.model.isOpen = false
    let looks = app.looks
    try await Task.sleep(for: .milliseconds(40))
    #expect(app.looks <= looks + 1)
  }

  @Test func tellsOnceThatTheAppWasUpdated() {
    let app = App()
    app.makeReady()
    // It quit without having been updated.
    #expect(!AppUpdateModel(version: "0.1.0", defaults: app.defaults).isVisible)
    let next = AppUpdateModel(version: "0.2.0", defaults: app.defaults)
    #expect(next.phase == .updated && next.from == "0.1.0" && next.release == release)
    next.isOpen = true
    next.isOpen = false
    #expect(!next.isVisible)
    #expect(!AppUpdateModel(version: "0.2.0", defaults: app.defaults).isVisible)
  }

  @Test func looksForTheNextAfterAnUpdate() {
    let app = App()
    app.makeReady()
    let next = AppUpdateModel(version: "0.2.0", defaults: app.defaults)
    #expect(next.from == "0.1.0" && next.check())
    #expect(next.from == "0.2.0" && next.release == nil)
  }

  @Test func tellsThatTheAppWasUpdatedUntilTheUserHasSeenIt() async throws {
    let app = App()
    app.makeReady()
    let next = AppUpdateModel(version: "0.2.0", defaults: app.defaults, updatedHold: .milliseconds(5))
    try await Task.sleep(for: .milliseconds(20))
    #expect(next.phase == .updated)
    next.windowCameToFront()
    try await Task.sleep(for: .milliseconds(40))
    #expect(!next.isVisible)
  }
}
