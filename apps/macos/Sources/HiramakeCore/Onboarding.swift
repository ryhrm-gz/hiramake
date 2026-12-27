import Foundation
import Observation

/// The requests of the onboarding (`ServerClient`). A refusal is a `ProjectError`.
public protocol ProjectServer: Sendable {
  /// Adds a folder that is there. With `initGit` it is made a repository first if it is none.
  func addProject(at path: String, initGit: Bool) async throws
  /// Makes the folder, with a repository in it, and adds it.
  func createProject(at path: String) async throws
}

/// Why a project was not added, in the words of the page (`Commands.ts` in `apps/web`).
public enum ProjectError: LocalizedError, Equatable, Decodable {
  case invalidPath(String)
  /// The folder has to become a repository first. `outerRepository` is the one it is somewhere inside of.
  case needsGit(String, outerRepository: String?)
  case folderExists(String)
  case setupFailed(String)

  private enum Tag: String, Decodable {
    case InvalidProjectPath, ProjectNeedsGit, ProjectFolderExists, ProjectSetupFailed
  }

  private enum CodingKeys: String, CodingKey { case _tag, cwd, outerRepository, message }

  public init(from decoder: any Decoder) throws {
    let error = try decoder.container(keyedBy: CodingKeys.self)
    let cwd = try error.decode(String.self, forKey: .cwd)
    self =
      switch try error.decode(Tag.self, forKey: ._tag) {
      case .InvalidProjectPath: .invalidPath(cwd)
      case .ProjectNeedsGit:
        .needsGit(cwd, outerRepository: try error.decodeIfPresent(String.self, forKey: .outerRepository))
      case .ProjectFolderExists: .folderExists(cwd)
      case .ProjectSetupFailed: .setupFailed(try error.decode(String.self, forKey: .message))
      }
  }

  public var errorDescription: String? {
    switch self {
    case .invalidPath(let cwd): "無効なプロジェクトフォルダです (\(cwd))"
    case .needsGit(let cwd, _): "Git リポジトリではありません (\(cwd))"
    case .folderExists(let cwd):
      "同じ名前のフォルダかファイルがすでにあります。別の名前にするか、「既存のフォルダを選択」から追加してください (\(cwd))"
    case .setupFailed(let message): "プロジェクトを追加できませんでした: \(message)"
    }
  }
}

/// What the user sets when they first open the app, one step after the other. The settings themselves are in the
/// `Preferences`; here is how far they are, and the project they begin with.
@MainActor
@Observable
public final class Onboarding {
  public enum Step: Equatable, Sendable {
    case appearance, agents, project, done
  }

  public private(set) var step = Step.appearance
  private var isAdding = false
  private var server: (any ProjectServer)?

  public init() {}

  /// Nil while no server runs.
  public func connect(to server: (any ProjectServer)?) { self.server = server }

  /// The window is there before the server is.
  public var canAddProject: Bool { server != nil && !isAdding }

  /// Leaves `step`, unless that has been left already, as by a second press while the next one comes in.
  public func leave(_ step: Step) {
    guard self.step == step else { return }
    switch step {
    case .appearance: self.step = .agents
    case .agents: self.step = .project
    case .project where !isAdding: self.step = .done
    case .project, .done: break
    }
  }

  public func createProject(at path: String) async throws {
    try await add { try await $0.createProject(at: path) }
  }

  /// `confirmGit` is asked before a folder is made a repository, with the one it is inside of. Without its consent the
  /// step stays.
  public func addProject(at path: String, confirmGit: (_ outerRepository: String?) async -> Bool) async throws {
    do {
      try await add { try await $0.addProject(at: path, initGit: false) }
    } catch ProjectError.needsGit(_, let outerRepository) {
      guard await confirmGit(outerRepository) else { return }
      try await add { try await $0.addProject(at: path, initGit: true) }
    }
  }

  private func add(_ request: (any ProjectServer) async throws -> Void) async throws {
    guard canAddProject, let server else { return }
    isAdding = true
    defer { isAdding = false }
    try await request(server)
    step = .done
  }
}
