/**
 * What `hrmk` (`apps/cli`) and the server say to each other, under `/cli`.
 *
 * It has a token of its own, which the server gives to each agent session and terminal it starts (`CLI_ENV`). That
 * token opens nothing but these endpoints and the server's MCP server (`McpHttp.ts`), and tells the server who calls, so
 * that it decides what they may do.
 *
 * `hrmk mcp`, which other apps run, gets its token from a file instead (`McpAccessFile`), and says which app it is for.
 */
import { Context, Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSchema,
  HttpApiSecurity,
} from "effect/http-api";
import {
  Decision,
  EffortLevel,
  GitAction,
  ModelMention,
  ProjectThreadStatus,
  ProviderKind,
  ProviderUsage,
  TerminalStatus,
  UsageLine,
  UsageStop,
  WorktreeSetupStatus,
} from "./index";

/** The variables `hrmk` finds the server with. */
export const CLI_ENV = { url: "HRMK_URL", token: "HRMK_TOKEN" } as const;

export const CLI_PATH = "/cli";

/** The file in the server's folder with what `hrmk mcp` needs. It is there while the server runs, for the user only. */
export const MCP_ACCESS_FILE = "mcp-access.json";
export const McpAccessFile = Schema.Struct({
  url: Schema.String,
  token: Schema.String,
  /** The scheme of the links that open the app. */
  scheme: Schema.String,
});

/** The header in which `hrmk mcp` names the app it runs for, as `encodeURIComponent` writes it. */
export const APP_HEADER = "hrmk-app";

/**
 * Who runs `hrmk`: the agent of a thread, the user in a terminal of the app, or another app whose agent the user asked
 * (`hrmk mcp`).
 */
