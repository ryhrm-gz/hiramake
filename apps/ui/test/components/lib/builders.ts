import {
  defaultWorktreeSetup,
  emptyWorkspace,
  type GitStatus,
  type ProjectState,
  type TerminalInfo,
  type ThreadState,
  type WorkspaceState,
  type WorktreeState,
} from "@hiramake/protocol";

/** Its id is its folder, as a worktree's. */
export const makeProject = (cwd: string, overrides: Partial<ProjectState> = {}): ProjectState => ({
  projectId: cwd,
  cwd,
  branch: "main",
  worktreeSetup: defaultWorktreeSetup,
  addedSeq: 1,
  addedAt: "2026-12-13T10:00:00.000Z",
  removed: false,
  ...overrides,
});

export const makeWorkspace = (overrides: Partial<WorkspaceState> = {}): WorkspaceState => ({
  ...emptyWorkspace,
  ...overrides,
});

export const makeWorktree = (path: string, projectId: string, branch: string, createdSeq = 2): WorktreeState => ({
  worktreeId: path,
  projectId,
  path,
  branch,
  setup: null,
  createdSeq,
  createdAt: "2026-12-13T10:00:02.000Z",
  removed: false,
});

export const userMessage = (text: string) => ({
  _tag: "UserMessage" as const,
  id: `msg-${text}`,
  turnId: "turn-1",
  text,
  attachments: [],
  at: "2026-12-13T10:00:03.000Z",
});

export const makeThread = (overrides: Partial<ThreadState> = {}): ThreadState => ({
  threadId: "t1",
  projectId: overrides.cwd ?? "/Users/me/hiramake",
  worktreeId: null,
  title: null,
  provider: "claude",
  cwd: "/Users/me/hiramake",
  model: "claude-sonnet-4-5",
  effort: null,
  permissionMode: "default",
  permissionModeSeq: 1,
  gitAction: null,
  providerSessionId: "ps-1",
  status: "idle",
  activeTurnId: null,
  turnStartedAt: null,
  queuedMessages: [],
  stopped: false,
  createdSeq: 1,
  startedAt: "2026-12-13T10:00:01.000Z",
  updatedAt: "2026-12-13T10:00:01.000Z",
  lastSeq: 1,
  pendingApprovals: [],
  ...overrides,
});

export const makeGitStatus = (path: string, overrides: Partial<GitStatus> = {}): GitStatus => {
  const files = overrides.files ?? [];
  return {
    path,
    branch: "main",
    headOid: "0123456789abcdef0123456789abcdef01234567",
    detached: false,
    upstream: null,
    ahead: 0,
    behind: 0,
    primaryBranch: null,
    baseBranch: null,
    commitsAheadOfBase: 0,
    commitsBehindBase: 0,
    push: null,
    files,
    totalFiles: overrides.totalFiles ?? files.length,
    filesTruncated: overrides.filesTruncated ?? false,
    ...overrides,
  };
};

export const makeTerminalInfo = (terminalId: string, overrides: Partial<TerminalInfo> = {}): TerminalInfo => ({
  terminalId,
  cwd: "/tmp/repo",
  shell: "/bin/zsh",
  title: "zsh",
  cols: 80,
  rows: 24,
  status: "running",
  exitCode: null,
  createdAt: "2026-12-13T10:00:00.000Z",
  ...overrides,
});
