import thread from "./thread.md" with { type: "text" };
import worktree from "./worktree.md" with { type: "text" };

/** What an agent reads before it does something with `hrmk`. They are in English, as all that only agents read. */
export const guides = { worktree, thread } as const;
export const topics = ["worktree", "thread"] as const satisfies ReadonlyArray<keyof typeof guides>;

export const overview = `# hrmk

The command line tool of hiramake, the app that runs coding agents in git worktrees.

Read the guide before you act:

- \`hrmk instructions worktree\`: create or remove a worktree or a branch
- \`hrmk instructions thread\`: start another agent, follow it, or send it a message

Creating, starting and sending need an explicit request of the user's. To look is always fine:

- \`hrmk status\`: the project, worktree, branch and thread you are in
- \`hrmk project list\`, \`hrmk worktree list\`, \`hrmk thread list\`
- \`hrmk thread read <id>\`: what was said in a thread

Every command takes \`--json\`, and \`--help\` lists its options.`;
