// What the rows of the sidebar show. A row is drawn anew only when this has changed, and it gets nothing else of the
// state, so that it can't show what it is not told about.

public struct RepositoryRowState: Equatable, Sendable {
  /// Without its worktrees, which have rows of their own.
  public let repository: SidebarState.Repository
  public let canCreate: Bool
  public let canRename: Bool
  public let canRemove: Bool
  public let canChangeIcon: Bool
}

public struct ProjectRowState: Equatable, Sendable {
  public let project: SidebarState.Project
  public let isActive: Bool
  /// Its name, and whether it is paused.
  public let canChange: Bool
  public let canDelete: Bool
}

public struct WorktreeRowState: Equatable, Sendable {
  public let worktree: SidebarState.Worktree
  public let git: WorktreeGitState?
  public let runs: WorktreeRunsState?
  public let isActive: Bool
  public let isConnected: Bool
  public let canRemove: Bool
}

public struct ThreadRowState: Equatable, Sendable {
  public let thread: SidebarState.Thread
  public let repositoryIcon: String?
  public let git: WorktreeGitState?
  public let isActive: Bool
  public let isConnected: Bool
  public let displayFields: Set<SidebarDisplayField>
}

/// The one thing that a worktree's row has words for.
public enum WorktreeWord: Equatable, Sendable {
  case approvals(Int)
  case deleting, settingUp, setupFailed
  case stopped(SidebarState.Worktree.Stopped)
  case standing(WorktreeGitState.Standing)
  /// How the thread of a project stands that has it. Never `working`, `proposed` or `completed`: the mark says the one,
  /// there is no worktree yet with the other, and nothing is left to say with the last.
  case project(ProjectThreadStatus)
}

extension WorktreeRowState {
  /// First what is asked of the user, then what is done to the worktree, then how far the work in it has come.
  public var word: WorktreeWord? {
    if worktree.approvalCount > 0 { return .approvals(worktree.approvalCount) }
    if worktree.deleting { return .deleting }
    if worktree.setupStatus == .running { return .settingUp }
    if worktree.setupStatus == .failed { return .setupFailed }
    let standing = git?.standing
    if worktree.projectStatus == .needsYou { return .project(.needsYou) }
    if standing == .conflicts || standing == .changesRequested { return standing.map(WorktreeWord.standing) }
    // What is still at work, or was stopped in it, may change what there is to merge or would be lost with the worktree.
    if let stopped = worktree.stopped { return .stopped(stopped) }
    if worktree.isAtWork { return nil }
    if let standing { return .standing(standing) }
    return switch worktree.projectStatus {
    case .review: .project(.review)
    case .waiting: .project(.waiting)
    case .needsYou, .working, .proposed, .completed, nil: nil
    }
  }
}

extension SidebarState.Worktree {
  /// A thread runs in it, or one of a project's has more to do before it is the user's turn.
  public var isAtWork: Bool { runningCount > 0 || projectStatus == .working }
}

extension SidebarState {
  public func row(of project: Project) -> ProjectRowState {
    let canChange = connected && !project.deleting
    return ProjectRowState(
      project: project, isActive: activePath == project.path, canChange: canChange,
      canDelete: canChange && !confirmingRemoval)
  }

  public func row(of repository: Repository) -> RepositoryRowState {
    var alone = repository
    alone.worktrees = []
    return RepositoryRowState(
      repository: alone, canCreate: connected && !repository.creating, canRename: connected,
      canRemove: connected && !removingRepository && !confirmingRemoval, canChangeIcon: connected)
  }

  public func row(of worktree: Worktree, git: WorktreeGitState?, runs: WorktreeRunsState?) -> WorktreeRowState {
    WorktreeRowState(
      worktree: worktree, git: git, runs: runs, isActive: activePath == worktree.path, isConnected: connected,
      canRemove: !worktree.isRoot && connected && !worktree.deleting && !confirmingRemoval)
  }

  public func row(
    of thread: Thread, repositoryIcon: String?, git: WorktreeGitState?, displayFields: Set<SidebarDisplayField>
  ) -> ThreadRowState {
    ThreadRowState(
      thread: thread,
      repositoryIcon: repositoryIcon,
      // Archived threads no longer have an active worktree, so they must not inherit the root worktree's PR.
      git: thread.archived ? nil : git,
      isActive: activeThreadId == thread.threadId,
      isConnected: connected,
      displayFields: displayFields)
  }
}
