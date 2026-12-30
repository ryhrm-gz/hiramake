import Foundation
import Observation

/// The requests of the onboarding (`ServerClient`). A refusal is a `RepositoryError`.
public protocol RepositoryServer: Sendable {
  /// Adds a folder that is there. With `initGit` it is made a repository first if it is none.
  func addRepository(at path: String, initGit: Bool) async throws
  /// Makes the folder, with a repository in it, and adds it.
  func createRepository(at path: String) async throws
}

/// Why a repository was not added, in the words of the page (`Commands.ts` in `apps/web`).
public enum RepositoryError: LocalizedError, Equatable, Decodable {
  case invalidPath(String)
  /// The folder has to become a repository first. `outerRepository` is the one it is somewhere inside of.
  case needsGit(String, outerRepository: String?)
  case folderExists(String)
  case setupFailed(String)

  private enum Tag: String, Decodable {
    case InvalidRepositoryPath, RepositoryNeedsGit, RepositoryFolderExists, RepositorySetupFailed
  }

  private enum CodingKeys: String, CodingKey { case _tag, cwd, outerRepository, message }

  public init(from decoder: any Decoder) throws {
    let error = try decoder.container(keyedBy: CodingKeys.self)
    let cwd = try error.decode(String.self, forKey: .cwd)
    self =
      switch try error.decode(Tag.self, forKey: ._tag) {
      case .InvalidRepositoryPath: .invalidPath(cwd)
      case .RepositoryNeedsGit:
        .needsGit(cwd, outerRepository: try error.decodeIfPresent(String.self, forKey: .outerRepository))
      case .RepositoryFolderExists: .folderExists(cwd)
      case .RepositorySetupFailed: .setupFailed(try error.decode(String.self, forKey: .message))
      }
  }

  public func message(in language: AppLanguage) -> String {
    let s = language.strings.repository
    return switch self {
    case .invalidPath(let cwd): s.errorInvalidPath(cwd: cwd)
    case .needsGit(let cwd, _): s.errorNeedsGit(cwd: cwd)
    case .folderExists(let cwd): s.errorFolderExists(cwd: cwd)
    case .setupFailed(let message): s.errorSetupFailed(message: message)
    }
  }

  public var errorDescription: String? { message(in: .fallback) }
}

/// What the user sets when they first open the app, one step after the other. The settings themselves are in the
/// `Preferences`; here is how far they are, and the repository they begin with.
@MainActor
@Observable
public final class Onboarding {
  public enum Step: Equatable, Sendable {
    case appearance, agents, repository, done
  }

  public private(set) var step = Step.appearance
  private var isAdding = false
  private var server: (any RepositoryServer)?

  public init() {}

  /// Nil while no server runs.
  public func connect(to server: (any RepositoryServer)?) { self.server = server }

  /// The window is there before the server is.
  public var canAddRepository: Bool { server != nil && !isAdding }

  /// Leaves `step`, unless that has been left already, as by a second press while the next one comes in.
  public func leave(_ step: Step) {
    guard self.step == step else { return }
    switch step {
    case .appearance: self.step = .agents
    case .agents: self.step = .repository
    case .repository where !isAdding: self.step = .done
    case .repository, .done: break
    }
  }

  public func createRepository(at path: String) async throws {
    try await add { try await $0.createRepository(at: path) }
  }

  /// `confirmGit` is asked before a folder is made a repository, with the one it is inside of. Without its consent the
  /// step stays.
  public func addRepository(at path: String, confirmGit: (_ outerRepository: String?) async -> Bool) async throws {
    do {
      try await add { try await $0.addRepository(at: path, initGit: false) }
    } catch RepositoryError.needsGit(_, let outerRepository) {
      guard await confirmGit(outerRepository) else { return }
      try await add { try await $0.addRepository(at: path, initGit: true) }
    }
  }

  private func add(_ request: (any RepositoryServer) async throws -> Void) async throws {
    guard canAddRepository, let server else { return }
    isAdding = true
    defer { isAdding = false }
    try await request(server)
    step = .done
  }
}
