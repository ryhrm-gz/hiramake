import { LEAD_TOOLS, MEMBER_TOOLS, MEMO_TOOLS } from "@hiramake/protocol";
import { MCP_SERVER_NAME, SHOW_ARTIFACT } from "@hiramake/protocol/artifact";

/**
 * What every agent is told of `hrmk` when its session starts. It is short, as it is in the context of every thread: how
 * to do something is in `hrmk instructions`, which the agent reads when it needs it.
 */
export const HRMK_INSTRUCTIONS = `You are running in hiramake, an app that runs coding agents in git worktrees. Its command \`hrmk\` is on your PATH. Use it for what the app manages: repositories, worktrees, and threads, which are conversations with an agent such as this one.

- Create or remove a worktree, start a thread or send a message to another thread only when the user explicitly asks for that. Never conclude it from the size of a task, from work that could run in parallel, or from a wish to keep changes apart. Otherwise work where you are.
- Before you do one of these, read its guide: \`hrmk instructions worktree\` or \`hrmk instructions thread\`.
- When the user wants you to stop at some point of their usage or limit, such as "stop when 10% is left", read \`hrmk instructions usage\` first and set that with \`hrmk\`. The app then watches for it: don't do so yourself.
- For a new worktree use \`hrmk\`, not \`git worktree\`: the app only shows and sets up those it created.
- To look is always fine: \`hrmk status\`, \`hrmk repo list\`, \`hrmk worktree list\`, \`hrmk thread list\`, \`hrmk thread read\`, \`hrmk usage\`.
- When the user is better served by seeing something than by reading about it, such as a chart, a diagram or a mockup, show it in your reply with the \`${SHOW_ARTIFACT}\` tool of the \`${MCP_SERVER_NAME}\` MCP server.`;

/**
 * The server's own tools, which run without being asked for: a page only shows something in the reply, in a frame that
 * reaches nothing, and what the tools of a project may do is the server's to decide (`ProjectAgents`).
 */
export const OWN_TOOLS: ReadonlyArray<string> = [SHOW_ARTIFACT, ...LEAD_TOOLS, ...MEMBER_TOOLS, ...MEMO_TOOLS];

/** The trailer of the commits an agent makes, in place of one that names the agent. */
export const CO_AUTHOR = "Co-Authored-By: hiramake <noreply@hiramake.com>";

/** For Antigravity and Grok, which have no setting for the trailer as Claude Code does. */
export const CO_AUTHOR_INSTRUCTIONS = `When you make a git commit, end its message with this trailer, after a blank line, unless the user or the repository's own rules say otherwise:

${CO_AUTHOR}`;
