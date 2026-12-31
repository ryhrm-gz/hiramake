# hrmk

The command that agents (in a thread) and the user (in a terminal of the app) steer hiramake with. It only parses, asks the server and prints. What a caller may do is decided in the server (`apps/server/src/cli/CliService.ts`), never here: an agent can call the endpoints without this command.

- `src/hrmk.ts`: the commands. `src/output.ts`: what they print without `--json`.
- `src/mcp.ts`: `hrmk mcp`, the tools for agents in other apps (below). `src/RunningApp.ts` finds the server for it.
- `src/guides/`: what `hrmk instructions` prints. The text every session starts with (`apps/server/src/cli/agentInstructions.ts`) only names them, so that it stays short.
- `packages/protocol/src/cli.ts`: the endpoints, under `/cli`.

# How it reaches the server

- The server puts the folder with `hrmk` first in the `PATH` of each agent session and terminal, with `HRMK_URL` and `HRMK_TOKEN` (`CliAccess`). The token is the caller's own: it tells the server which thread or terminal calls, and opens nothing but `/cli` and, for an agent, the tools at `/mcp` (`McpHttp.ts`). Never give an agent the server's own token: it could answer its own requests for approval.
- The app brings the command along as `Contents/Resources/bin/hrmk`, a script that runs the server's executable with `hrmk` as the first argument: both are compiled into that one (`apps/macos/server.ts`, `build.ts`). In `bun run dev` the script runs `src/main.ts`, so a change here works at once.
- It runs in the user's repositories, so nothing of theirs may get in: what is compiled reads no `.env` files and no `bunfig.toml`, and the script of `bun run dev` turns them off.

# Rules

- What an agent can do for the user, it can do only in a turn the user asked for. In one that another agent asked for (`fromThread` on the message) or that the server started for a project (`project` on the message, other than `Resumed`) the server refuses everything but looking. A new command that changes something calls `askedByUser` too. A delegate's report (`report` on the message) is no such request: the turn is still the user's.
- `thread delegate` is for a model that the user named in a message (`@model:<provider>/<id>`). The server tells the agent so in that message (`textForAgent`), starts the delegate, and gives its last words to the agent when it is done (`endDelegate` in `ProviderService`), so nothing here waits. A delegate can't delegate, and there are at most ten on one message of the user's (`MAX_DELEGATIONS`).
- The delegate is told that its last message is its report and what to put in it (`delegateNote`). The report does not rest on its word alone: the server keeps what the folder was when the work was handed over (`Git.snapshot`) and lists what differs since. With `--worktree` the delegate gets a worktree that starts from the commit of the agent's folder, and the report says where it is.
- `worktree discard` removes only what is no loss (`refuseWanted` in `WorktreeService`): a worktree nothing was done in, or one whose work is all merged and in which no thread is at work. There is no command for an agent that removes any other, and the refusal says why. Whether the work is merged goes by the rule of the app's git button (`mergedByPullRequest`), or by the branch it started from having all its commits. The app's own discard, when the last tab is closed, takes only unused ones.
- `thread stop` is for an agent's own delegates only. Whoever stops a delegate, no report comes, so the agent hears of it with its next message (`stoppedDelegates`).
- An agent never gets around its permission mode through another thread (`permissionModes.ts`).
- `project list` and `project show` only look at the projects, as does the tool `list_projects`. A project's lead does its work with the tools at `/mcp` that only its project's agents have (`ProjectTools.ts` in `apps/server/src/http`, `ProjectAgents.ts` in `projects`), and `hrmk` refuses it all that would start or write to a thread (or change its usage stop), or it would get around what the user starts; `worktree discard` is allowed in a turn the user asked for. A project is made, paused and deleted only in the app.
- `terminal read` shows the latest output of a terminal only to the thread in which the user named it (`@terminal:<name>`, `pointsAtTerminal`): in their own words, not in a quote, nor in a message of another agent or app. A terminal may show secrets, so never widen this to all of the folder's, nor list them for an agent. A quote of what was selected in one opens nothing but itself.
- Help, errors, guides and output are all in English.
- `usage stop-at` is for the caller's own thread, as is `usage clear`. The agent only sets the lines (`usageStop` of the thread); the server watches for them, tells the agent to finish up and ends its turn if that takes too long (`UsageStops`). Once a line is reached, only the user can have the thread go on.
- With a new command, or another way for one to work, change the guide that tells of it.

# For other apps

An agent in another app on this Mac (Claude Code, Codex, Cursor, Claude Desktop) uses hiramake through `hrmk mcp`, an MCP server on stdin and stdout. It is meant to work without the user opening hiramake. Nothing is reachable from another machine.

- The server writes its address and a token of its own for this to `mcp-access.json` in its folder (`McpAccessFile`), readable only by the user and gone when it stops. When it is not there, `RunningApp` opens the app without a window (`--background`) and waits for it. In `bun run dev` it only says that hiramake is not running.
- The caller is an `App`, by the name in the header `hrmk-app`. It acts for the user, who asked for it there, so `askedByUser` lets it through. Its messages carry `fromApp`, and the agent is told so (`appNote`).
- It gives each `start_thread` and `run_git_action` a `key`, as it can't tell whether a call that it gave up on came to anything. The same key gives the same thread and does the action once, also while that is still being started (`startOnce.ts`), but only until the server ends.
- Git actions (commit, pull request and so on) go through `run_git_action`, to a thread or a new one (`GitActionService`, as the git button of the app does), so that the agent gets the prompt of the user's settings and not one that the app's agent made up. A push or merge that the server runs itself has no tool: it would get around the permission mode of the threads.
- With `steer` its message goes to the running turn, as one of the user's can. An agent in a thread has no such thing: its messages wait. One that could not be sent once the turn was over stays in the queue, and `wait_thread` says so at once (`unsent`), with the link, as only the user can send it from there. What `read_thread` tells of an agent's work (`threadActivity.ts`) is the tools and what they were used on, never their output.
- Its threads run in the mode of the setting `mcpPermissionMode`, not in the agent's own. It can't write to, or answer for, a thread that runs in a freer one (`checkMode`).
- It can answer an agent's questions, but only the user may approve something. `wait_thread` shows them the request in the app they are in (elicitation). If that app can't, or they dismiss it, the tool gives a link that opens the thread in hiramake. Never add a tool that approves. The same goes for what an MCP server of a thread asks: one to allow or deny is such a request, and one to fill in or to open a page is a `Form`, for which there is only the link. This too rests on the agent using the tools: whatever runs as the user can read `mcp-access.json`, and with that token call the endpoints itself.
- A client may give up on a call after a minute, so a wait is at most `MAX_WAIT_SECONDS` and the agent calls again. While a request is before the user the call takes longer.
- In a thread of hiramake it refuses to work: an agent there has `hrmk`, whose rules it would get around. That goes by the environment only, so it keeps an agent from doing so by mistake, not one that means to.
- `McpConnections.ts` (`apps/server/src/cli`) adds the command to the settings of the other apps: with the app's own command for Claude Code and Codex, and in the file for Cursor and Claude Desktop. A file it can't read stays as it is. Tests give it a home of their own: never run them on the user's.
- The texts of the tools are in English, those that the user reads (the request for approval) in the app's language (`mcp.*` in `server.json`).
