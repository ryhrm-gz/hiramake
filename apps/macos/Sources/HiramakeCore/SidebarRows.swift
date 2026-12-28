// What the rows of the sidebar show. A row is drawn anew only when this has changed, and it gets nothing else of the
// state, so that it can't show what it is not told about.

public struct ProjectRowState: Equatable, Sendable {
  /// Without its worktrees, which have rows of their own.
  public let project: SidebarState.Project
  public let canCreate: Bool
  public let canRename: Bool
  public let canRemove: Bool
  public let canChangeIcon: Bool
}

public struct WorktreeRowState: Equatable, Sendable {
  public let worktree: SidebarState.Worktree
  public let git: WorktreeGitState?
  public let isActive: Bool
  public let isConnected: Bool
  public let canRemove: Bool
}

extension SidebarState {
  public func row(of project: Project) -> ProjectRowState {
    var alone = project
    alone.worktrees = []
    return ProjectRowState(
      project: alone, canCreate: connected && !project.creating, canRename: connected,
      canRemove: connected && !removingProject && !confirmingRemoval, canChangeIcon: connected)
  }

  public func row(of worktree: Worktree, git: WorktreeGitState?) -> WorktreeRowState {
    WorktreeRowState(
      worktree: worktree, git: git, isActive: activePath == worktree.path, isConnected: connected,
      canRemove: !worktree.isRoot && connected && !worktree.deleting && !confirmingRemoval)
  }
}
