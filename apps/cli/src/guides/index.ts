import thread from "./thread.md" with { type: "text" };
import usage from "./usage.md" with { type: "text" };
import worktree from "./worktree.md" with { type: "text" };

/** What an agent reads before it does something with `hrmk`. */
export const guides = { worktree, thread, usage } as const;
export const topics = ["worktree", "thread", "usage"] as const satisfies ReadonlyArray<keyof typeof guides>;

export const overview = `# hrmk

The command line tool of hiramake, the app that runs coding agents in git worktrees.

Read the guide before you act:

- \`hrmk instructions worktree\`: create or remove a worktree or a branch
- \`hrmk instructions thread\`: start another agent, hand work to a model, follow it, send it a message, or stop it
- \`hrmk instructions usage\`: have this thread stop before the user's plan is used up

Creating, removing, starting and sending need an explicit request of the user's. To look is always fine:

- \`hrmk status\`: the repository, worktree, branch and thread you are in
- \`hrmk repo list\`, \`hrmk worktree list\`, \`hrmk thread list\`
- \`hrmk project list\`, \`hrmk project show <name>\`: the user's projects, whose lead agents split the work into threads
- \`hrmk thread read <id>\`: what was said in a thread
- \`hrmk usage\`: what is left of the user's plan with the agent

Every command takes \`--json\`, and \`--help\` lists its options.`;
