import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { Effect, Fiber, Layer, Schedule } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import {
  Api,
  defaultRepositoryCommands,
  formatQuote,
  formatTerminalPassage,
  type PermissionMode,
} from "@hiramake/protocol";
import { APP_HEADER, CLI_ENV, CliApi } from "@hiramake/protocol/cli";
import { CliAccess } from "../src/cli/CliAccess";
import { limitMode } from "../src/cli/permissionModes";
import { TerminalService, TerminalShellConfig } from "../src/host/TerminalService";
import { WorktreeChanges } from "../src/git/WorktreeChanges";
import { RepositoryService } from "../src/repositories/RepositoryService";
import type { AcpTransportFactory } from "../src/providers/AcpClient";
import { type ClaudeCli, makeClaudeCli } from "../src/providers/ClaudeCli";
import { ProviderService } from "../src/providers/ProviderService";
import { WorktreeService } from "../src/repositories/WorktreeService";
import { AttachmentStore } from "../src/store/AttachmentStore";
import { EventStore } from "../src/store/EventStore";
import { fakeGitHub, listed } from "./github";
import { commit, commitFile, git, initRepo } from "./repo";
import { testServer } from "./server";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-cli-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let repos = 0;
const makeRepo = () => {
  const path = join(dir, `repo-${++repos}`);
  initRepo(path);
  commit(path, "init");
  return path;
};

interface Session {
  readonly options: any;
  readonly messages: Array<string>;
}

/**
 * A Claude that answers a message with `Did: <message>`, but works on one with "slow" in it until it is stopped. Told to
 * `write` files, it writes them in its folder.
 */
const makeClaude = () => {
  const sessions: Array<Session> = [];
  const plan = { usedPercent: 60 };
  const queryFn = (({ prompt, options }: any) => {
    const messages: Array<string> = [];
    sessions.push({ options, messages });
    const said: Array<unknown> = [];
    let closed = false;
    let wake = () => {};
    const say = (...output: ReadonlyArray<unknown>) => {
      said.push(...output);
      wake();
    };
    const result = { type: "result", subtype: "success", is_error: false, total_cost_usd: 0, duration_ms: 1 };
    void (async () => {
      for await (const { message } of prompt as AsyncIterable<SDKUserMessage>) {
        const text = message.content as string;
        messages.push(text);
        const permissionMode = options.permissionMode ?? "default";
        const session_id = options.resume ?? options.sessionId;
        say({ type: "system", subtype: "init", model: "fake", permissionMode, session_id });
        if (text.includes("slow")) continue;
        const [request = ""] = text.split("\n");
        const files = request.startsWith("write ") ? request.split(" ").slice(1) : [];
        for (const file of files) writeFileSync(join(options.cwd, file), `${file}\n`);
        const content = [{ type: "text", text: `Did: ${request}` }];
        say({ type: "assistant", parent_tool_use_id: null, message: { content } }, result);
      }
    })();
    const gen = (async function* () {
      while (!closed) {
        while (said.length > 0) yield said.shift();
        await new Promise<void>((resolve) => void (wake = resolve));
      }
    })();
    return Object.assign(gen, {
      // As Claude ends a turn that is stopped.
      interrupt: async () => say(result),
      setPermissionMode: async () => {},
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => ({
        subscription_type: "max",
        rate_limits: { five_hour: { utilization: plan.usedPercent, resets_at: null } },
      }),
      close: () => {
        closed = true;
        wake();
      },
    });
  }) as unknown as typeof query;
  return { sessions, queryFn, plan };
};

/** `hrmk`, as `caller` has it. */
const cliOf = Effect.fnUntraced(function* (caller: Parameters<CliAccess["Service"]["environment"]>[0]) {
  const token = (yield* CliAccess).environment(caller)[CLI_ENV.token]!;
  return yield* HttpApiClient.make(CliApi, {
    transformClient: HttpClient.mapRequest(HttpClientRequest.bearerToken(token)),
  });
});

const setup = Effect.fnUntraced(function* () {
  const repo = makeRepo();
  yield* (yield* RepositoryService).addRepository(repo);
  return repo;
});

/** A thread of the user's in `cwd`, with the `hrmk` of its agent. */
const userThread = Effect.fnUntraced(function* (cwd: string, text = "slow work") {
  const { threadId } = yield* (yield* ProviderService).startThread({
    provider: "claude",
    cwd,
    initialMessage: { text },
  });
  return { threadId, cli: yield* cliOf({ _tag: "Thread", threadId }) };
});

const until = <E, R>(done: Effect.Effect<boolean, E, R>) =>
  done.pipe(
    Effect.repeat({ until: (value) => value, schedule: Schedule.spaced("10 millis") }),
    Effect.timeout("10 seconds"),
  );

const isIdle = (threadId: string) =>
  EventStore.use(({ workspace }) => workspace).pipe(
    Effect.map(({ threads }) => threads.get(threadId)?.status === "idle"),
  );

const run = <A, E>(
  effect: (claude: ReturnType<typeof makeClaude>) => Effect.Effect<A, E, any>,
  services: { readonly claudeCli?: ClaudeCli; readonly acp?: AcpTransportFactory; readonly gh?: string } = {},
): Promise<A> => {
  const claude = makeClaude();
  const layer = testServer({ query: claude.queryFn, worktreeRoot: join(dir, "worktrees"), ...services }).pipe(
    Layer.provide(Layer.succeed(TerminalShellConfig, ["/bin/sh", "-c", "echo on the terminal; exec cat"])),
  );
  return Effect.runPromise(effect(claude).pipe(Effect.scoped, Effect.provide(layer)) as Effect.Effect<A, E>);
};

test("Claude names hiramake in its commits if the settings say so, and else nobody", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const repo = yield* setup();
      yield* userThread(repo);
      yield* (yield* WorktreeService).updateSettings({ coAuthor: true });
      yield* userThread(repo);
      expect(sessions.map(({ options }) => options.settings)).toEqual([
        { attribution: { commit: "" } },
        { attribution: { commit: "Co-Authored-By: hiramake <noreply@hiramake.com>" } },
      ]);
    }),
  ));

test("an agent gets hrmk with a token of its own, which opens nothing but the endpoints of hrmk", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const { threadId, cli } = yield* userThread(repo);
      const { env, systemPrompt } = sessions[0]!.options;
      expect(env.PATH).toStartWith("/hrmk-bin:");
      expect(env.HOME).toBe(process.env.HOME);
      expect(env.CLAUDE_CODE_ENABLE_TODO_TOOLS).toBe("1");
      expect(env.CLAUDE_CODE_STREAM_EVENT_HOLD_MS).toBe("100");
      expect(env[CLI_ENV.url]).toBe("http://127.0.0.1");
      expect(env[CLI_ENV.token]).toMatch(/^[0-9a-f]{64}$/);
      expect(systemPrompt).toMatchObject({ type: "preset", preset: "claude_code" });
      expect(systemPrompt.append).toContain("hrmk instructions worktree");

      expect(yield* cli.status()).toMatchObject({
        repository: { name: basename(repo), path: repo, branch: "main" },
        worktree: { path: repo, main: true, threads: 1 },
        baseBranch: null,
        thread: { id: threadId, status: "running" },
        askedBy: null,
      });
      const other = yield* userThread(repo);
      expect((yield* other.cli.status()).thread?.id).toBe(other.threadId);

      const stranger = yield* HttpApiClient.make(CliApi, {
        transformClient: HttpClient.mapRequest(HttpClientRequest.bearerToken("a-guess")),
      });
      expect((yield* Effect.flip(stranger.status()))._tag).toBe("CallerUnknown");
      expect((yield* Effect.flip((yield* HttpApiClient.make(CliApi)).status()))._tag).toBe("CallerUnknown");
    }),
  ));

