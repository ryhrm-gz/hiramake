/**
 * What `hrmk` (`apps/cli`) and the server say to each other, under `/cli`.
 *
 * It has a token of its own, which the server gives to each agent session and terminal it starts (`CLI_ENV`). That
 * token opens nothing but these endpoints and the server's MCP server (`McpHttp.ts`), and tells the server who calls, so
 * that it decides what they may do.
 */
import { Context, Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, HttpApiSecurity } from "effect/http-api";
import { EffortLevel, ModelMention, ProviderKind, ProviderUsage, UsageLine, UsageStop, WorktreeSetupStatus } from "./index";

/** The variables `hrmk` finds the server with. */
export const CLI_ENV = { url: "HRMK_URL", token: "HRMK_TOKEN" } as const;

export const CLI_PATH = "/cli";

/** Who runs `hrmk`: the agent of a thread, or the user in a terminal of the app. */
export const Caller = Schema.Union([
  Schema.TaggedStruct("Thread", { threadId: Schema.String }),
  Schema.TaggedStruct("Terminal", { cwd: Schema.String }),
]);
export type Caller = typeof Caller.Type;

export class CurrentCaller extends Context.Service<CurrentCaller, Caller>()("hiramake/protocol/CurrentCaller") {}

/** The token is not one of this server's, as after the app was started again. */
export class CallerUnknown extends Schema.TaggedError<CallerUnknown>()(
  "CallerUnknown",
  { message: Schema.String },
  { httpApiStatus: 401 },
) {}

/** What was asked for was not done. `message` says why, to an agent as well as to the user. */
export class CommandFailed extends Schema.TaggedError<CommandFailed>()(
  "CommandFailed",
  { message: Schema.String },
  { httpApiStatus: 422 },
) {}

export class CallerAuthorization extends HttpApiMiddleware.Service<CallerAuthorization, { provides: CurrentCaller }>()(
  "hiramake/protocol/CallerAuthorization",
  { security: { bearer: HttpApiSecurity.bearer }, error: CallerUnknown },
) {}

export const CliProject = Schema.Struct({
  name: Schema.String,
  path: Schema.String,
  /** Checked out in the project's own folder, and what a new worktree starts from. */
  branch: Schema.NullOr(Schema.String),
});
export type CliProject = typeof CliProject.Type;

export const CliWorktree = Schema.Struct({
  path: Schema.String,
  branch: Schema.NullOr(Schema.String),
  project: Schema.String,
  /** The project's own folder. */
  main: Schema.Boolean,
  setup: Schema.NullOr(WorktreeSetupStatus),
  threads: Schema.Int,
});
export type CliWorktree = typeof CliWorktree.Type;

/** `waiting`: for an answer of the user's, in the middle of a turn. */
export const CliThreadStatus = Schema.Literals(["idle", "running", "waiting"]);

export const CliThread = Schema.Struct({
  id: Schema.String,
  title: Schema.NullOr(Schema.String),
  provider: ProviderKind,
  model: Schema.NullOr(Schema.String),
  status: CliThreadStatus,
  path: Schema.String,
  queuedMessages: Schema.Int,
});
export type CliThread = typeof CliThread.Type;

export const CliStatus = Schema.Struct({
  project: Schema.NullOr(CliProject),
  worktree: Schema.NullOr(CliWorktree),
  /** The branch the worktree was created from. */
  baseBranch: Schema.NullOr(Schema.String),
  /** Null in a terminal. */
  thread: Schema.NullOr(CliThread),
  /** The thread whose agent sent the message that is being worked on; null when the user did. */
  askedBy: Schema.NullOr(Schema.String),
});
export type CliStatus = typeof CliStatus.Type;

export const CliMessage = Schema.Struct({
  from: Schema.Literals(["user", "agent"]),
  /** The thread whose agent sent it in the user's place. */
  fromThread: Schema.NullOr(Schema.String),
  text: Schema.String,
  at: Schema.String,
});
export type CliMessage = typeof CliMessage.Type;

const Text = Schema.String.check(Schema.makeFilter((text) => text.trim() !== "" || "Expected some text"));

/** A thread to start. What is left out is as for a thread the user starts, but the agent is the caller's own. */
const NewThread = {
  text: Text,
  provider: Schema.optional(ProviderKind),
  model: Schema.optional(Schema.NonEmptyString),
  effort: Schema.optional(EffortLevel),
};

/** A project's folder or name; the caller's own if it is left out. */
const Project = Schema.optional(Schema.NonEmptyString);

export const CreatedWorktree = Schema.Struct({
  path: Schema.String,
  /** One that was not asked for by name gets a better one once the first message in it is read. */
  branch: Schema.String,
  baseBranch: Schema.NullOr(Schema.String),
  threadId: Schema.NullOr(Schema.String),
});
export type CreatedWorktree = typeof CreatedWorktree.Type;

