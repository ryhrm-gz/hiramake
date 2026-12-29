import Foundation

// What `/notifications` tells (`packages/protocol/src/index.ts`). `test/protocol.test.ts` checks that both sides have
// the same.

/// A thread by what the user knows it by.
public struct NamedThread: Decodable, Equatable, Identifiable, Sendable {
  public let threadId: String
  public let title: String
  /// The repository and the branch it runs in.
  public let place: String

  public var id: String { threadId }
}

/// What the user can be notified of.
public enum NoticeKind: String, Decodable, CaseIterable, Sendable {
  case approval, question, completed, failed
  case checksPassed, checksFailed

  public func label(in language: AppLanguage) -> String {
    let s = language.strings.notices
    return switch self {
    case .approval: s.approval
    case .question: s.question
    case .completed: s.completed
    case .failed: s.failed
    case .checksPassed: s.checksPassed
    case .checksFailed: s.checksFailed
    }
  }

  /// Whether a thread goes on only once the user answers.
  public var isRequest: Bool { self == .approval || self == .question }
}

/// What a notification is about, which it opens when it is picked.
public enum NoticeSubject: Hashable, Sendable {
  case thread(String)
  /// The one of the worktree in this folder.
  case pullRequest(String)

  private static let threadPrefix = "thread:"
  private static let pullRequestPrefix = "pullRequest:"

  /// What a link to the app is about, `hiramake://thread/<id>`, as the server gives it to other apps.
  public init?(link: URL) {
    guard link.host() == "thread", link.pathComponents.count == 2, let id = link.pathComponents.last else { return nil }
    self = .thread(id)
  }

  /// Kept with the notification, which may outlive this run of the app.
  public var identifier: String {
    switch self {
    case .thread(let id): Self.threadPrefix + id
    case .pullRequest(let path): Self.pullRequestPrefix + path
    }
  }

  public init?(identifier: String) {
    if identifier.hasPrefix(Self.threadPrefix) {
      self = .thread(String(identifier.dropFirst(Self.threadPrefix.count)))
    } else if identifier.hasPrefix(Self.pullRequestPrefix) {
      self = .pullRequest(String(identifier.dropFirst(Self.pullRequestPrefix.count)))
    } else {
      return nil
    }
  }
}

/// Something just happened that the user may be waiting for.
public struct UserNotice: Equatable, Sendable {
  public let subject: NoticeSubject
  public let title: String
  /// The repository and the branch.
  public let place: String
  public let kind: NoticeKind
  /// What the agent asks for or said last, why it failed, or which checks did; it may be empty.
  public let text: String
}

public enum NotificationMessage: Decodable, Equatable, Sendable {
  /// All the threads that wait for an answer now, those that have waited longest first.
  case waiting([NamedThread])
  case notice(UserNotice)

  private enum CodingKeys: String, CodingKey { case tag = "_tag", threads, threadId, path, title, place, kind, text }
  private enum Tag: String, Decodable {
    case waiting = "WaitingThreads", thread = "ThreadNotice", pullRequest = "PullRequestNotice"
  }

  public init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    func notice(of subject: NoticeSubject) throws -> UserNotice {
      UserNotice(
        subject: subject,
        title: try container.decode(String.self, forKey: .title),
        place: try container.decode(String.self, forKey: .place),
        kind: try container.decode(NoticeKind.self, forKey: .kind),
        text: try container.decode(String.self, forKey: .text))
    }
    switch try container.decode(Tag.self, forKey: .tag) {
    case .waiting: self = .waiting(try container.decode([NamedThread].self, forKey: .threads))
    case .thread: self = .notice(try notice(of: .thread(try container.decode(String.self, forKey: .threadId))))
    case .pullRequest: self = .notice(try notice(of: .pullRequest(try container.decode(String.self, forKey: .path))))
    }
  }
}

/// Where the notifications come from; the server but in tests.
public protocol NotificationSource: Sendable {
  /// Starts with the threads that wait now, and goes on until the connection is lost.
  func notifications() -> AsyncThrowingStream<NotificationMessage, any Error>
}

/// Where they go to.
@MainActor
public protocol NotificationDisplay: AnyObject {
  /// Whether the user has the threads before them, and so sees for themselves what happens.
  var isWatched: Bool { get }
  func show(_ notice: UserNotice, sound: NoticeSound)
  /// These and no others wait. What was shown of any other's request is out of date.
  func showWaiting(_ threads: [NamedThread])
}

/// Follows the server's notifications while it runs, and shows those that the user wants and would miss.
@MainActor
public final class NotificationFeed {
  private let preferences: Preferences
  private let retryDelay: Duration
  private weak var display: (any NotificationDisplay)?
  private var following: Task<Void, Never>?

  public init(preferences: Preferences, display: any NotificationDisplay, retryDelay: Duration = .seconds(1)) {
    self.preferences = preferences
    self.display = display
    self.retryDelay = retryDelay
  }

  /// Follows `source` instead of the one before; nil while no server runs, when no thread can wait.
  public func connect(to source: (any NotificationSource)?) {
    following?.cancel()
    following = nil
    guard let source else {
      display?.showWaiting([])
      return
    }
    following = Task { [weak self, retryDelay] in
      while !Task.isCancelled {
        // In development the server starts anew by itself, so a lost connection is only one to open again.
        do {
          for try await message in source.notifications() {
            if Task.isCancelled { return }
            self?.received(message)
          }
        } catch {}
        try? await Task.sleep(for: retryDelay)
      }
    }
  }

  private func received(_ message: NotificationMessage) {
    guard let display else { return }
    switch message {
    case .waiting(let threads):
      display.showWaiting(threads)
    case .notice(let notice):
      let setting = preferences[notice.kind]
      if setting.isOn && !display.isWatched { display.show(notice, sound: setting.sound) }
    }
  }
}