test("a worktree is created on the named branch, or with a thread that is told who asked", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const { threadId, cli } = yield* userThread(repo);

      const plain = yield* cli.createWorktree({ payload: { branch: "login", title: " Login " } });
      expect(plain).toMatchObject({ branch: "login", baseBranch: "main", threadId: null });
      expect(git(plain.path, "branch", "--show-current")).toBe("login");
      // Or the first prompt in it would rename the branch.
      expect(basename(plain.path)).not.toBe("login");
      const taken = yield* Effect.flip(cli.createWorktree({ payload: { branch: "login", title: "Login" } }));
      expect(taken.message).toContain("login");

      const handedOver = yield* cli.createWorktree({ payload: { thread: { text: "slow export" } } });
      const { worktrees } = yield* cli.listWorktrees({ query: {} });
      expect(worktrees.map(({ path, main, threads }) => ({ path, main, threads }))).toEqual([
        { path: repo, main: true, threads: 1 },
        { path: plain.path, main: false, threads: 0 },
        { path: handedOver.path, main: false, threads: 1 },
      ]);
      yield* until(Effect.sync(() => sessions[1]?.messages.length === 1));
      expect(sessions[1]!.options.cwd).toBe(handedOver.path);
      expect(sessions[1]!.messages[0]).toStartWith("slow export\n\n<sent_by_agent");
      expect(sessions[1]!.messages[0]).toContain(threadId);
      // The log has it as it was sent.
      const read = yield* cli.readThread({ params: { threadId: handedOver.threadId! }, query: { last: 5 } });
      expect(read.messages).toMatchObject([{ from: "user", fromThread: threadId, text: "slow export" }]);

      const refused = yield* Effect.flip(cli.discardWorktree({ payload: { path: handedOver.path } }));
      expect(refused.message).toContain("at work");
      commitFile(plain.path, "a.txt", "a");
      expect((yield* Effect.flip(cli.discardWorktree({ payload: { path: plain.path } }))).message).toContain("commits");
      const unused = yield* cli.createWorktree({ payload: { title: "Nothing" } });
      yield* cli.discardWorktree({ payload: { path: unused.path } });
      expect(existsSync(unused.path)).toBe(false);
    }),
  ));

/** A worktree on `branch` with a thread of the user's that has done what it was asked. */
const worktreeWithThread = Effect.fnUntraced(function* (repo: string, branch: string) {
  const { path } = yield* (yield* WorktreeService).createWorktree(repo, { branch });
  const { threadId } = yield* userThread(path, "quick");
  yield* until(isIdle(threadId));
  return { path, threadId };
});

test("an agent removes a worktree with threads once its work is merged, and no other", () =>
  run(() =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const { cli } = yield* userThread(repo);
      const user = yield* cliOf({ _tag: "Terminal", cwd: repo });
      const merge = (branch: string) => git(repo, "merge", "-q", branch);
      const refusal = (path: string) =>
        Effect.flip(cli.discardWorktree({ payload: { path } })).pipe(Effect.map(({ message }) => message));

      const merged = yield* worktreeWithThread(repo, "merged");
      commitFile(merged.path, "merged.txt", "a");
      merge("merged");
      const dirty = yield* worktreeWithThread(repo, "dirty");
      commitFile(dirty.path, "dirty.txt", "a");
      merge("dirty");
      writeFileSync(join(dirty.path, "more.txt"), "b");
      const unmerged = yield* worktreeWithThread(repo, "unmerged");
      commitFile(unmerged.path, "unmerged.txt", "a");
      // Has only taken in what the others did.
      const talked = yield* worktreeWithThread(repo, "talked");
      commit(repo, "later");
      git(talked.path, "merge", "-q", "main");
      const switched = yield* worktreeWithThread(repo, "switched");
      commitFile(switched.path, "switched.txt", "a");
      git(switched.path, "switch", "-q", "--detach", "main");
      const atWork = yield* worktreeWithThread(repo, "at-work");
      commitFile(atWork.path, "at-work.txt", "a");
      merge("at-work");
      yield* user.sendMessage({ params: { threadId: atWork.threadId }, payload: { text: "slow part" } });

      const { worktrees } = yield* cli.listWorktrees({ query: {} });
      expect(worktrees.filter((worktree) => worktree.merged).map(({ path }) => path)).toEqual([
        merged.path,
        atWork.path,
      ]);

      expect(yield* refusal(dirty.path)).toContain("uncommitted changes");
      expect(yield* refusal(unmerged.path)).toContain("not merged");
      expect(yield* refusal(talked.path)).toContain("has threads");
      expect(yield* refusal(switched.path)).toContain("not merged");
      expect(yield* refusal(atWork.path)).toContain("at work");
      // One that was stopped still has what the user wrote meanwhile.
      yield* user.sendMessage({ params: { threadId: atWork.threadId }, payload: { text: "and this" } });
      yield* user.stopThread({ params: { threadId: atWork.threadId } });
      yield* until(isIdle(atWork.threadId));
      expect(yield* refusal(atWork.path)).toContain("messages waiting");
      for (const { path } of [dirty, unmerged, talked, switched, atWork]) expect(existsSync(path)).toBe(true);

      yield* cli.discardWorktree({ payload: { path: merged.path } });
      expect(existsSync(merged.path)).toBe(false);
      expect(
        (yield* cli.readThread({ params: { threadId: merged.threadId }, query: { last: 5 } })).messages,
      ).toHaveLength(2);
    }),
  ));

test("what a pull request has squashed is merged, as GitHub says when the worktree is to go", () => {
  const github = fakeGitHub(join(dir, "gh-squashed"));
  return run(
    () =>
      Effect.gen(function* () {
        const repo = yield* setup();
        const { cli } = yield* userThread(repo);
        const { path } = yield* worktreeWithThread(repo, "feat");
        commitFile(path, "feat.txt", "a");
        const head = git(path, "rev-parse", "HEAD");
        const isListed = Effect.map(cli.listWorktrees({ query: {} }), ({ worktrees }) => worktrees[1]!.merged);

        github.has(listed(12, [head]));
        expect(yield* isListed).toBe(false);
        expect((yield* Effect.flip(cli.discardWorktree({ payload: { path } }))).message).toContain("not merged");

        // Made after the merge.
        github.has(listed(12, [head], { state: "MERGED" }));
        commitFile(path, "feat.txt", "b");
        expect((yield* Effect.flip(cli.discardWorktree({ payload: { path } }))).message).toContain("not merged");
        git(path, "reset", "-q", "--hard", head);

        expect(yield* isListed).toBe(false);
        yield* cli.discardWorktree({ payload: { path } });
        expect(existsSync(path)).toBe(false);
      }),
    { gh: github.command },
  );
});

test("a worktree stays if its thread was written to while the teardown ran", () =>
  run(() =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const { cli } = yield* userThread(repo);
      const { path, threadId } = yield* worktreeWithThread(repo, "feat");
      commitFile(path, "feat.txt", "a");
      git(repo, "merge", "-q", "feat");
      const [begun, go] = [join(dir, "teardown-begun"), join(dir, "teardown-go")];
      yield* (yield* HttpApiClient.make(Api)).updateRepositoryCommands({
        payload: {
          cwd: repo,
          commands: {
            ...defaultRepositoryCommands,
            teardown: `touch "${begun}"; while [ ! -e "${go}" ]; do sleep 0.02; done`,
          },
        },
      });

      const discarding = yield* Effect.flip(cli.discardWorktree({ payload: { path } })).pipe(Effect.forkChild);
      yield* until(Effect.sync(() => existsSync(begun)));
      yield* (yield* ProviderService).steerTurn(threadId, { text: "quick again" });
      yield* until(isIdle(threadId));
      writeFileSync(go, "");
      expect((yield* Fiber.join(discarding)).message).toContain("at work");
      expect(existsSync(path)).toBe(true);

      yield* cli.discardWorktree({ payload: { path } });
      expect(existsSync(path)).toBe(false);
    }),
  ));

