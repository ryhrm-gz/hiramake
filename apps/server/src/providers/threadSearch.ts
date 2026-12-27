import { basename } from "node:path";
import { Effect } from "effect";
import type { FoundThread, ThreadState, WorkspaceState } from "@hiramake/protocol";
import type { EventStore } from "../store/EventStore";

const MAX_FOUND = 20;
/** Enough to tell from a glance what the thread came to. */
const MAX_REPLY_CHARS = 400;

export interface ThreadSearch {
  readonly query: string;
  readonly except?: string | undefined;
  readonly writable?: boolean | undefined;
}

/** Where the thread runs or ran; undefined once its project was removed. */
const placeOf = (workspace: WorkspaceState, { projectId, worktreeId }: ThreadState) => {
  const project = workspace.projects.get(projectId);
  if (project === undefined || project.removed) return undefined;
  const worktree = worktreeId === null ? undefined : workspace.worktrees.get(worktreeId);
  return {
    project: basename(project.cwd),
    branch: worktreeId === null ? project.branch : (worktree?.branch ?? null),
    archived: worktreeId !== null && worktree?.removed !== false,
  };
};

/** The threads that can be named in a message, the one that last got a reply first (`searchThreads` in the protocol). */
export const searchThreads = Effect.fn("searchThreads")(function* (
  store: EventStore["Service"],
  { query, except, writable = false }: ThreadSearch,
) {
  const workspace = yield* store.workspace;
  const wanted = query.toLowerCase();
  const matching = [...workspace.threads.values()].flatMap((thread) => {
    const { threadId, title, delegatedBy } = thread;
    const place = placeOf(workspace, thread);
    if (threadId === except || title === null || delegatedBy !== null || place === undefined) return [];
    if (writable && place.archived) return [];
    const isMatch = [title, place.project, place.branch ?? ""].some((name) => name.toLowerCase().includes(wanted));
    return isMatch ? [{ thread, title, place }] : [];
  });
  const found = yield* Effect.forEach(matching, ({ thread, title, place: { project, branch } }) =>
    Effect.map(store.lastReply(thread.threadId), (reply) => ({
      seq: reply?.seq ?? thread.createdSeq,
      thread: {
        threadId: thread.threadId,
        title,
        provider: thread.provider,
        project,
        branch,
        running: thread.status === "running",
        lastReply: reply === undefined ? null : { text: reply.text.trim().slice(0, MAX_REPLY_CHARS), at: reply.at },
      } satisfies FoundThread,
    })),
  );
  return found
    .sort((a, b) => b.seq - a.seq)
    .slice(0, MAX_FOUND)
    .map(({ thread }) => thread);
});
