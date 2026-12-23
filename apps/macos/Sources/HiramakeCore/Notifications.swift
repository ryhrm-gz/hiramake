import Foundation

// What `/notifications` tells (`packages/protocol/src/index.ts`). `test/protocol.test.ts` checks that both sides have
// the same.

/// A thread by what the user knows it by.
public struct NamedThread: Decodable, Equatable, Identifiable, Sendable {
  public let threadId: String
  public let title: String
  /// The project and the branch it runs in.
  public let place: String

  public var id: String { threadId }

  public init(threadId: String, title: String, place: String) {
    self.threadId = threadId
    self.title = title
    self.place = place
  }
}

/// Something just happened in a thread that the user may be waiting for.
public struct ThreadNotice: Decodable, Equatable, Sendable {
  public enum Kind: String, Decodable, CaseIterable, Sendable {
    case approval, question, completed, failed

    public var label: String {
      switch self {
      case .approval: "承認待ち"
      case .question: "質問"
      case .completed: "完了"
      case .failed: "エラー"
      }
    }

    /// Whether the thread goes on only once the user answers.
    public var isRequest: Bool { self == .approval || self == .question }
  }

  public let thread: NamedThread
  public let kind: Kind
  /// What the agent asks for or said last, or why it failed; it may be empty.
  public let text: String

  public init(thread: NamedThread, kind: Kind, text: String) {
    self.thread = thread
    self.kind = kind
    self.text = text
  }

  private enum CodingKeys: CodingKey { case kind, text }

  public init(from decoder: any Decoder) throws {
    thread = try NamedThread(from: decoder)
    let container = try decoder.container(keyedBy: CodingKeys.self)
    kind = try container.decode(Kind.self, forKey: .kind)
    text = try container.decode(String.self, forKey: .text)
  }
}

public enum NotificationMessage: Decodable, Equatable, Sendable {
  /// All the threads that wait for an answer now, those that have waited longest first.
  case waiting([NamedThread])
  case notice(ThreadNotice)

  private enum CodingKeys: String, CodingKey { case tag = "_tag", threads }
  private enum Tag: String, Decodable { case waiting = "WaitingThreads", notice = "ThreadNotice" }

  public init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    switch try container.decode(Tag.self, forKey: .tag) {
    case .waiting: self = .waiting(try container.decode([NamedThread].self, forKey: .threads))
    case .notice: self = .notice(try ThreadNotice(from: decoder))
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
  func show(_ notice: ThreadNotice, sound: NoticeSound)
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