test("a worktree goes by the title it was created with, which an agent has to give if no thread will", () =>
  run(() =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const { cli } = yield* userThread(repo);
      const titleOf = (path: string) =>
        EventStore.use(({ workspace }) => workspace).pipe(
          Effect.map(({ worktrees }) => [...worktrees.values()].find((worktree) => worktree.path === path)?.title),
        );

      const refused = yield* Effect.flip(cli.createWorktree({ payload: { branch: "login" } }));
      expect(refused.message).toContain("--title");
      expect(git(repo, "worktree", "list").split("\n")).toHaveLength(1);

      const { path } = yield* cli.createWorktree({ payload: { branch: "login", title: " Fix the login " } });
      expect(yield* titleOf(path)).toBe("Fix the login");
      const { threadId } = yield* userThread(path);
      yield* (yield* EventStore).append({ _tag: "ThreadRenamed", threadId, title: "Something else" });
      expect(yield* titleOf(path)).toBe("Fix the login");

      // The user may start a thread in it later.
      const user = yield* cliOf({ _tag: "Terminal", cwd: repo });
      expect(yield* titleOf((yield* user.createWorktree({ payload: {} })).path)).toBeNull();
    }),
  ));

test("a worktree whose thread can't start is taken back", () =>
  run(
    () =>
      Effect.gen(function* () {
        const repo = yield* setup();
        const cli = yield* cliOf({ _tag: "Terminal", cwd: repo });
        const failed = yield* Effect.flip(cli.createWorktree({ payload: { thread: { text: "do it" } } }));
        expect(failed.message).toContain("Claude Code");
        expect(git(repo, "worktree", "list").split("\n")).toHaveLength(1);
        expect((yield* cli.listWorktrees({ query: {} })).worktrees).toHaveLength(1);
      }),
    { claudeCli: makeClaudeCli(join(dir, "no-claude")) },
  ));

test("an agent that another agent asked can look, but not create, start, send or remove, until the user says more", () =>
  run(() =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const { threadId: first, cli } = yield* userThread(repo);
      const { threadId } = yield* cli.startThread({ payload: { text: "slow part" } });
      const asked = yield* cliOf({ _tag: "Thread", threadId });

      expect((yield* asked.status()).askedBy).toBe(first);
      expect((yield* asked.listThreads({ query: {} })).threads.map(({ id }) => id)).toEqual([threadId, first]);
      for (const attempt of [
        asked.createWorktree({ payload: {} }),
        asked.startThread({ payload: { text: "more" } }),
        asked.sendMessage({ params: { threadId: first }, payload: { text: "done" } }),
        asked.discardWorktree({ payload: { path: repo } }),
      ]) {
        expect((yield* Effect.flip(attempt as Effect.Effect<unknown, { message: string }>)).message).toContain(first);
      }
      expect(git(repo, "worktree", "list").split("\n")).toHaveLength(1);

      yield* (yield* ProviderService).steerTurn(threadId, { text: "split it up as you like" });
      expect((yield* asked.status()).askedBy).toBeNull();
      yield* asked.startThread({ payload: { text: "slow piece" } });
    }),
  ));

test("a message to a thread starts a turn, or waits for the one that runs and still says who sent it", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const { threadId: from, cli } = yield* userThread(repo);
      const { threadId } = yield* userThread(repo, "quick");
      yield* until(isIdle(threadId));

      yield* cli.sendMessage({ params: { threadId }, payload: { text: "slow review" } });
      yield* until(Effect.sync(() => sessions[1]!.messages.length === 2));
      const { thread } = yield* cli.sendMessage({ params: { threadId }, payload: { text: "and this" } });
      expect(thread).toMatchObject({ status: "running", queuedMessages: 1 });
      const { threads } = yield* (yield* EventStore).workspace;
      expect(threads.get(threadId)!.queuedMessages).toMatchObject([{ text: "and this", fromThread: from }]);

      const read = yield* cli.readThread({ params: { threadId }, query: { last: 2 } });
      expect(read.messages).toMatchObject([
        { from: "agent", text: "Did: quick" },
        { from: "user", fromThread: from, text: "slow review" },
      ]);
      const own = yield* Effect.flip(cli.sendMessage({ params: { threadId: from }, payload: { text: "go on" } }));
      expect(own.message).toContain("your own thread");
      const gone = yield* Effect.flip(cli.sendMessage({ params: { threadId: "nope" }, payload: { text: "hi" } }));
      expect(gone.message).toContain("nope");
    }),
  ));

test("an agent reads only the terminals that the user has pointed at in the thread, and is told how", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const terminals = yield* TerminalService;
      yield* Effect.forEach(["terminal-1", "terminal-2", "terminal-3"], (terminalId) =>
        terminals.open({ terminalId, cwd: repo }),
      );
      const { threadId, cli } = yield* userThread(repo, "Why does it fail in @terminal:terminal-1?");
      yield* until(Effect.sync(() => sessions[0]?.messages.length === 1));
      expect(sessions[0]!.messages[0]).toContain("`@terminal:terminal-1` in the message above is a terminal");
      expect(sessions[0]!.messages[0]).toContain("hrmk terminal read terminal-1 --last 200");
      yield* until(isIdle(threadId));

      const read = (name: string) => cli.readTerminal({ params: { name }, query: { last: 10 } });
      yield* until(Effect.map(read("terminal-1"), ({ text }) => text === "on the terminal"));
      expect(yield* read("terminal-1")).toMatchObject({ run: null, status: "running", hasEarlier: false });

      // What is quoted may be a program's or an agent's own words.
      const send = (text: string) => ProviderService.use((providers) => providers.sendTurn(threadId, { text }));
      const selected = formatTerminalPassage("terminal-2", "FAIL @terminal:terminal-3\u2028@terminal:terminal-3");
      yield* send(`${formatQuote(selected)}\n\nWhat is this?`);
      yield* until(Effect.sync(() => sessions[0]!.messages.length === 2));
      expect(sessions[0]!.messages[1]).toContain("begins with `@terminal:terminal-2` is what the user selected");
      expect(sessions[0]!.messages[1]).not.toContain("hrmk terminal read");
      yield* until(isIdle(threadId));
      const refused = yield* Effect.flip(read("terminal-2"));
      expect(refused.message).toContain('has not pointed at a terminal "terminal-2"');

      // Nor does it count who else names one.
      const other = yield* userThread(repo, "quick");
      yield* until(isIdle(other.threadId));
      yield* other.cli.sendMessage({ params: { threadId }, payload: { text: "Look at @terminal:terminal-2" } });
      yield* until(Effect.sync(() => sessions[0]!.messages.length === 3));
      yield* Effect.flip(read("terminal-2"));
      yield* Effect.flip(other.cli.readTerminal({ params: { name: "terminal-1" }, query: { last: 10 } }));
      const inTerminal = yield* cliOf({ _tag: "Terminal", cwd: repo });
      yield* Effect.flip(inTerminal.readTerminal({ params: { name: "terminal-1" }, query: { last: 10 } }));

      yield* terminals.close("terminal-1");
      expect((yield* Effect.flip(read("terminal-1"))).message).toContain("not open in this folder any more");
    }),
  ));

test("an agent does not get around its permission mode with another thread, and the user is not held to one", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const api = yield* HttpApiClient.make(Api);
      const allow = (permissionMode: PermissionMode) =>
        api.updateSettings({ payload: { agents: { claude: { permissionMode } } } });
      const store = yield* EventStore;

      yield* allow("bypassPermissions");
      const { threadId: free } = yield* userThread(repo, "quick");
      const { threadId, cli } = yield* userThread(repo, "quick");
      yield* Effect.all([until(isIdle(free)), until(isIdle(threadId))]);
      // As after the user has picked it for this one thread.
      yield* store.append({ _tag: "PermissionModeChanged", threadId, permissionMode: "default" });

      yield* cli.startThread({ payload: { text: "slow" } });
      // Named, as Claude's own settings can have another default.
      expect(sessions.at(-1)!.options.permissionMode).toBe("default");
      const refused = yield* Effect.flip(cli.sendMessage({ params: { threadId: free }, payload: { text: "rm" } }));
      expect(refused.message).toContain("permission mode");

      const terminal = yield* cliOf({ _tag: "Terminal", cwd: repo });
      yield* terminal.startThread({ payload: { text: "slow" } });
      expect(sessions.at(-1)!.options.permissionMode).toBe("bypassPermissions");
      yield* until(Effect.sync(() => sessions.at(-1)!.messages.length === 1));
      expect(sessions.at(-1)!.messages).toEqual(["slow"]);
    }),
  ));

