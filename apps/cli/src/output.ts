import type { UsageStop, UsageWindow, UsageWindowKind } from "@hiramake/protocol";
import type {
  CliListedWorktree,
  CliMessage,
  CliProject,
  CliRepository,
  CliStatus,
  CliTerminal,
  CliThread,
  CliUsage,
  CreatedWorktree,
  Delegated,
} from "@hiramake/protocol/cli";

/** `name: value` lines, without those that have no value. */
const fields = (entries: Readonly<Record<string, string | number | null>>): string =>
  Object.entries(entries)
    .filter(([, value]) => value !== null)
    .map(([name, value]) => `${name}: ${value}`)
    .join("\n");

const list = (items: ReadonlyArray<string>, empty: string): string => (items.length === 0 ? empty : items.join("\n\n"));

const DETACHED = "(detached HEAD)";

export const showStatus = ({ repository, worktree, baseBranch, thread, askedBy }: CliStatus): string =>
  fields({
    repository: repository === null ? "(none)" : `${repository.name} (${repository.path})`,
    worktree: worktree === null ? null : `${worktree.path}${worktree.main ? " (main worktree)" : ""}`,
    branch: worktree === null ? null : (worktree.branch ?? DETACHED),
    base: baseBranch,
    setup: worktree?.setup ?? null,
    thread: thread?.id ?? null,
    agent: thread === null ? null : [thread.provider, thread.model].filter((part) => part !== null).join(" "),
    "asked by": askedBy === null ? null : `the agent of thread ${askedBy}`,
  });

export const showRepositories = (repositories: ReadonlyArray<CliRepository>): string =>
  list(
    repositories.map(({ name, path, branch }) => fields({ repository: name, path, branch: branch ?? DETACHED })),
    "No repositories",
  );

export const showWorktrees = (worktrees: ReadonlyArray<CliListedWorktree>): string =>
  list(
    worktrees.map(({ path, branch, main, setup, threads, merged }) =>
      fields({
        worktree: `${path}${main ? " (main worktree)" : ""}`,
        branch: branch ?? DETACHED,
        setup,
        threads,
        merged: merged ? "yes" : null,
      }),
    ),
    "No worktrees",
  );

export const showCreated = ({ path, branch, baseBranch, threadId }: CreatedWorktree): string =>
  fields({ worktree: path, branch, base: baseBranch, thread: threadId });

export const showDelegated = ({ threadId, worktree }: Delegated): string =>
  [
    fields({ thread: threadId, worktree: worktree?.path ?? null, branch: worktree?.branch ?? null }),
    "Its report comes to you as a message. Once you have nothing else to do, end your turn: don't wait for it.",
  ].join("\n");

export const showStopped = ({ stopped }: { readonly stopped: boolean }): string =>
  stopped
    ? "stopped\nNo report comes from it. What it did until now is in its folder."
    : "It was not at work, so there was nothing to stop.";

const projectFields = ({ name, goal, paused, repositories, lead }: CliProject) => ({
  project: name,
  goal: goal === "" ? null : goal,
  status: paused ? "paused" : null,
  repositories: repositories.join(", "),
  lead: `thread ${lead}`,
});

export const showProjects = (projects: ReadonlyArray<CliProject>): string =>
  list(
    projects.map((project) => fields({ ...projectFields(project), threads: project.threads.length })),
    "No projects",
  );

const projectThreadStatuses: Readonly<Record<CliProject["threads"][number]["status"], string>> = {
  needsYou: "waits for the user",
  review: "ready for review",
  working: "running",
  waiting: "waits for its turn",
  proposed: "proposed",
  completed: "completed",
};

export const showProject = (project: CliProject): string =>
  [
    fields(projectFields(project)),
    ...project.threads.map(({ id, title, status, repository }) =>
      fields({ thread: id, title, status: projectThreadStatuses[status], repository }),
    ),
  ].join("\n\n");

const threadFields = ({ id, title, project, provider, model, status, path, queuedMessages }: CliThread) => ({
  thread: id,
  title,
  project,
  status,
  agent: model === null ? provider : `${provider} ${model}`,
  path,
  queued: queuedMessages === 0 ? null : queuedMessages,
});

export const showThreads = (threads: ReadonlyArray<CliThread>): string =>
  list(
    threads.map((thread) => fields(threadFields(thread))),
    "No threads",
  );

export const showConversation = (thread: CliThread, messages: ReadonlyArray<CliMessage>): string =>
  [
    fields(threadFields(thread)),
    ...messages.map(({ from, fromThread, fromApp, text, at }) => {
      const sender =
        fromThread !== null ? `agent of thread ${fromThread}` : fromApp !== null ? `${from} in ${fromApp}` : from;
      return `--- ${sender} (${at})\n${text}`;
    }),
  ].join("\n\n");

/** How the run command in a terminal is doing. A shell says nothing by still being there. */
const runStatus = ({ run, status, exitCode }: CliTerminal): string | null => {
  if (run === null) return null;
  if (status === "running") return "running";
  return exitCode === null ? "stopped" : `exited with ${exitCode}`;
};

export const showTerminal = (terminal: CliTerminal): string => {
  const { name, run, text, hasEarlier } = terminal;
  return [
    fields({ terminal: name, command: run, status: runStatus(terminal) }),
    ...(hasEarlier ? ["There is more above this. A higher --last shows it."] : []),
    text === "" ? "Nothing is on it yet" : `---\n${text}`,
  ].join("\n\n");
};

const windowNames: Readonly<Record<UsageWindowKind, string>> = { fiveHour: "5-hour", weekly: "weekly" };

const showWindow = ({ kind, models, usedPercent, resetsAt }: UsageWindow): string => {
  const name = models === null ? windowNames[kind] : `${windowNames[kind]} (${models})`;
  return `${name}: ${100 - usedPercent}% left${resetsAt === null ? "" : `, starts over at ${resetsAt}`}`;
};

const showReached = ({ window, remaining, at }: NonNullable<UsageStop["reached"]>): string => {
  const left = remaining === 0 ? "limit" : `${remaining}% left`;
  return `reached: ${window === null ? left : `${left} of ${windowNames[window]}`}, at ${at}`;
};

const showStop = ({ lines, resume, reached }: UsageStop): string =>
  [
    lines.length === 0
      ? "this thread stopped at the usage limit"
      : `this thread stops at: ${lines.map(({ window, remaining }) => `${remaining}% left of ${windowNames[window]}`).join(", or ")}`,
    resume ? "It goes on by itself once that limit starts over." : null,
    reached === null ? null : showReached(reached),
  ]
    .filter((line) => line !== null)
    .join("\n");

export const showUsage = ({ agents, stop }: CliUsage): string =>
  [
    ...agents.map(({ provider, windows, error }) =>
      [
        `agent: ${provider}`,
        ...windows.map(showWindow),
        ...(error !== null
          ? [`could not be read just now: ${error}`]
          : windows.length === 0
            ? ["no limits known"]
            : []),
      ].join("\n"),
    ),
    ...(stop === null ? [] : [showStop(stop)]),
  ].join("\n\n");
