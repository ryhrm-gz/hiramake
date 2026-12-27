import type {
  CliMessage,
  CliProject,
  CliStatus,
  CliThread,
  CliWorktree,
  CreatedWorktree,
} from "@hiramake/protocol/cli";

/** `name: value` lines, without those that have no value. */
const fields = (entries: Readonly<Record<string, string | number | null>>): string =>
  Object.entries(entries)
    .filter(([, value]) => value !== null)
    .map(([name, value]) => `${name}: ${value}`)
    .join("\n");

const list = (items: ReadonlyArray<string>, empty: string): string => (items.length === 0 ? empty : items.join("\n\n"));

const DETACHED = "(detached HEAD)";

export const showStatus = ({ project, worktree, baseBranch, thread, askedBy }: CliStatus): string =>
  fields({
    project: project === null ? "(none)" : `${project.name} (${project.path})`,
    worktree: worktree === null ? null : `${worktree.path}${worktree.main ? " (main worktree)" : ""}`,
    branch: worktree === null ? null : (worktree.branch ?? DETACHED),
    base: baseBranch,
    setup: worktree?.setup ?? null,
    thread: thread?.id ?? null,
    agent: thread === null ? null : [thread.provider, thread.model].filter((part) => part !== null).join(" "),
    "asked by": askedBy === null ? null : `the agent of thread ${askedBy}`,
  });

export const showProjects = (projects: ReadonlyArray<CliProject>): string =>
  list(
    projects.map(({ name, path, branch }) => fields({ project: name, path, branch: branch ?? DETACHED })),
    "プロジェクトはありません",
  );

export const showWorktrees = (worktrees: ReadonlyArray<CliWorktree>): string =>
  list(
    worktrees.map(({ path, branch, main, setup, threads }) =>
      fields({ worktree: `${path}${main ? " (main worktree)" : ""}`, branch: branch ?? DETACHED, setup, threads }),
    ),
    "Worktree はありません",
  );

export const showCreated = ({ path, branch, baseBranch, threadId }: CreatedWorktree): string =>
  fields({ worktree: path, branch, base: baseBranch, thread: threadId });

const threadFields = ({ id, title, provider, model, status, path, queuedMessages }: CliThread) => ({
  thread: id,
  title,
  status,
  agent: model === null ? provider : `${provider} ${model}`,
  path,
  queued: queuedMessages === 0 ? null : queuedMessages,
});

export const showThreads = (threads: ReadonlyArray<CliThread>): string =>
  list(
    threads.map((thread) => fields(threadFields(thread))),
    "スレッドはありません",
  );

export const showConversation = (thread: CliThread, messages: ReadonlyArray<CliMessage>): string =>
  [
    fields(threadFields(thread)),
    ...messages.map(({ from, fromThread, text, at }) => {
      const sender = fromThread === null ? from : `agent of thread ${fromThread}`;
      return `--- ${sender} (${at})\n${text}`;
    }),
  ].join("\n\n");