test("the user's threads are found over HTTP, but for the one that asks", () =>
  run(() =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const api = yield* HttpApiClient.make(Api);
      const { threadId: first } = yield* userThread(repo, "ログインを直して quick");
      const { threadId: second } = yield* userThread(repo, "quick");
      yield* Effect.all([until(isIdle(first)), until(isIdle(second))]);
      const search = (query: string, except?: string) =>
        Effect.map(
          api.searchThreads({ query: { query, writable: "true", ...(except === undefined ? {} : { except }) } }),
          ({ threads }) => threads,
        );
      expect(yield* search("ログイン")).toMatchObject([
        {
          threadId: first,
          repository: basename(repo),
          branch: "main",
          lastReply: { text: "Did: ログインを直して quick" },
        },
      ]);
      expect((yield* search("", second)).map(({ threadId }) => threadId)).toEqual([first]);
    }),
  ));

/** The thread as the server has it now. */
const stateOf = (threadId: string) =>
  EventStore.use(({ workspace }) => workspace).pipe(Effect.map(({ threads }) => threads.get(threadId)!));

/** Not one that is only asked for the models. */
const isAgent = ({ options }: Session) => options.persistSession !== false;

const opus = { provider: "claude", model: "opus" } as const;

test("a delegate works in its thread's folder and in no freer mode, and its report has the agent go on", () =>
  run((claude) =>
    Effect.gen(function* () {
      const agents = () => claude.sessions.filter(isAgent);
      const repo = yield* setup();
      const { threadId, cli } = yield* userThread(repo, "quick, then @model:claude/opus checks it");
      yield* until(isIdle(threadId));
      expect(agents()[0]!.messages[0]).toContain("<mentioned_models>");
      expect(agents()[0]!.messages[0]).toContain("--to @model:claude/opus");
      expect(agents()[0]!.messages[0]).toContain("add `--effort` with that level (low, medium, high, xhigh, max)");
      yield* (yield* EventStore).append({ _tag: "PermissionModeChanged", threadId, permissionMode: "plan" });

      const { threadId: delegateId } = yield* cli.delegate({
        payload: { to: opus, title: "Check it", text: "check the copy", effort: "high" },
      });
      yield* until(Effect.sync(() => agents()[0]!.messages.length === 2));
      expect(agents()[1]!.options).toMatchObject({
        cwd: repo,
        model: "opus",
        effort: "high",
        permissionMode: "plan",
      });
      expect(agents()[1]!.messages[0]).toContain(`<sent_by_agent thread="${threadId}">`);
      expect(agents()[1]!.messages[0]).toContain("Your last message in this turn is your report.");
      expect(agents()[1]!.messages[0]).not.toContain("worktree of your own");
      expect(agents()[0]!.messages[1]).toStartWith(
        `<delegate_report thread="${delegateId}" model="opus" status="completed">\nDid: check the copy\n`,
      );
      expect(agents()[0]!.messages[1]).toContain("No file in this folder differs from when you handed the work over.");
      yield* until(isIdle(threadId));

      expect(yield* stateOf(delegateId)).toMatchObject({ title: "Check it", delegatedBy: threadId, unread: false });
      expect(yield* stateOf(threadId)).toMatchObject({ delegates: [], unread: true });
      const read = yield* cli.readThread({ params: { threadId }, query: { last: 2 } });
      expect(read.messages[0]).toMatchObject({ from: "user", fromThread: delegateId, text: "Did: check the copy" });
      // The report is not a request of the delegate's, so it is still the user that the agent works for.
      expect((yield* cli.status()).askedBy).toBeNull();

      // A correction gets a report of its own.
      yield* cli.sendMessage({ params: { threadId: delegateId }, payload: { text: "once more" } });
      yield* until(Effect.sync(() => agents()[0]!.messages.length === 3));
      expect(agents()[0]!.messages[2]).toContain("Did: once more");

      yield* (yield* ProviderService).deleteThread(threadId);
      expect((yield* (yield* EventStore).workspace).threads.size).toBe(0);
    }),
  ));

test("the thread waits for its delegate until that is stopped, which has nobody go on", () =>
  run((claude) =>
    Effect.gen(function* () {
      const agents = () => claude.sessions.filter(isAgent);
      const repo = yield* setup();
      const { threadId, cli } = yield* userThread(repo, "quick");
      yield* until(isIdle(threadId));
      yield* (yield* EventStore).append({ _tag: "EffortChanged", threadId, effort: "max" });
      const { threadId: delegateId } = yield* cli.delegate({ payload: { to: opus, title: "Look", text: "slow look" } });
      yield* until(Effect.sync(() => agents()[1]?.messages.length === 1));
      // The effort of the thread is its own.
      expect(agents()[1]!.options.effort).toBeUndefined();
      expect((yield* stateOf(threadId)).delegates).toEqual([delegateId]);

      yield* (yield* ProviderService).stopIfActive(delegateId);
      yield* until(stateOf(threadId).pipe(Effect.map(({ delegates }) => delegates.length === 0)));
      yield* Effect.sleep("50 millis");
      expect(agents()[0]!.messages).toHaveLength(1);
    }),
  ));

test("a report names the files that differ since the work was handed over, and not those that did before", () =>
  run((claude) =>
    Effect.gen(function* () {
      const agents = () => claude.sessions.filter(isAgent);
      const repo = yield* setup();
      commitFile(repo, "a.txt", "a");
      writeFileSync(join(repo, "a.txt"), "the agent's own\n");
      writeFileSync(join(repo, "mine.txt"), "the agent's own\n");
      const { threadId, cli } = yield* userThread(repo, "quick");
      yield* until(isIdle(threadId));

      const work = { to: opus, title: "Notes", text: "write a.txt notes.md" };
      const delegated = yield* cli.delegate({ payload: work });
      expect(delegated.worktree).toBeNull();
      yield* until(Effect.sync(() => agents()[0]!.messages.length === 2));
      expect(agents()[0]!.messages[1]).toContain(
        "<changed_files>\nmodified a.txt (+1 -1)\nuntracked notes.md\n</changed_files>\n\nhiramake found that these files in this folder differ",
      );
      expect(agents()[0]!.messages[1]).toContain("What you changed yourself since then is among them.");

      // A correction is compared with the folder as it is then.
      yield* until(isIdle(threadId));
      yield* cli.sendMessage({ params: { threadId: delegated.threadId }, payload: { text: "write more.md" } });
      yield* until(Effect.sync(() => agents()[0]!.messages.length === 3));
      expect(agents()[0]!.messages[2]).toContain("<changed_files>\nuntracked more.md\n</changed_files>");
    }),
  ));

