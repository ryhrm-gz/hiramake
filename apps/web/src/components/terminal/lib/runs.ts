import type { RunName, TerminalInfo } from "@hiramake/protocol";

/** A run command as it is in a worktree. */
export interface Run extends RunName {
  /** Where it runs, or last did. */
  readonly terminal: TerminalInfo | null;
  /** Whether it is still among the repository's commands. */
  readonly startable: boolean;
}

export const isRunning = ({ terminal }: Run): boolean => terminal?.status === "running";

/** The repository's run commands, and after them those that were taken out of the settings since they were started. */
export const runsIn = (
  commands: ReadonlyArray<RunName>,
  terminals: ReadonlyArray<TerminalInfo>,
): ReadonlyArray<Run> => [
  ...commands.map(({ runId, name }) => ({
    runId,
    name,
    terminal: terminals.find(({ run }) => run?.runId === runId) ?? null,
    startable: true,
  })),
  ...terminals.flatMap((terminal) =>
    terminal.run === null || commands.some(({ runId }) => runId === terminal.run?.runId)
      ? []
      : [{ ...terminal.run, terminal, startable: false }],
  ),
];
