import { parseThreadMentions, type WorkspaceState } from "@hiramake/protocol";
import type { ThreadName } from "@hiramake/protocol/window";
import { orderedVisibleThreads, threadTitle } from "../../../state/WorkspaceState";

/** Every thread by its title, for the messages that name some. */
export const threadNames = (workspace: WorkspaceState): ReadonlyArray<ThreadName> =>
  orderedVisibleThreads(workspace).map((thread) => ({
    threadId: thread.threadId,
    title: threadTitle(thread),
    provider: thread.provider,
  }));

/** Those that the text names. */
export const threadsNamedIn = (text: string, threads: ReadonlyArray<ThreadName>): ReadonlyArray<ThreadName> => {
  const ids = parseThreadMentions(text);
  return ids.length === 0 ? [] : threads.filter(({ threadId }) => ids.includes(threadId));
};