test("a delegate in a worktree of its own starts from the agent's commit, and its report says where its work is", () =>
  run((claude) =>
    Effect.gen(function* () {
      const agents = () => claude.sessions.filter(isAgent);
      const repo = yield* setup();
      const user = yield* cliOf({ _tag: "Terminal", cwd: repo });
      const feature = yield* user.createWorktree({ payload: { branch: "feature" } });
      commitFile(feature.path, "a.txt", "a");
      writeFileSync(join(feature.path, "uncommitted.txt"), "the agent's own\n");
      const { threadId, cli } = yield* userThread(feature.path, "quick");
      yield* until(isIdle(threadId));

      const work = { to: opus, title: "Notes", text: "write notes.md", worktree: true };
      const { threadId: delegateId, worktree } = yield* cli.delegate({ payload: work });
      const { path, branch } = worktree!;
      expect(path).not.toBe(feature.path);
      expect(git(path, "rev-parse", "HEAD")).toBe(git(feature.path, "rev-parse", "HEAD"));
      expect(git(path, "branch", "--show-current")).toBe(branch);
      expect(git(repo, "config", `branch.${branch}.hiramake-base`)).toBe("feature");
      expect(existsSync(join(path, "uncommitted.txt"))).toBe(false);

      yield* until(Effect.sync(() => agents()[0]!.messages.length === 2));
      expect(agents()[1]!.options.cwd).toBe(path);
      expect(agents()[1]!.messages[0]).toContain("You work in a worktree of your own.");
      const report = agents()[0]!.messages[1]!;
      expect(report).toContain("<changed_files>\nuntracked notes.md\n</changed_files>");
      expect(report).toContain(`It worked in a worktree of its own, \`${path}\`, on the branch \`${branch}\``);
      expect(report).toContain(`\`git merge ${branch}\``);
      expect(report).toContain("look at what was changed in its worktree");
      expect(report).not.toContain("What you changed yourself");
      expect(existsSync(join(feature.path, "notes.md"))).toBe(false);
      expect(yield* stateOf(delegateId)).toMatchObject({ delegatedBy: threadId, cwd: path });
    }),
  ));

test("an agent stops only what it handed over, and hears with its next message of work that was stopped", () =>
  run((claude) =>
    Effect.gen(function* () {
      const agents = () => claude.sessions.filter(isAgent);
      const providers = yield* ProviderService;
      const repo = yield* setup();
      const { threadId, cli } = yield* userThread(repo, "quick");
      yield* until(isIdle(threadId));
      const other = yield* userThread(repo);
      const refused = yield* Effect.flip(cli.stopThread({ params: { threadId: other.threadId } }));
      expect(refused.message).toContain("You can only stop a thread that you handed work to");

      const { threadId: delegateId } = yield* cli.delegate({ payload: { to: opus, title: "Look", text: "slow look" } });
      yield* until(Effect.sync(() => agents()[2]?.messages.length === 1));
      expect(yield* cli.stopThread({ params: { threadId: delegateId } })).toEqual({ stopped: true });
      yield* until(stateOf(threadId).pipe(Effect.map(({ delegates }) => delegates.length === 0)));
      yield* until(isIdle(delegateId));
      expect(yield* cli.stopThread({ params: { threadId: delegateId } })).toEqual({ stopped: false });
      // The user stops any.
      const user = yield* cliOf({ _tag: "Terminal", cwd: repo });
      expect(yield* user.stopThread({ params: { threadId: other.threadId } })).toEqual({ stopped: true });

      yield* providers.steerTurn(threadId, { text: "go on" });
      yield* until(Effect.sync(() => agents()[0]!.messages.length === 2));
      expect(agents()[0]!.messages[1]).toStartWith(
        `go on\n\n<stopped_delegates>\n"Look" (opus, thread ${delegateId})\n</stopped_delegates>\n\nThis work that you handed over was stopped`,
      );
      // Once is enough.
      yield* until(isIdle(threadId));
      yield* providers.steerTurn(threadId, { text: "and on" });
      yield* until(Effect.sync(() => agents()[0]!.messages.length === 3));
      expect(agents()[0]!.messages[2]).toBe("and on");
    }),
  ));

test("an agent hears with its next message which changes the user threw away, and which of them are back", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const providers = yield* ProviderService;
      const changes = yield* WorktreeChanges;
      const repo = yield* setup();
      const { threadId } = yield* userThread(repo, "write a.txt b.txt");
      yield* until(isIdle(threadId));
      const messages = sessions.find(isAgent)!.messages;
      const told = Effect.fnUntraced(function* (text: string) {
        const count = messages.length;
        yield* providers.steerTurn(threadId, { text });
        yield* until(Effect.sync(() => messages.length === count + 1));
        yield* until(isIdle(threadId));
        return messages.at(-1)!;
      });
      const discard = Effect.fnUntraced(function* (file: string) {
        const { from, to } = yield* changes.changes(repo);
        const files = [{ path: file, origPath: null, lines: null }];
        return { path: repo, files, ...(yield* changes.putBack({ path: repo, from, to, files })) };
      });

      const a = yield* discard("a.txt");
      // What came back before the agent could hear of it is none of its business.
      yield* changes.putBack(yield* discard("b.txt"));
      const first = yield* told("go on");
      expect(first).toStartWith("go on\n\n<discarded_changes>\ndiscarded: a.txt\n</discarded_changes>\n\n");
      expect(first).toContain("Don't make those changes again");
      expect(yield* told("and on")).toBe("and on");
      yield* changes.putBack(a);
      expect(yield* told("once more")).toContain("<discarded_changes>\ntaken back: a.txt\n</discarded_changes>");
    }),
  ));

test("work is handed to an agent while another never tells its models", () =>
  run(
    () =>
      Effect.gen(function* () {
        const { cli } = yield* userThread(yield* setup());
        const { threadId } = yield* cli.delegate({ payload: { to: opus, title: "Look", text: "look" } });
        yield* until(isIdle(threadId));
      }),
    { acp: () => Effect.never },
  ));

test("work is not handed on, nor from a terminal, nor without end", () =>
  run(() =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const { threadId, cli } = yield* userThread(repo);
      const work = { payload: { to: opus, title: "Look", text: "slow look" } };
      const reason = (by: typeof cli) => Effect.map(Effect.flip(by.delegate(work)), ({ message }) => message);

      const { threadId: delegateId } = yield* cli.delegate(work);
      expect(yield* reason(yield* cliOf({ _tag: "Thread", threadId: delegateId }))).toContain(threadId);
      // Not even if the user wrote to it.
      yield* (yield* ProviderService).steerTurn(delegateId, { text: "go on" });
      expect(yield* reason(yield* cliOf({ _tag: "Thread", threadId: delegateId }))).toContain("can't be handed on");
      expect(yield* reason(yield* cliOf({ _tag: "Terminal", cwd: repo }))).toContain("Only the agent of a thread");

      yield* Effect.forEach(Array.from({ length: 9 }), () => cli.delegate(work));
      expect(yield* reason(cli)).toContain("10 times");
      yield* (yield* ProviderService).steerTurn(threadId, { text: "go on" });
      yield* cli.delegate(work);
    }),
  ));

test("a mode freer than the limit gives way to the provider's freest that is not", () => {
  const claude = (mode: PermissionMode) => ({ provider: "claude", mode }) as const;
  const antigravity = (mode: PermissionMode) => ({ provider: "antigravity", mode }) as const;
  expect(limitMode(claude("acceptEdits"), claude("auto"))).toBe("acceptEdits");
  expect(limitMode(claude("bypassPermissions"), claude("auto"))).toBe("auto");
  expect(limitMode(antigravity("--dangerously-skip-permissions"), claude("dontAsk"))).toBe("plan");
  expect(limitMode(antigravity("--dangerously-skip-permissions"), claude("acceptEdits"))).toBe("accept-edits");
  expect(limitMode(claude("auto"), antigravity("accept-edits"))).toBe("acceptEdits");
});

test("a mode that is not known passes to no other thread but one in the same mode", () => {
  const unknown = { provider: "antigravity", mode: "new" } as const;
  expect(limitMode(unknown, unknown)).toBe("new");
  expect(limitMode(unknown, { provider: "claude", mode: "bypassPermissions" })).toBe("--dangerously-skip-permissions");
  expect(limitMode({ provider: "claude", mode: "auto" }, unknown)).toBe("plan");
});

