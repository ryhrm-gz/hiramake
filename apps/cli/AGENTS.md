# hrmk

The command that agents (in a thread) and the user (in a terminal of the app) steer hiramake with. It only parses, asks the server and prints. What a caller may do is decided in the server (`apps/server/src/cli/CliService.ts`), never here: an agent can call the endpoints without this command.

- `src/hrmk.ts`: the commands. `src/output.ts`: what they print without `--json`.
- `src/guides/`: what `hrmk instructions` prints. The text every session starts with (`apps/server/src/cli/agentInstructions.ts`) only names them, so that it stays short.
- `packages/protocol/src/cli.ts`: the endpoints, under `/cli`.

# How it reaches the server

- The server puts the folder with `hrmk` first in the `PATH` of each agent session and terminal, with `HRMK_URL` and `HRMK_TOKEN` (`CliAccess`). The token is the caller's own: it tells the server which thread or terminal calls, and opens nothing but `/cli` and, for an agent, the tools at `/mcp` (`McpHttp.ts`). Never give an agent the server's own token: it could answer its own requests for approval.
- The app brings the command along as `Contents/Resources/bin/hrmk`, a script that runs it with the server's Bun (`apps/macos/build.ts`). In `bun run dev` the script runs `src/main.ts`, so a change here works at once.
- It runs in the user's projects, so nothing of theirs may get in: the script turns off `.env` files and `bunfig.toml`.

# Rules

- What an agent can do for the user, it can do only in a turn the user asked for. In one that another agent asked for (`fromThread` on the message) the server refuses everything but looking. A new command that changes something calls `askedByUser` too. A delegate's report (`report` on the message) is no such request: the turn is still the user's.
- `thread delegate` is for a model that the user named in a message (`@model:<provider>/<id>`). The server tells the agent so in that message (`textForAgent`), starts the delegate, and gives its last words to the agent when it is done (`endDelegate` in `ProviderService`), so nothing here waits. A delegate can't delegate, and there are at most ten on one message of the user's (`MAX_DELEGATIONS`).
- The delegate is told that its last message is its report and what to put in it (`delegateNote`). The report does not rest on its word alone: the server keeps what the folder was when the work was handed over (`Git.snapshot`) and lists what differs since. With `--worktree` the delegate gets a worktree that starts from the commit of the agent's folder, and the report says where it is.
- `thread stop` is for an agent's own delegates only. Whoever stops a delegate, no report comes, so the agent hears of it with its next message (`stoppedDelegates`).
- An agent never gets around its permission mode through another thread (`permissionModes.ts`).
- Help, errors, guides and output are all in English.
- `usage stop-at` is for the caller's own thread, as is `usage clear`. The agent only sets the lines (`usageStop` of the thread); the server watches for them, tells the agent to finish up and ends its turn if that takes too long (`UsageStops`). Once a line is reached, only the user can have the thread go on.
- With a new command, or another way for one to work, change the guide that tells of it.
