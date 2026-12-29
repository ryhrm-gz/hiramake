import Foundation
import Testing

@testable import HiramakeCore

private let thread = NamedThread(threadId: "t1", title: "Fix the login", place: "app · fix-login")

private func notice(_ kind: NoticeKind, _ text: String, of subject: NoticeSubject = .thread("t1")) -> UserNotice {
  UserNotice(subject: subject, title: "Fix the login", place: "app · fix-login", kind: kind, text: text)
}

@Test func notificationsAreReadAsTheServerSendsThem() throws {
  let messages = try JSONDecoder().decode([NotificationMessage].self, from: fixtureData("notifications"))
  #expect(
    messages == [
      .waiting([thread]),
      .notice(notice(.approval, "Bash: bun test")),
      .notice(notice(.question, "Which one?")),
      .notice(notice(.completed, "")),
      .notice(notice(.failed, "offline")),
      .notice(notice(.checksPassed, "", of: .pullRequest("/wt/fix-login"))),
      .notice(notice(.checksFailed, "test, lint", of: .pullRequest("/wt/fix-login"))),
    ])
  #expect(messages.count == NoticeKind.allCases.count + 1)
}

@Test func aNotificationKeepsWhatItIsAbout() {
  for subject in [NoticeSubject.thread("t1"), .pullRequest("/wt/fix-login")] {
    #expect(NoticeSubject(identifier: subject.identifier) == subject)
  }
  #expect(NoticeSubject(identifier: "t1") == nil)
}

@Test(arguments: [
  ("hiramake://thread/t1", NoticeSubject.thread("t1")),
  ("hiramake-dev://thread/t1", .thread("t1")),
  ("hiramake://thread", nil),
  ("hiramake://thread/", nil),
  ("hiramake://thread/t1/more", nil),
  ("hiramake://settings/t1", nil),
])
func aLinkOpensItsThread(link: String, subject: NoticeSubject?) throws {
  #expect(NoticeSubject(link: try #require(URL(string: link))) == subject)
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
  var notices: [UserNotice] = []
  var sounds: [NoticeSound] = []
  var waiting: [[NamedThread]] = []

  func show(_ notice: UserNotice, sound: NoticeSound) {
    notices.append(notice)
    sounds.append(sound)
  }
  func showWaiting(_ threads: [NamedThread]) { waiting.append(threads) }
}

@MainActor
@Suite struct NotificationFeedTests {
  private let request = notice(.question, "Which one?")
  private let end = notice(.completed, "Done")

  /// What is shown of a request and an end, with a waiting thread in between and none after a lost connection.
  private func shown(isWatched: Bool = false, _ change: (Preferences) -> Void = { _ in }) async throws
    -> FakeDisplay
  {
    try await withTemporaryDefaults { defaults in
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
  #expect(sounds.map { $0.label(in: .en) } == ["bell", "Glass"])
  // The user's own comes before the system's.
  #expect(sounds[0].url(in: folders)?.path == folders[0].appending(path: "bell.wav").path)
  #expect(NoticeSound.file("gone.wav").url(in: folders) == nil && NoticeSound.none.url(in: folders) == nil)
  // Wherever this version of the system has it.
  _ = try #require(NoticeSound.standard.url())
}