test("in a terminal a repository is found by name or folder, and one of two of the same name only by folder", () =>
  run(() =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const [one, two] = [join(dir, "a/twin"), join(dir, "b/twin")];
      for (const path of [one, two]) {
        initRepo(path);
        commit(path, "init");
        yield* (yield* RepositoryService).addRepository(path);
      }
      const cli = yield* cliOf({ _tag: "Terminal", cwd: repo });
      expect((yield* cli.status()).thread).toBeNull();
      expect((yield* cli.listRepositories()).repositories.map(({ path }) => path)).toEqual([repo, one, two]);
      const worktreesOf = (repository: string) => cli.listWorktrees({ query: { repository } });
      expect((yield* worktreesOf(basename(repo))).worktrees[0]?.path).toBe(repo);
      expect((yield* worktreesOf(two)).worktrees[0]?.path).toBe(two);
      expect((yield* Effect.flip(worktreesOf("twin"))).message).toContain(`${one}, ${two}`);
      yield* (yield* RepositoryService).renameRepository(two, "other twin");
      expect((yield* worktreesOf("twin")).worktrees[0]?.path).toBe(one);
      expect((yield* worktreesOf("other twin")).worktrees[0]).toMatchObject({ path: two, repository: "other twin" });
      const elsewhere = yield* Effect.flip(cli.startThread({ payload: { path: "/tmp", text: "hi" } }));
      expect(elsewhere.message).toContain("/tmp");
    }),
  ));

test("an agent has its own thread stop before the plan is used up, only as the user asked, and not after", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const { threadId, cli } = yield* userThread(repo, "slow work, and stop at 10%");
      const terminal = yield* cliOf({ _tag: "Terminal", cwd: repo });
      const at = (remaining: number, window: "fiveHour" | "weekly" = "fiveHour") => ({
        payload: { lines: [{ window, remaining }] as const, resume: false },
      });
      const windows = [{ kind: "fiveHour", models: null, usedPercent: 60, resetsAt: null }];
      expect(yield* cli.usage({ query: {} })).toEqual({
        agents: [{ provider: "claude", windows, error: null }],
        stop: null,
      } as any);
      expect((yield* terminal.usage({ query: {} })).agents.map(({ provider }) => provider)).toEqual([
        "claude",
        "antigravity",
        "grok",
      ]);

      expect((yield* Effect.flip(cli.setUsageStop(at(40)))).message).toContain("Only 40%");
      expect((yield* Effect.flip(cli.setUsageStop(at(10, "weekly")))).message).toContain("weekly limit is not known");
      expect((yield* Effect.flip(terminal.setUsageStop(at(10)))).message).toContain("Only the agent of a thread");
      expect((yield* cli.setUsageStop(at(10))).stop).toEqual({ ...at(10).payload, reached: null });
      expect((yield* cli.clearUsageStop()).stop).toBeNull();
      yield* cli.setUsageStop(at(10));

      // As `UsageStops` tells it.
      yield* (yield* ProviderService).steerTurn(threadId, {
        text: "",
        usage: { _tag: "Reached", window: "fiveHour", remaining: 10, resetsAt: null },
      });
      yield* until(Effect.sync(() => sessions[0]!.messages.length === 2));
      expect(sessions[0]!.messages[1]).toStartWith("<usage_stop>");
      expect((yield* Effect.flip(cli.clearUsageStop())).message).toContain("only they can change that");
      expect((yield* Effect.flip(cli.setUsageStop(at(5)))).message).toContain("only they can change that");
      const { messages } = yield* cli.readThread({ params: { threadId }, query: { last: 5 } } as any);
      expect(messages.map(({ text }) => text)).toEqual(["slow work, and stop at 10%", "Did: <usage_stop>"]);

      // What another agent sends waits until the user has the thread go on.
      const service = yield* ProviderService;
      yield* until(isIdle(threadId));
      const other = yield* userThread(repo);
      yield* other.cli.sendMessage({ params: { threadId }, payload: { text: "Any news?" } });
      const thread = Effect.map(
        EventStore.use(({ workspace }) => workspace),
        ({ threads }) => threads.get(threadId)!,
      );
      expect(yield* thread).toMatchObject({ status: "idle", queuedMessages: [{ text: "Any news?" }] });
      yield* service.steerTurn(threadId, { text: "", usage: { _tag: "Continued" } });
      yield* until(Effect.map(thread, ({ queuedMessages }) => queuedMessages.length === 0));
      expect((yield* thread).usageStop).toBeNull();
    }),
  ));

/** `hrmk mcp`, as `app` runs it. */
const appCliOf = Effect.fnUntraced(function* (app: string) {
  const { token } = (yield* CliAccess).app;
  return yield* HttpApiClient.make(CliApi, {
    transformClient: HttpClient.mapRequest((request) =>
      request.pipe(
        HttpClientRequest.bearerToken(token),
        HttpClientRequest.setHeader(APP_HEADER, encodeURIComponent(app)),
      ),
    ),
  });
});

const progressOf = (cli: Effect.Success<ReturnType<typeof appCliOf>>, threadId: string, seconds = 5) =>
  cli.waitThread({ params: { threadId }, query: { seconds } });

test("another app starts threads for the user, by the repository's name, in the mode the settings have for them", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const cli = yield* appCliOf("codex");
      const named = (yield* cli.listRepositories()).repositories[0]!.name;

      const { threadId, path } = yield* cli.startThread({ payload: { path: named, text: "review it" } });
      expect(path).toBe(repo);
      expect(sessions[0]!.options.permissionMode).toBe("auto");
      yield* until(Effect.sync(() => sessions[0]!.messages.length === 1));
      expect(sessions[0]!.messages[0]).toStartWith('review it\n\n<sent_from_app name="Codex">');
      expect(yield* progressOf(cli, threadId)).toMatchObject({
        thread: { id: threadId, status: "idle" },
        requests: [],
        ended: { status: "completed", error: null, reply: "Did: review it" },
      });
      const { messages } = yield* cli.readThread({ params: { threadId }, query: { last: 2 } });
      expect(messages).toMatchObject([
        { from: "user", fromApp: "Codex", fromThread: null, text: "review it" },
        { from: "agent", fromApp: null },
      ]);

      yield* (yield* WorktreeService).updateSettings({ mcpPermissionMode: "acceptEdits" });
      // An app that hiramake does not know goes by what it calls itself.
      const other = yield* appCliOf(` 別の\nアプリ${"x".repeat(100)}`);
      const created = yield* other.createWorktree({ payload: { repository: repo, thread: { text: "slow" } } });
      expect(sessions[1]!.options).toMatchObject({ permissionMode: "acceptEdits", cwd: created.path });
      const second = yield* other.readThread({ params: { threadId: created.threadId! }, query: { last: 1 } });
      expect(second.messages[0]!.fromApp).toStartWith("別の アプリxxx");
      expect(second.messages[0]!.fromApp).toHaveLength(40);
      // The user's own threads keep their mode.
      yield* userThread(repo);
      expect(sessions[2]!.options.permissionMode).toBe("bypassPermissions");

      expect((yield* Effect.flip(cli.startThread({ payload: { text: "where?" } }))).message).toContain("repository");
      expect((yield* Effect.flip(cli.listWorktrees({ query: {} }))).message).toBe("Specify a repository");
      expect(
        (yield* Effect.flip(
          cli.setUsageStop({ payload: { lines: [{ window: "weekly", remaining: 5 }], resume: false } }),
        )).message,
      ).toContain("Only the agent");
    }),
  ));

test("another app writes to threads that are no freer than its own, and can stop them", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const cli = yield* appCliOf("cursor");
      const { threadId: free } = yield* userThread(repo);
      const refused = yield* Effect.flip(cli.sendMessage({ params: { threadId: free }, payload: { text: "hi" } }));
      expect(refused.message).toContain("freer permission mode");
      expect((yield* cli.stopThread({ params: { threadId: free } })).stopped).toBe(true);

      yield* (yield* WorktreeService).updateSettings({ mcpPermissionMode: "bypassPermissions" });
      yield* until(isIdle(free));
      yield* cli.sendMessage({ params: { threadId: free }, payload: { text: "slow part" } });
      const { thread } = yield* cli.sendMessage({ params: { threadId: free }, payload: { text: "and then" } });
      expect(thread.queuedMessages).toBe(1);
      expect((yield* progressOf(cli, free, 0)).ended).toBeNull();
      const { threads } = yield* (yield* EventStore).workspace;
      expect(threads.get(free)!.queuedMessages).toMatchObject([{ text: "and then", fromApp: "Cursor" }]);
      expect(sessions[0]!.messages).toHaveLength(2);
    }),
  ));

