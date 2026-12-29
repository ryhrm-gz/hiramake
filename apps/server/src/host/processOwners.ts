import { orderedRepositories, type ResourceOwner, type WorkspaceState } from "@hiramake/protocol";
import type { Caller } from "@hiramake/protocol/cli";
import type { ProcessCommand, ProcessSample, ProcessTable } from "./processTable";
import type { TerminalShell } from "./TerminalService";

export interface OwnedProcess {
  readonly sample: ProcessSample;
  readonly command: ProcessCommand;
  readonly owner: ResourceOwner;
}

/** The listed repository's folder or worktree that `cwd` is in: the innermost, as worktrees can be in the repository's folder. */
const folderAround = (workspace: WorkspaceState, cwd: string): string | undefined => {
  const repositories = orderedRepositories(workspace);
  const listed = new Set(repositories.map(({ repositoryId }) => repositoryId));
  const worktrees = [...workspace.worktrees.values()].filter((wt) => !wt.removed && listed.has(wt.repositoryId));
  return [...repositories.map((repository) => repository.cwd), ...worktrees.map(({ path }) => path)]
    .filter((folder) => cwd === folder || cwd.startsWith(folder.endsWith("/") ? folder : `${folder}/`))
    .sort((a, b) => b.length - a.length)[0];
};

/**
 * The processes of the app, each with what it works for. They are the app's own, all that these started, and what was
 * left behind when that ended, as a server that an agent runs in the background.
 *
 * A tab's are found by its shell, or by the token that its agent was started with (`CliAccess`). All that they start is
 * the tab's as well, and what they leave behind still has the token. Without either, what counts is the folder.
 */
export const findOwnProcesses = ({
  table,
  samples,
  appPid,
  serverPid,
  shells,
  callerOf,
  workspace,
}: {
  readonly table: ProcessTable;
  readonly samples: ReadonlyArray<ProcessSample>;
  readonly appPid: number;
  readonly serverPid: number;
  readonly shells: ReadonlyMap<number, TerminalShell>;
  readonly callerOf: (token: string) => Caller | undefined;
  readonly workspace: WorkspaceState;
}): ReadonlyArray<OwnedProcess> => {
  const childrenOf = Map.groupBy(samples, ({ parentPid }) => parentPid);
  const found = new Map<number, OwnedProcess>();
  const callerIn = ({ token }: ProcessCommand) => (token === null ? undefined : callerOf(token));

  const ownerOf = ({ pid }: ProcessSample, command: ProcessCommand, parent: ResourceOwner | null): ResourceOwner => {
    if (pid === appPid) return { _tag: "App", part: "window" };
    if (pid === serverPid) return { _tag: "App", part: "server" };
    const shell = shells.get(pid);
    if (shell !== undefined) return { _tag: "Terminal", ...shell };
    const caller = callerIn(command);
    if (caller?._tag === "Thread" && workspace.threads.has(caller.threadId)) return caller;
    if (parent !== null && parent._tag !== "App") return parent;
    // The token of a terminal is its folder's: which one it was can't be told once the shell is gone.
    const cwd = caller?._tag === "Terminal" ? caller.cwd : table.cwdOf(pid);
    const folder = cwd === null ? undefined : folderAround(workspace, cwd);
    return folder === undefined ? { _tag: "App", part: "helper" } : { _tag: "Worktree", path: folder };
  };

  const add = (sample: ProcessSample, command: ProcessCommand, parent: ResourceOwner | null) => {
    if (found.has(sample.pid)) return;
    const owner = ownerOf(sample, command, parent);
    found.set(sample.pid, { sample, command, owner });
    for (const child of childrenOf.get(sample.pid) ?? []) add(child, table.commandOf(child), owner);
  };

  const app = samples.find(({ pid }) => pid === appPid);
  if (app !== undefined) add(app, table.commandOf(app), null);

  // What is left behind becomes a child of launchd, as WebKit's processes are from the start. In development the app
  // itself is run by a terminal, which is then the one responsible, also for much that is not of the app.
  const responsible = table.responsibleFor(appPid);
  for (const sample of childrenOf.get(1) ?? []) {
    if (found.has(sample.pid)) continue;
    const by = table.responsibleFor(sample.pid);
    if (by !== appPid && by !== responsible) continue;
    const command = table.commandOf(sample);
    if (by === appPid || callerIn(command) !== undefined) add(sample, command, null);
  }
  return [...found.values()];
};