export const Caller = Schema.Union([
  Schema.TaggedStruct("Thread", { threadId: Schema.String }),
  Schema.TaggedStruct("Terminal", { cwd: Schema.String }),
  Schema.TaggedStruct("App", { name: Schema.String }),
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

export const CliRepository = Schema.Struct({
  name: Schema.String,
  path: Schema.String,
  /** Checked out in the repository's own folder, and what a new worktree starts from. */
  branch: Schema.NullOr(Schema.String),
});
export type CliRepository = typeof CliRepository.Type;

export const CliWorktree = Schema.Struct({
  path: Schema.String,
  branch: Schema.NullOr(Schema.String),
  repository: Schema.String,
  /** The repository's own folder. */
  main: Schema.Boolean,
  setup: Schema.NullOr(WorktreeSetupStatus),
  threads: Schema.Int,
});
export type CliWorktree = typeof CliWorktree.Type;

export const CliListedWorktree = Schema.Struct({
  ...CliWorktree.fields,
  /**
   * Something was committed in it, all of that is merged, and nothing is uncommitted. A pull request that was merged on
   * GitHub a moment ago may not be known yet.
   */
  merged: Schema.Boolean,
});
export type CliListedWorktree = typeof CliListedWorktree.Type;

/** `waiting`: for an answer of the user's, in the middle of a turn. */
export const CliThreadStatus = Schema.Literals(["idle", "running", "waiting"]);

export const CliThread = Schema.Struct({
  id: Schema.String,
  title: Schema.NullOr(Schema.String),
  /** The name of its repository; null for the lead of a project. */
  repository: Schema.NullOr(Schema.String),
  /** The name of the project it works for. */
  project: Schema.NullOr(Schema.String),
  provider: ProviderKind,
  model: Schema.NullOr(Schema.String),
  status: CliThreadStatus,
  path: Schema.String,
  queuedMessages: Schema.Int,
  /** When it was last written to, or ended a turn. */
  lastActiveAt: Schema.String,
});
export type CliThread = typeof CliThread.Type;

export const CliProject = Schema.Struct({
  name: Schema.String,
  /** Empty if the user has written none. */
  goal: Schema.String,
  paused: Schema.Boolean,
  repositories: Schema.Array(Schema.String),
  /** The thread that leads it. */
  lead: Schema.String,
  /** Those that the lead wants done, the oldest first, without those that the user declined. */
  threads: Schema.Array(
    Schema.Struct({
      /** Null until it is started. */
      id: Schema.NullOr(Schema.String),
      title: Schema.String,
      status: ProjectThreadStatus,
      repository: Schema.NullOr(Schema.String),
    }),
  ),
});
export type CliProject = typeof CliProject.Type;

export const CliStatus = Schema.Struct({
  repository: Schema.NullOr(CliRepository),
  worktree: Schema.NullOr(CliWorktree),
  /** The branch the worktree was created from. */
  baseBranch: Schema.NullOr(Schema.String),
  /** Null unless the agent of one asks. */
  thread: Schema.NullOr(CliThread),
  /** The thread whose agent sent the message that is being worked on; null when the user did. */
  askedBy: Schema.NullOr(Schema.String),
});
export type CliStatus = typeof CliStatus.Type;

export const CliMessage = Schema.Struct({
  from: Schema.Literals(["user", "agent"]),
  /** The thread whose agent sent it in the user's place. */
  fromThread: Schema.NullOr(Schema.String),
  /** The app whose agent sent it for the user. */
  fromApp: Schema.NullOr(Schema.String),
  text: Schema.String,
  at: Schema.String,
});
export type CliMessage = typeof CliMessage.Type;

/** A tool the agent used. */
export const CliStep = Schema.Struct({
  tool: Schema.String,
  /** What it worked on, such as a command or a file, on one line; null if that is not known. */
  target: Schema.NullOr(Schema.String),
  /** `interrupted`: its turn ended before it did. */
  status: Schema.Literals(["running", "completed", "failed", "interrupted"]),
  at: Schema.String,
});
export type CliStep = typeof CliStep.Type;

/** What the agent of a thread did in its last turn, oldest first. */
export const CliActivity = Schema.Struct({
  steps: Schema.Array(CliStep),
  /** How many more there were before them. */
  omitted: Schema.Int,
});
export type CliActivity = typeof CliActivity.Type;

export const CliModels = Schema.Struct({
  provider: ProviderKind,
  /** What a thread gets that names none; null if it is not known. */
  default: Schema.NullOr(Schema.String),
  models: Schema.Array(
    Schema.Struct({ id: Schema.String, name: Schema.String, efforts: Schema.optional(Schema.Array(EffortLevel)) }),
  ),
  /** Why there are none. */
  error: Schema.NullOr(Schema.String),
});
export type CliModels = typeof CliModels.Type;

export const CliQuestion = Schema.Struct({
  question: Schema.String,
  options: Schema.Array(Schema.Struct({ label: Schema.String, description: Schema.optional(Schema.String) })),
  /** More than one of the options may be the answer. */
  multiSelect: Schema.Boolean,
});
export type CliQuestion = typeof CliQuestion.Type;

/** What the agent of a thread waits for, in the middle of a turn. */
export const CliRequest = Schema.Union([
  Schema.TaggedStruct("Question", { id: Schema.String, questions: Schema.Array(CliQuestion) }),
  /** Only the user may answer it. The texts are for them, in the app's language. */
  Schema.TaggedStruct("Approval", {
    id: Schema.String,
    tool: Schema.String,
    prompt: Schema.Struct({
      message: Schema.String,
      field: Schema.String,
      allow: Schema.String,
      deny: Schema.String,
    }),
  }),
  /** An MCP server of the user's wants them to fill in something, or to open a page. They can do so only in hiramake. */
  Schema.TaggedStruct("Form", { id: Schema.String }),
]);
export type CliRequest = typeof CliRequest.Type;

export const CliProgress = Schema.Struct({
  thread: CliThread,
  requests: Schema.Array(CliRequest),
  /** How the last turn ended; null while one runs, and if there was none. */
  ended: Schema.NullOr(
    Schema.Struct({
      status: Schema.Literals(["completed", "interrupted", "error"]),
      error: Schema.NullOr(Schema.String),
      /** What the agent said last in it. */
      reply: Schema.NullOr(Schema.String),
    }),
  ),
  /**
   * Why the next message in its queue could not be sent after that; null if none failed. It stays there with those
   * behind it, until the user sends or removes it or another turn completes.
   */
  unsent: Schema.NullOr(Schema.String),
});
export type CliProgress = typeof CliProgress.Type;

/** The longest that `waitThread` waits. */
export const MAX_WAIT_SECONDS = 45;

const Text = Schema.String.check(Schema.makeFilter((text) => text.trim() !== "" || "Expected some text"));

const Agent = {
  provider: Schema.optional(ProviderKind),
  model: Schema.optional(Schema.NonEmptyString),
  effort: Schema.optional(EffortLevel),
};

/** A thread to start. What is left out is as for a thread the user starts, but the agent is the caller's own. */
const NewThread = { text: Text, ...Agent };

/** Who carries out a git action: the agent of a thread, or that of a new one in a repository's folder or a worktree. */
export const GitActionTarget = Schema.Union([
  Schema.TaggedStruct("Thread", { threadId: Schema.String }),
  Schema.TaggedStruct("NewThread", { path: Schema.NonEmptyString, ...Agent }),
]);
export type GitActionTarget = typeof GitActionTarget.Type;

/**
 * The caller's own name for what it starts, for when it can't tell whether a call came to anything: another one with the
 * same key and input gets what the first one made.
 */
const StartKey = Schema.optional(Schema.NonEmptyString);

/** A repository's folder or name; the caller's own if it is left out. */
const Repository = Schema.optional(Schema.NonEmptyString);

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

/** The end of what a terminal shows. */
export const CliTerminal = Schema.Struct({
  /** What messages call it (`terminalNameOf`). */
  name: Schema.String,
  /** The name of the run command in it, instead of a shell. */
  run: Schema.NullOr(Schema.String),
  status: TerminalStatus,
  /** Null while it runs, and if it was stopped. */
  exitCode: Schema.NullOr(Schema.Int),
  text: Schema.String,
  /** There are more lines above it. */
  hasEarlier: Schema.Boolean,
});
export type CliTerminal = typeof CliTerminal.Type;

class CliCommands extends HttpApiGroup.make("cli", { topLevel: true }).add(
  HttpApiEndpoint.get("status", "/status", { success: CliStatus, error: CommandFailed }),
  HttpApiEndpoint.get("listRepositories", "/repositories", {
    success: Schema.Struct({ repositories: Schema.Array(CliRepository) }),
  }),
  /** Adds a folder with a Git repository. Only for other apps. */
  HttpApiEndpoint.post("addRepository", "/repositories", {
    payload: Schema.Struct({ path: Schema.NonEmptyString }),
    success: CliRepository,
    error: CommandFailed,
  }),
  /** Only to look at. A project goes on by its lead, and what is up to the user is done in the app. */
  HttpApiEndpoint.get("listProjects", "/projects", {
    success: Schema.Struct({ projects: Schema.Array(CliProject) }),
  }),
  HttpApiEndpoint.get("listModels", "/models", {
    success: Schema.Struct({ agents: Schema.Array(CliModels) }),
  }),
  HttpApiEndpoint.get("listWorktrees", "/worktrees", {
    query: { repository: Repository },
    success: Schema.Struct({ worktrees: Schema.Array(CliListedWorktree) }),
    error: CommandFailed,
  }),
  HttpApiEndpoint.post("createWorktree", "/worktrees", {
    payload: Schema.Struct({
      repository: Repository,
      branch: Schema.optional(Schema.NonEmptyString),
      /** What it is for, in a few words. An agent has to give one, unless a thread is started, whose title it gets. */
      title: Schema.optional(Text),
      /** Also starts a thread in it. */
      thread: Schema.optional(Schema.Struct(NewThread)),
      key: StartKey,
    }),
    success: CreatedWorktree,
    error: CommandFailed,
  }),
  /** Removes a worktree nothing was done in, or whose work is all merged and that no thread is at work in. */
  HttpApiEndpoint.post("discardWorktree", "/worktrees/discard", {
    payload: Schema.Struct({ path: Schema.NonEmptyString }),
    success: Schema.Struct({ path: Schema.String }),
    error: CommandFailed,
  }),
  /** For another app, which has no repository of its own, those of all repositories if it names none. */
  HttpApiEndpoint.get("listThreads", "/threads", {
    query: { repository: Repository },
    success: Schema.Struct({ threads: Schema.Array(CliThread) }),
    error: CommandFailed,
  }),
  HttpApiEndpoint.post("startThread", "/threads", {
    payload: Schema.Struct({
      /** A repository's folder or a worktree; the caller's own if it is left out. */
      path: Schema.optional(Schema.NonEmptyString),
      ...NewThread,
      key: StartKey,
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
    payload: Schema.Struct({
      text: Text,
      /** Gives it to the running turn, rather than after that. Not for the agent of a thread. */
      steer: Schema.optional(Schema.Boolean),
    }),
    success: Schema.Struct({ thread: CliThread }),
    error: CommandFailed,
  }),
  /** Has an agent carry out a git action with the prompt that the user's settings have for it. Only for other apps. */
  HttpApiEndpoint.post("runGitAction", "/git-actions", {
    payload: Schema.Struct({ action: GitAction, target: GitActionTarget, key: StartKey }),
    success: Schema.Struct({ threadId: Schema.String, path: Schema.String }),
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
  /** The last messages of the thread, oldest first. What its agent did is only there if it is asked for. */
  HttpApiEndpoint.get("readThread", "/threads/:threadId/messages", {
    params: { threadId: Schema.String },
    query: { last: Schema.NumberFromString, activity: Schema.optional(Schema.Literal("true")) },
    success: Schema.Struct({
      thread: CliThread,
      messages: Schema.Array(CliMessage),
      activity: Schema.NullOr(CliActivity),
    }),
    error: CommandFailed,
  }),
  /** The last lines of a terminal in the thread's folder that the user has named in the thread. Only for its agent. */
  HttpApiEndpoint.get("readTerminal", "/terminals/:name/output", {
    params: { name: Schema.String },
    query: { last: Schema.NumberFromString },
    success: CliTerminal,
    error: CommandFailed,
  }),
  /**
   * Answers once the thread has come to rest or waits for an answer, and after `seconds` in any case. This and the two
   * below are only for other apps.
   */
  HttpApiEndpoint.get("waitThread", "/threads/:threadId/progress", {
    params: { threadId: Schema.String },
    query: { seconds: Schema.NumberFromString },
    success: CliProgress,
    error: CommandFailed,
  }),
  HttpApiEndpoint.post("answerQuestion", "/threads/:threadId/questions/:requestId", {
    params: { threadId: Schema.String, requestId: Schema.String },
    /** By the text of each question. */
    payload: Schema.Struct({ answers: Schema.Record(Schema.String, Text) }),
    success: HttpApiSchema.NoContent,
    error: CommandFailed,
  }),
  /** What the user decided, whom the other app showed the request to. */
  HttpApiEndpoint.post("answerApproval", "/threads/:threadId/approvals/:requestId", {
    params: { threadId: Schema.String, requestId: Schema.String },
    payload: Schema.Struct({ decision: Decision }),
    success: HttpApiSchema.NoContent,
    error: CommandFailed,
  }),
) {}

export class CliApi extends HttpApi.make("hrmk").add(CliCommands).prefix(CLI_PATH).middleware(CallerAuthorization) {}