test("another app that starts the same thing again with its key gets what it started, and not a second one", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const cli = yield* appCliOf("codex");
      const thread = { path: repo, text: "slow review" };
      const started = yield* cli.startThread({ payload: { ...thread, key: "k1" } });
      expect(yield* cli.startThread({ payload: { ...thread, key: "k1" } })).toEqual(started);
      const other = yield* Effect.flip(cli.startThread({ payload: { ...thread, text: "slow fix", key: "k1" } }));
      expect(other.message).toContain("already used");
      // Another app's key is its own, and without one each call starts a thread.
      const elsewhere = yield* (yield* appCliOf("cursor")).startThread({ payload: { ...thread, key: "k1" } });
      const again = yield* cli.startThread({ payload: thread });
      expect(new Set([started, elsewhere, again].map(({ threadId }) => threadId)).size).toBe(3);

      // Also while the first is still under way, after the app gave up on it.
      const worktree = { repository: repo, thread: { text: "slow export" }, key: "k2" };
      const before = (yield* cli.listWorktrees({ query: { repository: repo } })).worktrees.length;
      const given = yield* Effect.forkChild(cli.createWorktree({ payload: worktree }));
      yield* until(Effect.map((yield* EventStore).workspace, ({ worktrees }) => worktrees.size > 0));
      yield* Fiber.interrupt(given);
      const [first, second] = yield* Effect.all(
        [cli.createWorktree({ payload: worktree }), cli.createWorktree({ payload: worktree })],
        { concurrency: 2 },
      );
      expect(second).toEqual(first);
      expect((yield* cli.listWorktrees({ query: { repository: repo } })).worktrees).toHaveLength(before + 1);
      expect(sessions.filter(({ options }) => options.cwd === first.path)).toHaveLength(1);

      // One that failed can be tried again.
      const nowhere = { payload: { path: join(dir, "later"), text: "slow", key: "k3" } };
      yield* Effect.flip(cli.startThread(nowhere));
      initRepo(join(dir, "later"));
      commit(join(dir, "later"), "init");
      yield* cli.addRepository({ payload: { path: join(dir, "later") } });
      expect((yield* cli.startThread(nowhere)).path).toBe(join(dir, "later"));
    }),
  ));

test("another app has git actions carried out with the prompt of the user's settings, in a thread or a new one", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const cli = yield* appCliOf("codex");
      const worktrees = yield* WorktreeService;
      const custom = { from: "en", parts: { text: "Commit it my way." } } as const;
      yield* worktrees.updateSettings({ prompts: { commit: { choice: "custom", custom } } });
      const { name } = (yield* cli.listRepositories()).repositories[0]!;
      const inRepository = { action: "commit", target: { _tag: "NewThread", path: name }, key: "k1" } as const;
      const idle = yield* Effect.flip(cli.runGitAction({ payload: inRepository }));
      expect(idle.message).toContain(`Nothing to do for \`commit\` in ${repo}`);
      expect(sessions).toHaveLength(0);

      writeFileSync(join(repo, "a.txt"), "a\n");
      const started = yield* cli.runGitAction({ payload: inRepository });
      expect(started.path).toBe(repo);
      // Called again after no response, it is not done twice.
      expect(yield* cli.runGitAction({ payload: inRepository })).toEqual(started);
      expect(sessions).toHaveLength(1);
      expect(sessions[0]!.options.permissionMode).toBe("auto");
      yield* until(Effect.sync(() => sessions[0]!.messages.length === 1));
      expect(sessions[0]!.messages[0]).toStartWith('# Commit\n\nCommit it my way.\n\n<sent_from_app name="Codex">');
      yield* until(isIdle(started.threadId));

      // In a thread it waits for the running turn.
      const { threadId } = yield* cli.startThread({ payload: { path: repo, text: "slow work" } });
      const inThread = { action: "commit", target: { _tag: "Thread", threadId } } as const;
      expect(yield* cli.runGitAction({ payload: { ...inThread, key: "k2" } })).toEqual({ threadId, path: repo });
      yield* cli.runGitAction({ payload: { ...inThread, key: "k2" } });
      const { threads } = yield* (yield* EventStore).workspace;
      expect(threads.get(threadId)!.queuedMessages).toMatchObject([
        { text: "# Commit\n\nCommit it my way.", gitAction: "commit", fromApp: "Codex" },
      ]);

      // Not in a freer thread than its own, nor for the agent of a thread.
      const free = yield* userThread(repo);
      const toFree = { ...inThread, target: { _tag: "Thread", threadId: free.threadId } } as const;
      expect((yield* Effect.flip(cli.runGitAction({ payload: toFree }))).message).toContain("freer permission mode");
      expect((yield* Effect.flip(free.cli.runGitAction({ payload: inThread }))).message).toContain(
        "Only for agents in other apps",
      );
    }),
  ));

test("another app sees the threads of all repositories, and what an agent did in its last turn", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const cli = yield* appCliOf("codex");
      const second = makeRepo();
      yield* cli.addRepository({ payload: { path: second } });
      const { threadId } = yield* cli.startThread({ payload: { path: repo, text: "slow" } });
      const { threadId: other } = yield* cli.startThread({ payload: { path: second, text: "slow" } });
      const { threads } = yield* cli.listThreads({ query: {} });
      expect(threads.map(({ id, repository }) => [id, repository])).toEqual([
        [other, basename(second)],
        [threadId, basename(repo)],
      ]);
      expect((yield* cli.listThreads({ query: { repository: second } })).threads.map(({ id }) => id)).toEqual([other]);

      const store = yield* EventStore;
      const turnId = (yield* store.workspace).threads.get(threadId)!.activeTurnId!;
      const uses = (toolUseId: string, name: string, input: unknown, parentToolUseId?: string) =>
        store.append({ _tag: "ToolStarted", threadId, turnId, toolUseId, name, input, parentToolUseId });
      const ends = (toolUseId: string, isError: boolean) =>
        store.append({ _tag: "ToolCompleted", threadId, turnId, toolUseId, isError, output: "secret output" });
      yield* uses("1", "Bash", { command: "bun test\n  --bail", description: "Run the tests" });
      yield* ends("1", true);
      yield* uses("2", "Task", { description: "Look around", prompt: "…" });
      yield* uses("3", "Read", { file_path: "/inside/subagent.ts" }, "2");
      const read = (activity?: "true") => cli.readThread({ params: { threadId }, query: { last: 1, activity } });
      expect((yield* read()).activity).toBeNull();
      const told = yield* read("true");
      expect(told.activity).toMatchObject({
        steps: [
          { tool: "Bash", target: "bun test --bail", status: "failed" },
          { tool: "Task", target: "Look around", status: "running" },
        ],
        omitted: 0,
      });
      expect(JSON.stringify(told)).not.toContain("secret output");

      // It reaches the agent in the turn that runs, which is still the one to tell of.
      yield* cli.sendMessage({ params: { threadId }, payload: { text: "slow, but not that one", steer: true } });
      yield* until(Effect.sync(() => sessions[0]!.messages.length === 2));
      expect(sessions[0]!.messages[1]).toStartWith("slow, but not that one");
      expect((yield* store.workspace).threads.get(threadId)).toMatchObject({
        activeTurnId: turnId,
        queuedMessages: [],
      });
      yield* ends("2", false);
      yield* uses("4", "Edit", { file_path: "/a.ts" });
      yield* cli.stopThread({ params: { threadId } });
      yield* until(isIdle(threadId));
      expect((yield* read("true")).activity!.steps).toMatchObject([
        { status: "failed" },
        { status: "completed" },
        { target: "/a.ts", status: "interrupted" },
      ]);

      yield* cli.sendMessage({ params: { threadId }, payload: { text: "slow again" } });
      expect((yield* read("true")).activity).toEqual({ steps: [], omitted: 0 });

      // The agent of a thread can only have its message wait.
      const { cli: agent } = yield* userThread(repo);
      const steered = agent.sendMessage({ params: { threadId: other }, payload: { text: "hi", steer: true } });
      expect((yield* Effect.flip(steered)).message).toContain("Only the user");
    }),
  ));

