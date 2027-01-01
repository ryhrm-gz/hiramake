import Foundation
import Observation

/// A version of the app, as the feed of its releases tells it.
public struct AppRelease: Codable, Equatable, Sendable {
  public let version: String
  /// What is new in it, in a few words each.
  public let notes: [String]
  /// Where all that is new is told.
  public let page: URL?

  public init(version: String, notes: [String] = [], page: URL? = nil) {
    self.version = version
    self.notes = notes
    self.page = page
  }
}

/// How far an update of the app itself is, and when the app restarts for it. To find, fetch and install one is not done
/// here (`AppUpdater`).
@MainActor
@Observable
public final class AppUpdateModel {
  public enum Phase: Equatable, Sendable {
    /// Nothing to tell. One may be on its way: until it is ready, only what the user asked for is told.
    case idle
    /// The user asked whether there is one.
    case checking
    /// They asked, and there is.
    case downloading
    /// They asked, and there is none.
    case latest
    /// It takes a restart, now or whenever the app quits.
    case ready
    /// The app restarts by itself once no thread runs.
    case waiting
    case restarting
    case failed(String)
    /// The app has restarted for it.
    case updated
  }

  /// What a restart still waits for. One at a time is told: the threads first, as they take the longest.
  public enum Obstacle: Equatable, Sendable {
    case threads(Int)
    case draft
    case nothing
  }

  /// What is kept for the start after an update, which has nothing else to tell it by.
  private struct Kept: Codable {
    let from: String
    let release: AppRelease
  }

  public private(set) var phase = Phase.idle
  /// The version the app has, or had before it was updated.
  public private(set) var from: String
  @ObservationIgnored private let version: String
  /// The one that is ready, on its way, or there now.
  public private(set) var release: AppRelease?
  /// When last asked. Nil while the server doesn't say.
  public private(set) var runningThreads: Int?

  /// Whether the user looks at what is told here.
  public var isOpen = false {
    didSet {
      guard isOpen != oldValue else { return }
      if isOpen { follow() } else { close() }
    }
  }

  @ObservationIgnored public var countRunningThreads: () async -> Int? = { nil }
  /// Whether the user has something half written, which a restart would lose.
  @ObservationIgnored public var hasDrafts: () -> Bool = { false }
  /// Whether the user wants to restart even so, with this many threads at work.
  @ObservationIgnored public var confirmRestart: (Int) -> Bool = { _ in true }

  @ObservationIgnored private var install: () -> Void = {}
  @ObservationIgnored private var following: Task<Void, Never>?
  @ObservationIgnored private var waiting: Task<Void, Never>?
  @ObservationIgnored private let defaults: UserDefaults
  /// Between two looks at the threads.
  @ObservationIgnored private let pause: Duration
  /// How long the user is told that the app was updated, once they can see it.
  @ObservationIgnored private let updatedHold: Duration
  private static let key = "update"
  /// A thread that ends can have another go on, as a project's lead does, and a queued message starts the next turn. So
  /// it takes more than one look at which nothing runs.
  private static let quietLooks = 3

  public init(
    version: String, defaults: UserDefaults = .standard, pause: Duration = .seconds(2),
    updatedHold: Duration = .seconds(6)
  ) {
    from = version
    self.version = version
    self.defaults = defaults
    self.pause = pause
    self.updatedHold = updatedHold
    guard let kept = defaults.data(forKey: Self.key).flatMap({ try? JSONDecoder().decode(Kept.self, from: $0) }),
      kept.release.version == version
    else { return }
    defaults.removeObject(forKey: Self.key)
    from = kept.from
    release = kept.release
    phase = .updated
  }

  public var isVisible: Bool { phase != .idle }

  public var isBusy: Bool { [.checking, .downloading, .restarting].contains(phase) }

  public var obstacle: Obstacle {
    if let runningThreads, runningThreads > 0 { return .threads(runningThreads) }
    return hasDrafts() ? .draft : .nothing
  }

  public var hasFailed: Bool { if case .failed = phase { true } else { false } }

  /// The user asks for an update. False if there is one to tell of already.
  public func check() -> Bool {
    switch phase {
    case .idle, .latest, .updated, .failed:
      from = version
      release = nil
      phase = .checking
      return true
    case .checking, .downloading, .ready, .waiting, .restarting:
      return false
    }
  }

  public func found(_ release: AppRelease) {
    guard phase == .checking else { return }
    self.release = release
    phase = .downloading
  }

  public func foundNone() {
    guard phase == .checking else { return }
    // Who closed what told of it has lost interest.
    phase = isOpen ? .latest : .idle
  }

  /// Only if the user has asked for what failed. Else it is tried again by itself.
  public func fail(_ reason: String) {
    guard isBusy else { return }
    phase = .failed(reason)
  }

  /// `install` quits the app, and starts the new one.
  public func isReady(_ release: AppRelease, install: @escaping () -> Void) {
    from = version
    self.release = release
    self.install = install
    defaults.set(try? JSONEncoder().encode(Kept(from: version, release: release)), forKey: Self.key)
    phase = .ready
  }

  /// Restarts, if need be after asking the user.
  public func restartNow() async {
    guard phase == .ready || phase == .waiting else { return }
    await count()
    // It may have been the time in the meantime.
    guard phase == .ready || phase == .waiting else { return }
    if let runningThreads, runningThreads > 0, !confirmRestart(runningThreads) { return }
    restart()
  }

  /// Restarts once no thread runs and nothing is half written. What is started until then is waited for too.
  public func restartWhenIdle() {
    guard phase == .ready else { return }
    phase = .waiting
    waiting = Task { [weak self, pause] in
      var quiet = 0
      while !Task.isCancelled {
        await self?.count()
        guard let self, phase == .waiting else { return }
        quiet = runningThreads == 0 && !hasDrafts() ? quiet + 1 : 0
        if quiet == Self.quietLooks { return restart() }
        try? await Task.sleep(for: pause)
      }
    }
  }

  public func stopWaiting() {
    guard phase == .waiting else { return }
    waiting?.cancel()
    phase = .ready
  }

  /// The user has the window in front of them.
  public func windowCameToFront() {
    guard phase == .updated else { return }
    Task { [weak self, updatedHold] in
      try? await Task.sleep(for: updatedHold)
      guard let self, phase == .updated, !isOpen else { return }
      phase = .idle
    }
  }

  private func restart() {
    waiting?.cancel()
    phase = .restarting
    install()
  }

  private func count() async { runningThreads = await countRunningThreads() }

  private func follow() {
    following = Task { [weak self, pause] in
      while !Task.isCancelled {
        await self?.count()
        try? await Task.sleep(for: pause)
      }
    }
  }

  private func close() {
    following?.cancel()
    switch phase {
    case .latest, .updated, .failed: phase = .idle
    default: break
    }
  }
}
