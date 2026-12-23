import Foundation
import Testing

@testable import HiramakeCore

private let thread = NamedThread(threadId: "t1", title: "Fix the login", place: "app · fix-login")

@Test func notificationsAreReadAsTheServerSendsThem() throws {
  let file = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "Fixtures/notifications.json")
  let messages = try JSONDecoder().decode([NotificationMessage].self, from: Data(contentsOf: file))
  #expect(
    messages == [
      .waiting([thread]),
      .notice(ThreadNotice(thread: thread, kind: .approval, text: "Bash: bun test")),
      .notice(ThreadNotice(thread: thread, kind: .question, text: "Which one?")),
      .notice(ThreadNotice(thread: thread, kind: .completed, text: "")),
      .notice(ThreadNotice(thread: thread, kind: .failed, text: "offline")),
    ])
  #expect(messages.count == ThreadNotice.Kind.allCases.count + 1)
}

/// Gives the messages of one connection after another, and then stays connected.
private actor FakeSource: NotificationSource {
  private var connections: [[NotificationMessage]]

  init(_ connections: [[NotificationMessage]]) { self.connections = connections }

  private func next() -> [NotificationMessage]? { connections.isEmpty ? nil : connections.removeFirst() }

  nonisolated func notifications() -> AsyncThrowingStream<NotificationMessage, any Error> {
    AsyncThrowingStream { continuation in
      Task {
        guard let messages = await next() else { return }
        for message in messages { continuation.yield(message) }
        continuation.finish(throwing: URLError(.networkConnectionLost))
      }
    }
  }
}

@MainActor
private final class FakeDisplay: NotificationDisplay {
  var isWatched = false
  var notices: [ThreadNotice] = []
  var sounds: [NoticeSound] = []
  var waiting: [[NamedThread]] = []

  func show(_ notice: ThreadNotice, sound: NoticeSound) {
    notices.append(notice)
    sounds.append(sound)
  }
  func showWaiting(_ threads: [NamedThread]) { waiting.append(threads) }
}

@MainActor
@Suite struct NotificationFeedTests {
  private let request = ThreadNotice(thread: thread, kind: .question, text: "Which one?")
  private let end = ThreadNotice(thread: thread, kind: .completed, text: "Done")

  /// What is shown of a request and an end, with a waiting thread in between and none after a lost connection.
  private func shown(isWatched: Bool = false, _ change: (Preferences) -> Void = { _ in }) async throws
    -> FakeDisplay
  {
    let name = "hiramake-tests-\(UUID().uuidString)"
    let defaults = try #require(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let preferences = Preferences(defaults)
    change(preferences)
    let display = FakeDisplay()
    display.isWatched = isWatched
    let feed = NotificationFeed(preferences: preferences, display: display, retryDelay: .milliseconds(1))
    feed.connect(to: FakeSource([[.notice(request), .waiting([thread])], [.waiting([]), .notice(end), .waiting([])]]))
    let deadline = ContinuousClock.now + .seconds(5)
    while display.waiting.count < 3 && ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(1)) }
    #expect(display.waiting == [[thread], [], []])
    // Without a server nothing waits.
    feed.connect(to: nil)
    #expect(display.waiting.count == 4 && display.waiting.last == [])
    return display
  }

  @Test func showsWhatHappensWithItsSoundAlsoAfterALostConnection() async throws {
    let display = try await shown {
      $0[.question].sound = .file("Glass.aiff")
      $0[.completed].sound = .none
    }
    #expect(display.notices == [request, end])
    #expect(display.sounds == [.file("Glass.aiff"), .none])
  }

  @Test func leavesOutWhatTheUserSeesOrDoesNotWant() async throws {
    #expect(try await shown(isWatched: true).notices == [])
    #expect(try await shown { $0[.question].isOn = false }.notices == [end])
    #expect(try await shown { $0[.completed].isOn = false }.notices == [request])
  }
}

@Test func soundsAreTheFilesThatCanBePlayed() throws {
  let root = FileManager.default.temporaryDirectory.appending(path: "hiramake-tests-\(UUID().uuidString)")
  defer { try? FileManager.default.removeItem(at: root) }
  let folders = ["user", "system"].map { root.appending(path: $0) }
  for (folder, names) in zip(folders, [["bell.wav", "note.txt"], ["Glass.aiff", "bell.wav"]]) {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    for name in names { try Data().write(to: folder.appending(path: name)) }
  }
  let sounds = NoticeSound.files(in: folders + [root.appending(path: "missing")])
  #expect(sounds == [.file("bell.wav"), .file("Glass.aiff")])
  #expect(sounds.map(\.label) == ["bell", "Glass"])
  // The user's own comes before the system's.
  #expect(sounds[0].url(in: folders)?.path == folders[0].appending(path: "bell.wav").path)
  #expect(NoticeSound.file("gone.wav").url(in: folders) == nil && NoticeSound.none.url(in: folders) == nil)
  // Wherever this version of the system has it.
  let standard = try #require(NoticeSound.standard.url())
  #expect(FileManager.default.fileExists(atPath: standard.path))
}