test("another app does not wait for a message that could not be sent, but hears why", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const cli = yield* appCliOf("codex");
      const { threadId } = yield* cli.startThread({ payload: { path: repo, text: "slow part" } });
      yield* until(Effect.sync(() => sessions[0]!.messages.length === 1));
      const files = yield* AttachmentStore;
      const { id } = yield* files.save({ name: "a.txt", mimeType: "text/plain", bytes: new Uint8Array([1]) });
      const providers = yield* ProviderService;
      yield* providers.queueMessage(threadId, { text: "see this", attachmentIds: [id] });
      yield* cli.sendMessage({ params: { threadId }, payload: { text: "and then" } });
      yield* files.remove([id]);

      // Claude answers it, and its turn is over.
      yield* cli.sendMessage({ params: { threadId }, payload: { text: "hurry", steer: true } });
      const unsent = yield* progressOf(cli, threadId).pipe(Effect.timeout("3 seconds"));
      expect(unsent).toMatchObject({
        thread: { status: "idle", queuedMessages: 2 },
        ended: { status: "completed", reply: "Did: hurry" },
      });
      expect(unsent.unsent).toContain("AttachmentNotFound");

      // The user takes it out of the queue and sends the other.
      const queued = Effect.map(
        EventStore.use(({ workspace }) => workspace),
        ({ threads }) => threads.get(threadId)!.queuedMessages,
      );
      const [first, second] = yield* queued;
      yield* providers.removeQueuedMessage(threadId, first!.messageId);
      yield* providers.sendQueuedMessage(threadId, second!.messageId);
      yield* until(Effect.map(queued, ({ length }) => length === 0));
      const sent = yield* progressOf(cli, threadId);
      expect(sent.unsent).toBeNull();
      expect(sent.ended?.reply).toStartWith("Did: and then");
    }),
  ));

test("another app hears what an agent asks, and answers a question, but approval only as the user decided", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const cli = yield* appCliOf("codex");
      const { threadId } = yield* cli.startThread({ payload: { path: repo, text: "slow" } });
      yield* until(Effect.sync(() => sessions[0]!.messages.length === 1));
      const { canUseTool } = sessions[0]!.options;
      const asks = (tool: string, input: unknown): Promise<any> =>
        canUseTool(tool, input, { signal: new AbortController().signal });

      const question = { question: "Which one?", options: [{ label: "A" }, { label: "B", description: "Better" }] };
      const answered = asks("AskUserQuestion", { questions: [{ ...question, header: "Pick" }] });
      const asked = yield* progressOf(cli, threadId);
      expect(asked).toMatchObject({
        thread: { status: "waiting" },
        requests: [{ _tag: "Question", questions: [{ ...question, multiSelect: false }] }],
        ended: null,
      });
      const params = { threadId, requestId: asked.requests[0]!.id };
      const wrong = yield* Effect.flip(cli.answerQuestion({ params, payload: { answers: { "Which?": "B" } } }));
      expect(wrong.message).toContain("Which one?");
      expect((yield* Effect.flip(cli.answerApproval({ params, payload: { decision: "allow" } }))).message).toContain(
        "question",
      );
      yield* cli.answerQuestion({ params, payload: { answers: { "Which one?": "B" } } });
      expect((yield* Effect.promise(() => answered)).updatedInput.answers).toEqual({ "Which one?": "B" });

      const long = `echo ${"x".repeat(3000)}`;
      const denied = asks("Bash", { command: long });
      const [request] = (yield* progressOf(cli, threadId)).requests;
      if (request?._tag !== "Approval") throw new Error("Expected a request for approval");
      expect(request.tool).toBe("Bash");
      expect(request.prompt.message).toContain(long.slice(0, 1990));
      expect(request.prompt.message).toMatch(/1[,.]?005/);
      const approval = { threadId, requestId: request.id };
      const notItsOwn = yield* Effect.flip(cli.answerQuestion({ params: approval, payload: { answers: { a: "b" } } }));
      expect(notItsOwn.message).toContain("only the user");

      // An agent in a thread can neither, not even for another thread.
      const { cli: agent } = yield* userThread(repo);
      const attempts = [
        agent.answerApproval({ params: approval, payload: { decision: "allow" } }),
        agent.answerQuestion({ params: approval, payload: { answers: { a: "b" } } }),
        agent.waitThread({ params: { threadId }, query: { seconds: 0 } }),
        agent.addRepository({ payload: { path: repo } }),
      ];
      for (const attempt of attempts) {
        const refused = yield* Effect.flip(attempt as Effect.Effect<unknown, { message: string }>);
        expect(refused.message).toContain("Only for agents in other apps");
      }

      yield* cli.answerApproval({ params: approval, payload: { decision: "deny" } });
      expect((yield* Effect.promise(() => denied)).behavior).toBe("deny");
      const again = yield* Effect.flip(cli.answerApproval({ params: approval, payload: { decision: "allow" } }));
      expect(again.message).toContain("any more");
    }),
  ));

test("another app can't answer what an MCP server asks, and hears only of one to allow or deny", () =>
  run(({ sessions }) =>
    Effect.gen(function* () {
      const repo = yield* setup();
      const cli = yield* appCliOf("codex");
      const { threadId } = yield* cli.startThread({ payload: { path: repo, text: "slow" } });
      yield* until(Effect.sync(() => sessions[0]!.messages.length === 1));
      const asks = (request: object): Promise<unknown> =>
        sessions[0]!.options.onElicitation(
          { serverName: "linear", message: "Delete all of it?", ...request },
          { signal: new AbortController().signal, requestId: "1" },
        );

      void asks({ requestedSchema: { type: "object", properties: { team: { type: "string" } } } });
      void asks({ mode: "url", url: "https://example.com/", elicitationId: "1" });
      const { requests } = yield* progressOf(cli, threadId);
      expect(requests).toEqual([
        { _tag: "Form", id: expect.any(String) },
        { _tag: "Form", id: expect.any(String) },
      ]);
      for (const { id: requestId } of requests) {
        const params = { threadId, requestId };
        const answer = yield* Effect.flip(cli.answerQuestion({ params, payload: { answers: { team: "app" } } }));
        expect(answer.message).toContain("only the user");
        const approval = yield* Effect.flip(cli.answerApproval({ params, payload: { decision: "allow" } }));
        expect(approval.message).toContain("not a request for approval");
      }

      const confirmed = asks({ requestedSchema: { type: "object", properties: {} } });
      const request = (yield* progressOf(cli, threadId)).requests.at(-1);
      if (request?._tag !== "Approval") throw new Error("Expected a request for approval");
      expect(request.prompt.message).toContain('"linear"');
      expect(request.prompt.message).toContain("Delete all of it?");
      yield* cli.answerApproval({ params: { threadId, requestId: request.id }, payload: { decision: "allow" } });
      expect(yield* Effect.promise(() => confirmed)).toEqual({ action: "accept", content: {} });
    }),
  ));

test("another app adds a repository, but only a folder that is a repository", () =>
  run(() =>
    Effect.gen(function* () {
      const cli = yield* appCliOf("codex");
      const repo = makeRepo();
      const added = yield* cli.addRepository({ payload: { path: repo } });
      expect(added).toEqual({ name: basename(repo), path: repo, branch: "main" });
      expect(yield* cli.addRepository({ payload: { path: repo } })).toEqual(added);
      const plain = mkdtempSync(join(dir, "plain-"));
      expect((yield* Effect.flip(cli.addRepository({ payload: { path: plain } }))).message).toContain(
        "Not a Git repository",
      );
      expect((yield* cli.listRepositories()).repositories).toHaveLength(1);
      expect((yield* cli.listModels()).agents.map(({ provider }) => provider)).toEqual([
        "claude",
        "antigravity",
        "grok",
      ]);
    }),
  ));