export const Delegated = Schema.Struct({
  threadId: Schema.String,
  /** The worktree it works in; null if that is the caller's folder. */
  worktree: Schema.NullOr(Schema.Struct({ path: Schema.String, branch: Schema.String })),
});
export type Delegated = typeof Delegated.Type;

export const CliUsage = Schema.Struct({
  /** What is used of the user's plan with each agent that was asked about. */
  agents: Schema.Array(Schema.Struct({ provider: ProviderKind, ...ProviderUsage.fields })),
  /** Where the caller's thread is to stop; null in a terminal. */
  stop: Schema.NullOr(UsageStop),
});
export type CliUsage = typeof CliUsage.Type;

class CliCommands extends HttpApiGroup.make("cli", { topLevel: true }).add(
  HttpApiEndpoint.get("status", "/status", { success: CliStatus, error: CommandFailed }),
  HttpApiEndpoint.get("listProjects", "/projects", {
    success: Schema.Struct({ projects: Schema.Array(CliProject) }),
  }),
  HttpApiEndpoint.get("listWorktrees", "/worktrees", {
    query: { project: Project },
    success: Schema.Struct({ worktrees: Schema.Array(CliWorktree) }),
    error: CommandFailed,
  }),
  HttpApiEndpoint.post("createWorktree", "/worktrees", {
    payload: Schema.Struct({
      project: Project,
      branch: Schema.optional(Schema.NonEmptyString),
      /** What it is for, in a few words. An agent has to give one, unless a thread is started, whose title it gets. */
      title: Schema.optional(Text),
      /** Also starts a thread in it. */
      thread: Schema.optional(Schema.Struct(NewThread)),
    }),
    success: CreatedWorktree,
    error: CommandFailed,
  }),
  /** Removes a worktree nothing was done in, and refuses any other. */
  HttpApiEndpoint.post("discardWorktree", "/worktrees/discard", {
    payload: Schema.Struct({ path: Schema.NonEmptyString }),
    success: Schema.Struct({ path: Schema.String }),
    error: CommandFailed,
  }),
  HttpApiEndpoint.get("listThreads", "/threads", {
    query: { project: Project },
    success: Schema.Struct({ threads: Schema.Array(CliThread) }),
    error: CommandFailed,
  }),
  HttpApiEndpoint.post("startThread", "/threads", {
    payload: Schema.Struct({
      /** A project's folder or a worktree; the caller's own if it is left out. */
      path: Schema.optional(Schema.NonEmptyString),
      ...NewThread,
    }),
    success: Schema.Struct({ threadId: Schema.String, path: Schema.String }),
    error: CommandFailed,
  }),
  /** Has another model do a part of the work, in a thread of its own, whose last message comes back to the caller. */
  HttpApiEndpoint.post("delegate", "/delegates", {
    payload: Schema.Struct({
      to: ModelMention,
      /** What it is to do, in a few words. */
      title: Text,
      text: Text,
      effort: Schema.optional(EffortLevel),
      /** In a new worktree, which starts from the commit that is checked out in the caller's folder. */
      worktree: Schema.optional(Schema.Boolean),
    }),
    success: Delegated,
    error: CommandFailed,
  }),
  /** Ends the turn that runs in a thread. An agent may only stop what works for it. */
  HttpApiEndpoint.post("stopThread", "/threads/:threadId/stop", {
    params: { threadId: Schema.String },
    success: Schema.Struct({
      /** False if no turn ran in it. */
      stopped: Schema.Boolean,
    }),
    error: CommandFailed,
  }),
  /** Starts a turn with the message, once the running one is over if there is one. */
  HttpApiEndpoint.post("sendMessage", "/threads/:threadId/messages", {
    params: { threadId: Schema.String },
    payload: Schema.Struct({ text: Text }),
    success: Schema.Struct({ thread: CliThread }),
    error: CommandFailed,
  }),
  /** What is used of the user's plan with `provider`, or with the caller's agent; in a terminal, with every agent. */
  HttpApiEndpoint.get("usage", "/usage", {
    query: { provider: Schema.optional(ProviderKind) },
    success: CliUsage,
    error: CommandFailed,
  }),
  /** Has the caller's own thread stop at these lines, in place of any it had. */
  HttpApiEndpoint.put("setUsageStop", "/usage/stop", {
    payload: Schema.Struct({ lines: Schema.NonEmptyArray(UsageLine), resume: Schema.Boolean }),
    success: CliUsage,
    error: CommandFailed,
  }),
  HttpApiEndpoint.delete("clearUsageStop", "/usage/stop", { success: CliUsage, error: CommandFailed }),
  /** The last messages of the thread, oldest first, without what its tools and subagents did. */
  HttpApiEndpoint.get("readThread", "/threads/:threadId/messages", {
    params: { threadId: Schema.String },
    query: { last: Schema.NumberFromString },
    success: Schema.Struct({ thread: CliThread, messages: Schema.Array(CliMessage) }),
    error: CommandFailed,
  }),
) {}

export class CliApi extends HttpApi.make("hrmk").add(CliCommands).prefix(CLI_PATH).middleware(CallerAuthorization) {}
