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

public struct WorktreeRowState: Equatable, Sendable {
  public let worktree: SidebarState.Worktree
  public let git: WorktreeGitState?
  public let runs: WorktreeRunsState?
  public let isActive: Bool
  public let isConnected: Bool
  public let canRemove: Bool
}

/// The one thing that a worktree's row has words for.
public enum WorktreeWord: Equatable, Sendable {
  case approvals(Int)
  case deleting, settingUp, setupFailed
  case stopped(SidebarState.Worktree.Stopped)
  case standing(WorktreeGitState.Standing)
}

extension WorktreeRowState {
  /// First what is asked of the user, then what is done to the worktree, then how far the work in it has come.
  public var word: WorktreeWord? {
    if worktree.approvalCount > 0 { return .approvals(worktree.approvalCount) }
    if worktree.deleting { return .deleting }
    if worktree.setupStatus == .running { return .settingUp }
    if worktree.setupStatus == .failed { return .setupFailed }
    let standing = git?.standing
    if standing == .conflicts || standing == .changesRequested { return standing.map(WorktreeWord.standing) }
    // What is still at work, or was stopped in it, may change what there is to merge or would be lost with the worktree.
    if let stopped = worktree.stopped { return .stopped(stopped) }
    return worktree.runningCount > 0 ? nil : standing.map(WorktreeWord.standing)
  }
}

extension SidebarState {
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
}
