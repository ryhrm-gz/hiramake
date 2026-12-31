import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { Clock, Effect, Layer, Schedule } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api, LEAD_TOOLS, type ProjectPatch, type ProjectState, type ProjectThread } from "@hiramake/protocol";
import { CliAccess, MCP_PATH } from "../src/cli/CliAccess";
import { CliService } from "../src/cli/CliService";
import { ProjectAgents } from "../src/projects/ProjectAgents";
import { ProjectRunner, RepairDelay } from "../src/projects/ProjectRunner";
import { WAIT_MILLIS } from "../src/projects/projectRules";
import { PullRequestService } from "../src/git/PullRequestService";
import { ProviderService } from "../src/providers/ProviderService";
import { AttachmentStore } from "../src/store/AttachmentStore";
import { EventStore } from "../src/store/EventStore";
import { checkRun, fakeGitHub, listed, rollup } from "./github";
import { connect } from "./mcp";
import { commitFile, git, initRepo, setUser } from "./repo";
import { testServer } from "./server";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-projects-test-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let repos = 0;
const makeRepo = (name = "app") => {
  const path = join(dir, `${++repos}`, name);
  initRepo(path);
  commitFile(path, "a.txt", "one");
  return path;
};

/** Gives `repo` an origin, which has all that it has, next to it. */
const addOrigin = (repo: string) => {
  const origin = join(repo, "..", "origin.git");
  git(repo, "clone", "-q", "--bare", repo, origin);
  git(repo, "remote", "add", "origin", origin);
  git(repo, "fetch", "-q");
  return origin;
};

/** A Claude that works on each message until it is told what to `say` for an answer. It has a session for each folder. */
const makeClaude = () => {
  const sessions: Array<{
    readonly options: any;
    readonly messages: Array<string>;
    readonly say: (text: string) => void;
  }> = [];
  /** What it answers where it only writes a text. */
  const answers = { text: "NOTHING", prompts: [] as Array<string> };
  const queryFn = (({ prompt, options }: any) => {
    if (typeof prompt === "string") {
      answers.prompts.push(prompt);
      const gen = (async function* () {
        yield { type: "result", subtype: "success", is_error: false, result: answers.text };
      })();
      return Object.assign(gen, { close: () => {} });
    }
    const said: Array<unknown> = [];
    let closed = false;
    let wake = () => {};
    const output = (...messages: ReadonlyArray<unknown>) => {
      said.push(...messages);
      wake();
    };
    const result = { type: "result", subtype: "success", is_error: false, total_cost_usd: 0, duration_ms: 1 };
    const say = (text: string) => {
      const content = [{ type: "text", text }];
      output({ type: "assistant", parent_tool_use_id: null, message: { content } }, result);
    };
    const messages: Array<string> = [];
    sessions.push({ options, messages, say });
    void (async () => {
      for await (const { message } of prompt as AsyncIterable<SDKUserMessage>) {
        messages.push(message.content as string);
        output({ type: "system", subtype: "init", model: "fake", permissionMode: "default", session_id: "s" });
      }
    })();
    const gen = (async function* () {
      while (!closed) {
        while (said.length > 0) yield said.shift();
        await new Promise<void>((resolve) => void (wake = resolve));
      }
    })();
    return Object.assign(gen, {
      interrupt: async () => output(result),
      setPermissionMode: async () => {},
      close: () => {
        closed = true;
        wake();
      },
    });
  }) as unknown as typeof query;
  /** The Claude in `folder`, which may have been started anew in between. */
  const at = (folder: string) => {
    const there = () => sessions.filter(({ options }) => options.cwd === folder);
    const newest = () => {
      const session = there().at(-1);
      if (session === undefined) throw new Error(`No Claude in ${folder}`);
      return session;
    };
    return {
      get options() {
        return newest().options;
      },
      get messages() {
        return newest() && there().flatMap(({ messages }) => messages);
      },
      say: (text: string) => newest().say(text),
    };
  };
  return { sessions, answers, at, queryFn };
};

const model = { provider: "claude", model: null, effort: null } as const;

/** A project of `repo`, with what its agents and the user do in it. */
const makeProject = Effect.fnUntraced(function* (
  claude: ReturnType<typeof makeClaude>,
  repo: string,
  { goal = "Better pages", settings }: { readonly goal?: string; readonly settings?: ProjectPatch["settings"] } = {},
) {
  const client = yield* HttpApiClient.make(Api);
  const store = yield* EventStore;
  const agents = yield* ProjectAgents;
  const runner = yield* ProjectRunner;
  yield* client.addRepository({ payload: { cwd: repo } });
  const { repositoryId } = [...(yield* store.workspace).repositories.values()].find(({ cwd }) => cwd === repo)!;
  const { projectId, folder } = yield* client.createProject({
    payload: { name: "Site", goal, repositoryIds: [repositoryId], lead: model },
  });
  const params = { projectId };
  if (settings !== undefined) yield* client.updateProject({ params, payload: { settings } });

  const project = Effect.map(store.workspace, ({ projects }) => projects.get(projectId)!);
  const leadId = (yield* project).leadId;
  const until = <E, R>(what: string, done: Effect.Effect<boolean, E, R>) =>
    done.pipe(
      Effect.repeat({ until: (value) => value, schedule: Schedule.spaced("10 millis") }),
      Effect.timeoutOrElse({ duration: "10 seconds", orElse: () => Effect.die(new Error(`Never came: ${what}`)) }),
    );
  const untilProject = (what: string, done: (project: ProjectState) => boolean) =>
    until(what, Effect.map(project, done));
  const item = (title: string) =>
    Effect.map(project, ({ threads }): ProjectThread => threads.find((other) => other.title === title)!);
  const untilItem = (title: string, what: string, done: (item: ProjectThread) => boolean) =>
    until(`${title}: ${what}`, Effect.map(item(title), done));
  const threadOf = Effect.fnUntraced(function* (title: string) {
    yield* untilItem(title, "started", ({ threadId }) => threadId !== null);
    const { threadId } = yield* item(title);
    const thread = (yield* store.workspace).threads.get(threadId!)!;
    yield* until(
      `${title}: its message`,
      Effect.sync(() => claude.at(thread.cwd).messages.length > 0),
    );
    return thread;
  });
  const status = (threadId: string) => Effect.map(store.workspace, ({ threads }) => threads.get(threadId)?.status);
  /** Ends the turn that the lead is in. */
  const leadSays = Effect.fnUntraced(function* (text: string) {
    yield* until(
      "the lead's turn",
      Effect.map(status(leadId), (now) => now === "running"),
    );
    claude.at(folder).say(text);
    yield* until(
      "the end of the lead's turn",
      Effect.map(status(leadId), (now) => now === "idle"),
    );
  });
  const leadIsTold = (times: number) =>
    until(
      `message ${times} to the lead`,
      Effect.sync(() => claude.at(folder).messages.length === times),
    );
  const propose = (...titles: ReadonlyArray<string>) =>
    agents.propose(leadId, {
      threads: titles.map((title) => ({
        repository: "app",
        title,
        request: `Do ${title}`,
        doneWhen: `${title} works`,
      })),
      next: `Then look at ${titles.join(" and ")}`,
    });
  const start = Effect.fnUntraced(function* (...titles: ReadonlyArray<string>) {
    const { threads } = yield* project;
    const itemIds = threads.filter(({ title }) => titles.includes(title)).map(({ itemId }) => itemId);
    yield* client.startProjectThreads({ params, payload: { itemIds } });
  });
  /** Nothing more happens by itself. */
  const settled = Effect.sleep("150 millis");
  return {
    client,
    store,
    agents,
    params,
    projectId,
    repositoryId,
    folder,
    leadId,
    project,
    item,
    untilItem,
    untilProject,
    until,
    threadOf,
    leadSays,
    leadIsTold,
    propose,
    start,
    settled,
    look: runner.look(projectId),
  };
});

/** The time, which can be made to pass. */
const makeClock = () => {
  let passed = 0;
  const now = () => Date.now() + passed;
  return {
    pass: (millis: number) => void (passed += millis),
    provide: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.clockWith((clock) =>
        Effect.provideService(
          effect,
          Clock.Clock,
          Object.assign(Object.create(clock), {
            currentTimeMillisUnsafe: now,
            currentTimeMillis: Effect.sync(now),
          }) as Clock.Clock,
        ),
      ),
  };
};

const run = <A, E>(
  body: (claude: ReturnType<typeof makeClaude>, clock: ReturnType<typeof makeClock>) => Effect.Effect<A, E, any>,
  { gh, repairDelay = 0 }: { readonly gh?: string; readonly repairDelay?: number } = {},
) => {
  const claude = makeClaude();
  const clock = makeClock();
  const options = {
    query: claude.queryFn,
    worktreeRoot: join(dir, `worktrees-${++repos}`),
    ...(gh === undefined ? {} : { gh }),
  };
  const layer = testServer(options).pipe(Layer.provide(Layer.succeed(RepairDelay, repairDelay)));
  const effect = body(claude, clock).pipe(Effect.scoped, Effect.provide(layer), clock.provide);
  return Effect.runPromise(effect as Effect.Effect<A, E>);
};

test("a project goes from the lead's first word over its threads to what is merged", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const repo = makeRepo();
      const p = yield* makeProject(claude, repo);
      yield* p.leadIsTold(1);
      const lead = claude.at(p.folder);
      expect(lead.messages[0]).toContain("Propose the first threads");
      expect(lead.options.systemPrompt.append).toContain("You lead a project");
      expect(lead.options.systemPrompt.append).toContain("Goal: Better pages");
      expect(lead.options.additionalDirectories).toContain(repo);
      expect(lead.options.disallowedTools).toContain("Edit");
      expect(existsSync(p.folder)).toBe(true);

      yield* p.propose("Header", "Footer");
      yield* p.leadSays("Shall I?");
      expect((yield* p.project).threads.map(({ stage }) => stage)).toEqual(["proposed", "proposed"]);
      yield* p.start("Header", "Footer");
      const header = yield* p.threadOf("Header");
      const footer = yield* p.threadOf("Footer");
      expect(header.cwd).not.toBe(footer.cwd);
      const member = claude.at(header.cwd);
      expect(member.messages).toEqual(["# Header\n\nDo Header\n\nDone when: Header works"]);
      expect(member.options.systemPrompt.append).toContain("You work on one thread of a project");
      expect(member.options.disallowedTools ?? []).not.toContain("Edit");

      // The first to be done has the lead wait for the other.
      commitFile(header.cwd, "header.txt", "new");
      yield* p.agents.finish(header.threadId, { outcome: "review", summary: "The header is new" });
      member.say("Ready");
      yield* p.untilItem("Header", "report", ({ report }) => report !== null);
      yield* p.settled;
      expect(lead.messages).toHaveLength(1);

      // Without changes there is nothing to look at, whatever its agent says.
      yield* p.agents.finish(footer.threadId, { outcome: "review", summary: "The footer is fine as it is" });
      claude.at(footer.cwd).say("Ready");
      yield* p.leadIsTold(2);
      expect((yield* p.item("Header")).report).toMatchObject({ outcome: "review", text: "The header is new" });
      expect(yield* p.item("Footer")).toMatchObject({ report: { outcome: "done" }, completed: "reported" });
      const results = lead.messages[1]!;
      for (const told of [
        "The header is new",
        "The footer is fine",
        header.cwd,
        "Changed files: 1",
        "Then look at Header and Footer",
      ]) {
        expect(results).toContain(told);
      }
      yield* p.leadSays("The header is ready.");
      yield* p.settled;
      expect(lead.messages).toHaveLength(2);

      // The user merges it.
      git(repo, "merge", "-q", "--no-edit", git(header.cwd, "branch", "--show-current"));
      yield* p.look;
      yield* p.leadIsTold(3);
      expect(yield* p.item("Header")).toMatchObject({ completed: "merged" });
      expect(lead.messages[2]).toContain('title="Header"');
      expect(lead.messages[2]).toContain("propose it");
      yield* p.leadSays("That is all.");
      yield* p.look;
      yield* p.settled;
      expect(lead.messages).toHaveLength(3);
    }),
  ));

test("a thread starts from the newest commit of the main branch on the remote", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const repo = makeRepo();
      const other = join(repo, "..", "other");
      git(repo, "clone", "-q", addOrigin(repo), other);
      setUser(other);
      commitFile(other, "b.txt", "two");
      git(other, "push", "-q", "origin", "main");

      const p = yield* makeProject(claude, repo);
      yield* p.propose("Header");
      yield* p.leadSays("Shall I?");
      yield* p.start("Header");
      const { cwd, threadId } = yield* p.threadOf("Header");
      expect(existsSync(join(cwd, "b.txt"))).toBe(true);
      // What the others did is not its work.
      yield* p.agents.finish(threadId, { outcome: "review", summary: "Nothing to do" });
      claude.at(cwd).say("Ready");
      yield* p.untilItem("Header", "report", ({ report }) => report?.outcome === "done");
    }),
  ));

test("only as many threads work at a time as the project allows, and the user can decline one", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const p = yield* makeProject(claude, makeRepo(), { settings: { maxRunning: 1, newThreads: "start" } });
      expect(yield* p.propose("One", "Two", "Three")).toStartWith("They start now");
      const one = yield* p.threadOf("One");
      yield* p.settled;
      expect((yield* p.project).threads.map(({ stage }) => stage)).toEqual(["started", "waiting", "waiting"]);
      const { itemId } = yield* p.item("Two");
      yield* p.client.declineProjectThread({ params: { ...p.params, itemId } });
      writeFileSync(join(one.cwd, "one.txt"), "one");
      claude.at(one.cwd).say("It is done");
      yield* p.threadOf("Three");
      expect((yield* p.item("Two")).stage).toBe("declined");
      // It did not say how it stands, but there is something to look at.
      expect((yield* p.item("One")).report).toMatchObject({ outcome: "review", text: "It is done" });
    }),
  ));

test("the lead starts threads and answers them only as the user has it", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const p = yield* makeProject(claude, makeRepo());
      yield* p.leadIsTold(1);
      yield* p.propose("Header");
      const { itemId } = yield* p.item("Header");
      expect((yield* Effect.flip(p.agents.start(p.leadId, [itemId]))).message).toContain("the user starts the threads");
      yield* p.leadSays("Shall I?");
      yield* p.client.steerTurn({ params: { threadId: p.leadId }, payload: { text: "Yes, start it" } });
      yield* p.leadIsTold(2);
      yield* p.agents.start(p.leadId, [itemId]);
      const { cwd, threadId } = yield* p.threadOf("Header");
      yield* p.leadSays("It is on its way.");

      yield* p.agents.finish(threadId, { outcome: "decision", summary: "Blue or red?" });
      claude.at(cwd).say("A question");
      yield* p.leadIsTold(3);
      expect(claude.at(p.folder).messages[2]).toContain("Blue or red?");
      expect(claude.at(p.folder).messages[2]).toContain("Yes, start it");
      yield* p.agents.message(p.leadId, { itemId, text: "Blue", next: "Look at the blue" });
      yield* p.until(
        "the answer",
        Effect.sync(() => claude.at(cwd).messages.length === 2),
      );
      expect(claude.at(cwd).messages[1]).toStartWith("Blue\n\n<sent_by_lead>");
      expect(yield* p.item("Header")).toMatchObject({
        report: null,
        declared: null,
        held: null,
        note: "Look at the blue",
      });
      expect((yield* Effect.flip(p.agents.status(threadId))).message).toContain("Only the lead");
      expect(yield* p.agents.status(p.leadId)).toContain("Status: at work");
      expect(yield* p.agents.read(p.leadId, itemId, 1)).toContain("A question");

      const cli = yield* CliService;
      expect(yield* cli.listProjects).toEqual([
        {
          name: "Site",
          goal: "Better pages",
          paused: false,
          repositories: ["app"],
          lead: p.leadId,
          threads: [{ id: threadId, title: "Header", status: "working", repository: "app" }],
        },
      ]);
      const lead = { _tag: "Thread", threadId: p.leadId } as const;
      const refused = yield* Effect.flip(cli.startThread(lead, { path: cwd, text: "Do it" }));
      expect(refused.message).toContain("propose_threads");
    }),
  ));

test("a paused project stops, and goes on where it was", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const p = yield* makeProject(claude, makeRepo(), { settings: { maxRunning: 1 } });
      yield* p.propose("One", "Two");
      yield* p.leadSays("Shall I?");
      yield* p.start("One", "Two");
      const one = yield* p.threadOf("One");
      yield* p.client.pauseProject({ params: p.params });
      yield* p.untilItem("One", "stopped", ({ report }) => report?.outcome === "stopped");
      yield* p.look;
      yield* p.settled;
      expect(yield* p.project).toMatchObject({ paused: "user" });
      expect((yield* p.item("Two")).stage).toBe("waiting");

      yield* p.client.resumeProject({ params: p.params });
      yield* p.until(
        "the word to go on",
        Effect.sync(() => claude.at(one.cwd).messages.length === 2),
      );
      expect(claude.at(one.cwd).messages[1]).toStartWith("<resumed>");
      expect(yield* p.project).toMatchObject({ paused: null });
      expect((yield* p.item("Two")).stage).toBe("waiting");
      // The lead had nothing to go on with, and is not told of what the user did.
      expect(claude.at(p.folder).messages).toHaveLength(1);
    }),
  ));

test("the user can have the lead no longer wait, and end a thread or take that back", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const p = yield* makeProject(claude, makeRepo());
      yield* p.propose("One");
      yield* p.agents.waitUntil(p.leadId, { minutes: 5, note: "Look at the deploy" });
      yield* p.leadSays("Shall I?");
      yield* p.start("One");
      const { cwd } = yield* p.threadOf("One");
      yield* p.untilItem("One", "awaited", ({ awaitedUntil }) => awaitedUntil !== null);
      yield* p.client.clearProjectWaits({ params: p.params });
      expect(yield* p.project).toMatchObject({ timers: [], threads: [{ awaitedUntil: null }] });
      commitFile(cwd, "one.txt", "one");
      claude.at(cwd).say("Done");
      yield* p.untilItem("One", "report", ({ report }) => report !== null);
      yield* p.settled;
      expect(claude.at(p.folder).messages).toHaveLength(1);

      const { itemId } = yield* p.item("One");
      const complete = (completed: boolean) =>
        p.client.completeProjectThread({ params: { ...p.params, itemId }, payload: { completed } });
      yield* complete(true);
      expect((yield* p.item("One")).completed).toBe("user");
      yield* complete(false);
      yield* p.settled;
      expect((yield* p.item("One")).completed).toBeNull();
    }),
  ));

test("the lead wakes at the time it has set", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const p = yield* makeProject(claude, makeRepo());
      yield* p.leadSays("Hello");
      const timer = { timerId: "t", at: new Date(Date.now() - 1000).toISOString(), note: "Look at the deploy" };
      yield* p.store.append({ _tag: "ProjectTimerSet", projectId: p.projectId, timer });
      yield* p.look;
      yield* p.leadIsTold(2);
      expect(claude.at(p.folder).messages[1]).toContain("Look at the deploy");
      expect((yield* p.project).timers).toEqual([]);
    }),
  ));

test("what the user changes goes to the agents with the next message", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const p = yield* makeProject(claude, makeRepo(), { goal: "" });
      yield* p.leadIsTold(1);
      expect(claude.at(p.folder).messages[0]).toContain("Ask what they want to get done");
      yield* p.agents.proposeActions(p.leadId, {
        actions: [
          {
            summary: "Add test rule",
            reason: "Keep coverage high",
            action: { _tag: "UpdateProject", patch: {}, appendInstructions: "Write tests first." },
          },
        ],
        next: "Continue after instructions update",
      });
      yield* p.leadSays("Noted.");
      const [proposed] = (yield* p.project).actions;
      const { actionId } = proposed!;
      yield* p.client.settleProjectActions({ params: p.params, payload: { actionIds: [actionId], approved: true } });
      expect(yield* p.project).toMatchObject({
        instructions: "Write tests first.",
        actions: [{ decision: "approved", outcome: { _tag: "Succeeded" } }],
      });
      // Settling the action wakes the lead with the result and the updated brief.
      yield* p.leadIsTold(2);
      expect(claude.at(p.folder).messages[1]).toContain("Write tests first.");
      expect(claude.at(p.folder).messages[1]).toContain("Approved and succeeded");
      yield* p.leadSays("Yes.");
      const send = (text: string) => p.client.steerTurn({ params: { threadId: p.leadId }, payload: { text } });
      yield* send("And now?");
      yield* p.leadIsTold(3);
      expect(claude.at(p.folder).messages[2]).toBe("And now?");

      const refused = yield* Effect.flip(p.client.updateProject({ params: p.params, payload: { repositoryIds: [] } }));
      expect(refused).toMatchObject({ _tag: "InvalidProject" });
      expect(yield* Effect.flip(p.client.updateProject({ params: p.params, payload: { name: " " } }))).toMatchObject({
        _tag: "InvalidProject",
      });
    }),
  ));

test("agents and the user share memos, and nobody writes over what they have not seen", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const p = yield* makeProject(claude, makeRepo());
      const { agents, client, leadId, params } = p;
      yield* agents.writeMemo(leadId, "Colors", "Blue is for links.");
      const [memo] = (yield* p.project).memos;
      const { memoId, version } = memo!;
      expect(memo).toMatchObject({ title: "Colors", updatedBy: leadId });
      yield* agents.editMemo(leadId, "colors", { from: "Blue", to: "Red" });
      expect(yield* agents.readMemo(leadId, "Colors")).toBe("Red is for links.");
      expect((yield* Effect.flip(agents.editMemo(leadId, "Colors", { from: "Blue", to: "Red" }))).message).toContain(
        "does not have this text",
      );
      const save = (payload: {
        readonly memoId?: string;
        readonly title: string;
        readonly text: string;
        readonly base?: number;
      }) => client.saveProjectMemo({ params, payload });
      expect(yield* Effect.flip(save({ memoId, title: "Colors", text: "Green", base: version }))).toMatchObject({
        _tag: "ProjectMemoChanged",
      });
      expect(yield* Effect.flip(save({ title: "colors", text: "Another" }))).toMatchObject({ _tag: "InvalidProject" });
      const newest = (yield* p.project).memos[0]!.version;
      yield* save({ memoId, title: "Palette", text: "Green", base: newest });
      const { versions } = yield* client.getProjectMemo({ params: { ...params, memoId } });
      expect(versions.map(({ text, by }) => [text, by])).toEqual([
        ["Green", null],
        ["Red is for links.", leadId],
        ["Blue is for links.", leadId],
      ]);
      expect(yield* agents.listMemos(leadId)).toContain('"Palette"');
      yield* client.deleteProjectMemo({ params: { ...params, memoId } });
      expect(yield* agents.listMemos(leadId)).toBe("There are no memos yet.");
      expect(yield* Effect.flip(client.getProjectMemo({ params: { ...params, memoId } }))).toMatchObject({
        _tag: "ProjectMemoNotFound",
      });
    }),
  ));

test("an agent has the tools for its part in the project, and any other has none of them", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const p = yield* makeProject(claude, makeRepo());
      yield* p.propose("Header");
      yield* p.leadSays("Shall I?");
      yield* p.start("Header");
      const member = yield* p.threadOf("Header");
      const own = yield* p.client.startThread({ payload: { provider: "claude", cwd: member.cwd } });
      const base = yield* HttpServer.addressFormattedWith(Effect.succeed);
      const access = yield* CliAccess;
      const toolsOf = (threadId: string) =>
        Effect.promise(async () => {
          const agent = await connect(`${base}${MCP_PATH}`, access.mcp(threadId).authorization);
          const { tools } = (await agent.ask("tools/list")).body.result;
          return { agent, names: tools.map(({ name }: { readonly name: string }) => name).sort() };
        });
      const memos = ["edit_memo", "list_memos", "read_memo", "show_artifact", "write_memo"];
      const lead = yield* toolsOf(p.leadId);
      expect(lead.names).toEqual([...memos, ...LEAD_TOOLS].sort());
      expect((yield* toolsOf(member.threadId)).names).toEqual([...memos, "finish_work"].sort());
      expect((yield* toolsOf(own.threadId)).names).toEqual(["show_artifact"]);

      const status = yield* Effect.promise(() => lead.agent.call("project_status"));
      expect(status).toMatchObject({ isError: false });
      expect(status.text).toContain('title="Header"');
      const refused = yield* Effect.promise(() => lead.agent.call("read_thread", { id: "none", last: 1 }));
      expect(refused).toMatchObject({ isError: true });
      expect(refused.text).toContain("Thread not found: none");
    }),
  ));

test("a thread repairs its pull request, until the same is still wrong", () => {
  const github = fakeGitHub(join(dir, `gh-${++repos}`));
  return run(
    Effect.fnUntraced(function* (claude) {
      const repo = makeRepo();
      addOrigin(repo);
      const p = yield* makeProject(claude, repo);
      yield* p.propose("Header");
      yield* p.leadSays("Shall I?");
      yield* p.start("Header");
      const { cwd } = yield* p.threadOf("Header");
      const branch = git(cwd, "branch", "--show-current");
      const pullRequests = yield* PullRequestService;
      const answer = Effect.fnUntraced(function* (text: string, conclusion: string) {
        commitFile(cwd, "header.txt", text);
        const oid = git(cwd, "rev-parse", "HEAD");
        git(cwd, "push", "-q", "-u", "origin", branch);
        github.has(listed(7, [oid], { headRefName: branch, ...rollup(checkRun("test", conclusion)) }));
        claude.at(cwd).say(text);
        yield* p.untilItem("Header", text, ({ report }) => report?.text === text);
        yield* pullRequests.refresh(cwd);
      });
      yield* answer("First", "FAILURE");
      const member = claude.at(cwd);
      yield* p.until(
        "the repair",
        Effect.sync(() => member.messages.length === 2),
      );
      expect(yield* p.item("Header")).toMatchObject({ report: null, fixes: [{ action: "fixChecks", count: 1 }] });
      yield* answer("Second", "FAILURE");
      yield* p.until(
        "the second repair",
        Effect.sync(() => member.messages.length === 3),
      );
      expect((yield* p.item("Header")).fixes).toMatchObject([{ action: "fixChecks", count: 2 }]);
      // It changes nothing this time.
      member.say("I can't");
      yield* p.untilItem("Header", "stuck", ({ report }) => report?.outcome === "stuck");
      yield* p.settled;
      expect(member.messages).toHaveLength(3);
      yield* p.until(
        "the word to the lead",
        Effect.sync(() => claude.at(p.folder).messages.at(-1)!.includes("could not")),
      );
      github.has(listed(7, [git(cwd, "rev-parse", "HEAD")], { headRefName: branch, state: "MERGED" }));
      yield* pullRequests.refresh(cwd);
      yield* p.untilItem("Header", "merged", ({ completed }) => completed === "merged");
    }),
    { gh: github.command },
  );
});

test("a look at a project does not ask GitHub, and goes by what is read in the background", () => {
  const github = fakeGitHub(join(dir, `gh-${++repos}`));
  return run(
    Effect.fnUntraced(function* (claude, clock) {
      const repo = makeRepo();
      const p = yield* makeProject(claude, repo);
      yield* p.propose("Header");
      yield* p.leadSays("Shall I?");
      yield* p.start("Header");
      const { cwd } = yield* p.threadOf("Header");
      commitFile(cwd, "header.txt", "new");
      const branch = git(cwd, "branch", "--show-current");
      const { refresh, refreshDue } = yield* PullRequestService;
      const is = (state: string) =>
        github.has(listed(7, [git(cwd, "rev-parse", "HEAD")], { headRefName: branch, state }));
      const reads = () => github.reads().filter((branches) => branches.includes(branch)).length;
      const readsAfterLook = Effect.gen(function* () {
        yield* p.look;
        yield* p.settled;
        // Answered after anything that the look has asked for.
        yield* refresh(repo);
        return reads();
      });

      is("OPEN");
      claude.at(cwd).say("Ready");
      yield* p.untilItem("Header", "report", ({ report }) => report?.outcome === "review");
      expect(yield* readsAfterLook).toBe(0);
      yield* refreshDue;
      expect(reads()).toBe(1);

      is("MERGED");
      clock.pass(5 * 60_000);
      expect(yield* readsAfterLook).toBe(1);
      expect((yield* p.item("Header")).completed).toBeNull();
      yield* refreshDue;
      yield* p.untilItem("Header", "merged", ({ completed }) => completed === "merged");
      expect(reads()).toBe(2);
    }),
    { gh: github.command },
  );
});

/** The commands of git that the server runs from now on in this scope. */
const gitCommands = Effect.gen(function* () {
  const trace = join(dir, `git-${++repos}`);
  yield* Effect.acquireRelease(
    Effect.sync(() => void (process.env.GIT_TRACE = trace)),
    () => Effect.sync(() => void delete process.env.GIT_TRACE),
  );
  return () =>
    (existsSync(trace) ? [...readFileSync(trace, "utf8").matchAll(/ built-in: git (\S+)/g)] : [])
      .map(([, command]) => command)
      // It follows a new worktree by a second.
      .filter((command) => command !== "status");
});

test("a look asks git only whether a branch has moved, and so finds what was merged", () =>
  run(
    Effect.fnUntraced(function* (claude, clock) {
      const repo = makeRepo();
      const p = yield* makeProject(claude, repo);
      yield* p.propose("Header", "Footer");
      yield* p.leadSays("Shall I?");
      yield* p.start("Header", "Footer");
      const header = yield* p.threadOf("Header");
      const footer = yield* p.threadOf("Footer");
      commitFile(header.cwd, "header.txt", "new");
      writeFileSync(join(footer.cwd, "footer.txt"), "new");
      for (const [title, { cwd }] of [
        ["Header", header],
        ["Footer", footer],
      ] as const) {
        claude.at(cwd).say("Ready");
        yield* p.untilItem(title, "report", ({ report }) => report?.outcome === "review");
      }
      yield* p.leadIsTold(2);
      yield* p.settled;

      // No branch tells of what was never committed.
      rmSync(join(footer.cwd, "footer.txt"));
      const commands = yield* gitCommands;
      yield* p.look;
      yield* p.settled;
      expect(commands()).toEqual(["for-each-ref"]);
      clock.pass(5 * 60_000);
      yield* p.look;
      yield* p.untilItem("Footer", "thrown away", ({ completed }) => completed === "user");
      yield* p.settled;

      git(repo, "merge", "-q", git(header.cwd, "branch", "--show-current"));
      yield* p.look;
      yield* p.untilItem("Header", "merged", ({ completed }) => completed === "merged");
    }),
  ));

test("what the user throws away without a commit is noticed once they are back in the app", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const repo = makeRepo();
      const p = yield* makeProject(claude, repo);
      yield* p.propose("Header", "Footer");
      yield* p.leadSays("Shall I?");
      yield* p.start("Header", "Footer");
      const header = yield* p.threadOf("Header");
      const footer = yield* p.threadOf("Footer");
      for (const [title, { cwd }] of [
        ["Header", header],
        ["Footer", footer],
      ] as const) {
        writeFileSync(join(cwd, "new.txt"), "new");
        claude.at(cwd).say("Ready");
        yield* p.untilItem(title, "report", ({ report }) => report?.outcome === "review");
      }
      yield* p.leadIsTold(2);
      yield* p.look;
      yield* p.settled;

      rmSync(join(footer.cwd, "new.txt"));
      yield* p.look;
      yield* p.settled;
      expect((yield* p.item("Footer")).completed).toBeNull();
      yield* p.client.lookAtProjects();
      yield* p.untilItem("Footer", "thrown away", ({ completed }) => completed === "user");
      yield* p.settled;
      expect((yield* p.item("Header")).completed).toBeNull();
    }),
  ));

test("the server looks at a project now and then, and tells only what is new", () =>
  run(
    Effect.fnUntraced(function* (claude, clock) {
      const p = yield* makeProject(claude, makeRepo(), { settings: { patrol: "fourHours" } });
      yield* p.propose("Header");
      yield* p.leadSays("Shall I?");
      const { answers } = claude;
      const looksAfter = Effect.fnUntraced(function* (hours: number) {
        const before = (yield* p.project).patrol.at;
        clock.pass(hours * 60 * 60 * 1000);
        yield* p.look;
        yield* p.settled;
        return (yield* p.project).patrol.at !== before;
      });
      expect(yield* looksAfter(3)).toBe(false);
      answers.text = "The header waits for you.";
      expect(yield* looksAfter(2)).toBe(true);
      expect(answers.prompts).toHaveLength(1);
      expect(answers.prompts[0]).toContain('- "Header": proposed');
      expect((yield* p.project).patrol.report).toBe("The header waits for you.");
      // Nothing is new, so nobody is asked.
      expect(yield* looksAfter(5)).toBe(true);
      expect(answers.prompts).toHaveLength(1);
      // The lead did not see it. It is told with the next message.
      yield* p.client.steerTurn({ params: { threadId: p.leadId }, payload: { text: "What is up?" } });
      yield* p.leadIsTold(2);
      expect(claude.at(p.folder).messages[1]).toContain("The header waits for you.");
      expect((yield* p.project).patrol.report).toBeNull();
      yield* p.leadSays("See there.");
      // Nobody has done anything for days.
      expect(yield* looksAfter(6 * 24)).toBe(false);
    }),
  ));

test("what happens in the user's own threads does not have the server look at a project", () =>
  run(
    Effect.fnUntraced(function* (claude, clock) {
      const repo = makeRepo();
      const p = yield* makeProject(claude, repo, { settings: { patrol: "fourHours" } });
      yield* p.propose("Header");
      yield* p.leadSays("Shall I?");
      const { threadId } = yield* p.client.startThread({
        payload: { cwd: repo, provider: "claude", initialMessage: { text: "Go" } },
      });
      const status = Effect.map(p.store.workspace, ({ threads }) => threads.get(threadId)?.status);
      yield* p.until(
        "its message",
        Effect.sync(() => claude.at(repo).messages.length === 1),
      );
      // With the next look, the project's patrol is due.
      clock.pass(5 * 60 * 60 * 1000);
      claude.at(repo).say("Done");
      yield* p.until(
        "the end of its turn",
        Effect.map(status, (now) => now === "idle"),
      );
      yield* p.settled;
      expect((yield* p.project).patrol.at).toBeNull();
      yield* p.look;
      yield* p.untilProject("a look", ({ patrol }) => patrol.at !== null);
    }),
  ));

test("the lead hears of a thread that takes long, and again later", () =>
  run(
    Effect.fnUntraced(function* (claude, clock) {
      const p = yield* makeProject(claude, makeRepo());
      yield* p.propose("Header");
      yield* p.leadSays("Shall I?");
      yield* p.start("Header");
      yield* p.threadOf("Header");
      for (const times of [2, 3]) {
        clock.pass(WAIT_MILLIS + 60_000);
        yield* p.look;
        yield* p.leadIsTold(times);
        expect(claude.at(p.folder).messages.at(-1)).toContain("It is still at work.");
        yield* p.leadSays("It goes on.");
      }
    }),
  ));

test("the lead hears at once why a thread could not go on with its queue, until the user empties that", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const p = yield* makeProject(claude, makeRepo());
      yield* p.propose("Header");
      yield* p.leadSays("Shall I?");
      yield* p.start("Header");
      const { threadId, cwd } = yield* p.threadOf("Header");
      const files = yield* AttachmentStore;
      const { id } = yield* files.save({ name: "a.txt", mimeType: "text/plain", bytes: new Uint8Array([1]) });
      const providers = yield* ProviderService;
      yield* providers.queueMessage(threadId, { text: "see this", attachmentIds: [id] });
      yield* files.remove([id]);

      claude.at(cwd).say("Header works");
      yield* p.leadIsTold(2);
      const told = claude.at(p.folder).messages.at(-1);
      expect(told).toContain("the next message in its queue could not be sent");
      expect(told).toMatch(/Why:\n.*AttachmentNotFound/);
      expect(yield* p.item("Header")).toMatchObject({ report: { outcome: "failed" }, awaitedUntil: null });
      yield* p.leadSays("You have to send it again.");
      yield* p.look;
      yield* p.settled;
      expect(claude.at(p.folder).messages).toHaveLength(2);

      const { queuedMessages } = (yield* p.store.workspace).threads.get(threadId)!;
      yield* providers.removeQueuedMessage(threadId, queuedMessages[0]!.messageId);
      yield* p.untilItem("Header", "what its turn came to", ({ completed }) => completed === "reported");
      expect((yield* p.item("Header")).report).toMatchObject({ outcome: "done", text: "Header works" });
    }),
  ));

test("reaching the project's line in the user's plan pauses all of it until the user has it go on", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const line = { window: "fiveHour", remaining: 20 } as const;
      const p = yield* makeProject(claude, makeRepo(), {
        settings: { usageLine: line, newThreads: "start", maxRunning: 1 },
      });
      yield* p.propose("One", "Two");
      yield* p.leadSays("They are on their way.");
      const { threadId, cwd } = yield* p.threadOf("One");
      yield* p.until(
        "the line of the thread",
        Effect.map(p.store.workspace, ({ threads }) => threads.get(threadId)?.usageStop != null),
      );
      const reached = { ...line, resetsAt: null, at: new Date().toISOString() };
      yield* p.store.append({ _tag: "UsageStopChanged", threadId, stop: { lines: [line], resume: true, reached } });
      claude.at(cwd).say("My work is in order");
      yield* p.untilItem("One", "report", ({ report }) => report?.outcome === "stopped");
      yield* p.settled;
      expect(yield* p.project).toMatchObject({ paused: "usage", threads: [{}, { stage: "waiting" }] });

      yield* p.client.resumeProject({ params: p.params });
      yield* p.until(
        "the word to go on",
        Effect.sync(() => claude.at(cwd).messages.length === 2),
      );
      expect(yield* p.project).toMatchObject({ paused: null, settings: { usageLine: null } });
      expect((yield* p.store.workspace).threads.get(threadId)?.usageStop).toBeNull();
    }),
  ));

test("hitting a hard usage limit pauses the project without failing it, toggles resume on reset, and unpauses after reset", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const p = yield* makeProject(claude, makeRepo(), {
        settings: { newThreads: "start", maxRunning: 1 },
      });
      yield* p.propose("One", "Two");
      yield* p.leadSays("They are on their way.");
      const { threadId } = yield* p.threadOf("One");
      const turnId = (yield* p.store.workspace).threads.get(threadId)!.activeTurnId!;
      const resetsAt = "2026-12-24T11:00:00.000Z";
      yield* p.store.append({
        _tag: "TurnCompleted",
        threadId,
        turnId,
        status: "error",
        error: "You've hit your limit",
        usageLimit: { window: "fiveHour", resetsAt },
      });
      yield* p.untilItem("One", "stopped report", ({ report }) => report?.outcome === "stopped");
      yield* p.settled;
      expect(yield* p.project).toMatchObject({ paused: "usage", threads: [{}, { stage: "waiting" }] });
      // The lead was not woken with a bogus failure.
      expect(claude.at(p.folder).messages).toHaveLength(1);
      expect((yield* p.store.workspace).threads.get(threadId)?.usageStop).toMatchObject({
        lines: [],
        resume: false,
        reached: { window: "fiveHour", remaining: 0, resetsAt },
      });

      yield* p.client.setProjectUsageResume({ params: p.params, payload: { resume: true } });
      expect(yield* p.project).toMatchObject({ usageResume: true });
      expect((yield* p.store.workspace).threads.get(threadId)?.usageStop?.resume).toBe(true);
      yield* p.client.setProjectUsageResume({ params: p.params, payload: { resume: false } });
      expect(yield* p.project).toMatchObject({ usageResume: false });
      expect((yield* p.store.workspace).threads.get(threadId)?.usageStop?.resume).toBe(false);

      // Simulate reset resuming the thread: project unpauses and clears usageResume.
      yield* p.store.append({
        _tag: "TurnStarted",
        threadId,
        turnId: "reset-turn",
        text: "",
        usage: { _tag: "Reset", window: "fiveHour" },
      });
      yield* p.until(
        "project unpaused",
        Effect.map(p.project, ({ paused }) => paused === null),
      );
      expect(yield* p.project).toMatchObject({ usageResume: null });
      expect((yield* p.store.workspace).threads.get(threadId)?.usageStop).toMatchObject({
        lines: [],
        reached: null,
      });
    }),
  ));

test("project usageResume applies to threads that stop later and continuing a hard limit preserves usageLine", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const weekly = { window: "weekly", remaining: 20 } as const;
      const p = yield* makeProject(claude, makeRepo(), {
        settings: { usageLine: weekly, newThreads: "start", maxRunning: 2 },
      });
      yield* p.propose("One", "Two");
      yield* p.leadSays("Starting both.");
      const one = yield* p.threadOf("One");
      const two = yield* p.threadOf("Two");
      const turnOne = (yield* p.store.workspace).threads.get(one.threadId)!.activeTurnId!;
      const turnTwo = (yield* p.store.workspace).threads.get(two.threadId)!.activeTurnId!;

      // Thread One hits a hard 5-hour limit first -> project pauses.
      yield* p.store.append({
        _tag: "TurnCompleted",
        threadId: one.threadId,
        turnId: turnOne,
        status: "error",
        error: "You've hit your limit",
        usageLimit: { window: "fiveHour", resetsAt: "2026-12-24T11:00:00.000Z" },
      });
      yield* p.until(
        "project paused",
        Effect.map(p.project, ({ paused }) => paused === "usage"),
      );
      // User cancels auto-resume on the project.
      yield* p.client.setProjectUsageResume({ params: p.params, payload: { resume: false } });
      expect((yield* p.store.workspace).threads.get(one.threadId)?.usageStop?.resume).toBe(false);

      // Thread Two later hits the same limit (its proactive stop had resume: true) -> ProjectRunner syncs resume: false!
      yield* p.store.append({
        _tag: "TurnCompleted",
        threadId: two.threadId,
        turnId: turnTwo,
        status: "error",
        error: "You've hit your limit",
        usageLimit: { window: "fiveHour", resetsAt: "2026-12-24T11:00:00.000Z" },
      });
      yield* p.until(
        "second thread synced to project usageResume",
        Effect.map(p.store.workspace, ({ threads }) => threads.get(two.threadId)?.usageStop?.resume === false),
      );

      // Continuing from a hard 0% limit keeps the project's proactive weekly usageLine intact.
      yield* p.client.resumeProject({ params: p.params });
      yield* p.until(
        "project resumed",
        Effect.map(p.project, ({ paused }) => paused === null),
      );
      expect((yield* p.project).settings.usageLine).toEqual(weekly);
    }),
  ));

test("a project that is deleted leaves its threads to the user", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const p = yield* makeProject(claude, makeRepo());
      yield* p.propose("Header");
      yield* p.leadSays("Shall I?");
      yield* p.start("Header");
      const { threadId, cwd } = yield* p.threadOf("Header");
      yield* p.client.deleteProject({ params: p.params });
      const { projects, threads } = yield* p.store.workspace;
      expect(projects.size).toBe(0);
      expect(threads.has(p.leadId)).toBe(false);
      expect(threads.has(threadId)).toBe(true);
      expect(existsSync(p.folder)).toBe(false);
      expect(existsSync(cwd)).toBe(true);
      expect((yield* Effect.flip(p.agents.finish(threadId, { outcome: "done", summary: "x" }))).message).toContain(
        "not in a project",
      );
    }),
  ));

test("the lead discards eligible worktrees only in a turn the user asked for", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const repo = makeRepo();
      const p = yield* makeProject(claude, repo);
      yield* p.leadIsTold(1);
      expect(claude.at(p.folder).options.systemPrompt.append).toContain("hrmk worktree discard");
      yield* p.propose("Merged", "Unmerged", "Working");
      yield* p.leadSays("Shall I?");
      yield* p.start("Merged", "Unmerged", "Working");
      const merged = yield* p.threadOf("Merged");
      const unmerged = yield* p.threadOf("Unmerged");
      const working = yield* p.threadOf("Working");

      commitFile(merged.cwd, "merged.txt", "one");
      const mergedBranch = git(merged.cwd, "branch", "--show-current");
      claude.at(merged.cwd).say("Done");
      yield* p.untilItem("Merged", "report", ({ report }) => report?.outcome === "review");
      commitFile(unmerged.cwd, "unmerged.txt", "two");
      claude.at(unmerged.cwd).say("Done");
      yield* p.untilItem("Unmerged", "report", ({ report }) => report?.outcome === "review");

      git(repo, "merge", "-q", mergedBranch);
      yield* p.look;
      yield* p.untilItem("Merged", "merged", ({ completed }) => completed === "merged");
      yield* p.leadIsTold(2);

      const cli = yield* CliService;
      const lead = { _tag: "Thread", threadId: p.leadId } as const;
      // The lead was woken by hiramake (`Merged`), not by the user.
      const notAsked = yield* Effect.flip(cli.discardWorktree(lead, merged.cwd));
      expect(notAsked.message).toContain("started by hiramake");
      expect(existsSync(merged.cwd)).toBe(true);
      yield* p.leadSays("Merged.");

      // In a turn the user asked for, other mutating commands stay refused, while `discardWorktree` reaches WorktreeService.
      yield* p.client.steerTurn({ params: { threadId: p.leadId }, payload: { text: "Remove the worktrees" } });
      yield* p.leadIsTold(3);
      for (const attempt of [
        cli.createWorktree(lead, { title: "X" }),
        cli.startThread(lead, { path: repo, text: "Do it" }),
        cli.sendMessage(lead, unmerged.threadId, { text: "Hi" }),
        cli.setUsageStop(lead, { lines: [{ window: "fiveHour", remaining: 10 }], resume: false }),
      ]) {
        expect((yield* Effect.flip(attempt as Effect.Effect<unknown, { message: string }>)).message).toContain(
          "propose_threads",
        );
      }
      expect((yield* Effect.flip(cli.discardWorktree(lead, unmerged.cwd))).message).toContain("not merged");
      expect((yield* Effect.flip(cli.discardWorktree(lead, working.cwd))).message).toContain("at work");
      expect(existsSync(unmerged.cwd)).toBe(true);
      expect(existsSync(working.cwd)).toBe(true);

      // Even if hiramake steers the running user turn with a thread result, it is still the user's turn.
      commitFile(working.cwd, "working.txt", "three");
      const workingBranch = git(working.cwd, "branch", "--show-current");
      claude.at(working.cwd).say("Done");
      yield* p.untilItem("Working", "report", ({ report }) => report?.outcome === "review");
      yield* p.leadIsTold(4);

      yield* cli.discardWorktree(lead, merged.cwd);
      expect(existsSync(merged.cwd)).toBe(false);

      // Pausing and resuming the user's turn still keeps it as the user's turn.
      git(repo, "merge", "-q", workingBranch);
      yield* p.client.pauseProject({ params: p.params });
      yield* p.until(
        "lead idle",
        Effect.map(p.store.workspace, ({ threads }) => threads.get(p.leadId)?.status === "idle"),
      );
      yield* p.client.resumeProject({ params: p.params });
      yield* p.leadIsTold(5);
      yield* cli.discardWorktree(lead, working.cwd);
      expect(existsSync(working.cwd)).toBe(false);
    }),
  ));

test("lead direct tools control threads, memos, timers, git actions, and pause/resume", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const repo = makeRepo();
      const p = yield* makeProject(claude, repo);
      yield* p.leadIsTold(1);

      // Pause/resume is refused in an autonomous (Welcome) turn.
      expect((yield* Effect.flip(p.agents.pauseProject(p.leadId))).message).toContain("propose_actions");

      // Propose a thread with a model override and another to decline.
      yield* p.agents.propose(p.leadId, {
        threads: [
          {
            repository: "app",
            title: "Build",
            request: "Build it",
            doneWhen: "It builds",
            model: { provider: "claude", model: "sonnet", effort: "high" },
          },
          { repository: "app", title: "Unused", request: "Skip", doneWhen: "None" },
        ],
        next: "Check build",
      });
      yield* p.leadSays("Proposed.");

      // Decline proposed thread directly.
      const unused = yield* p.item("Unused");
      yield* p.agents.decline(p.leadId, unused.itemId);
      expect((yield* p.item("Unused")).stage).toBe("declined");

      // Start Build and verify model override was applied.
      yield* p.start("Build");
      const buildItem = yield* p.item("Build");
      const buildThread = yield* p.threadOf("Build");
      expect(claude.at(buildThread.cwd).options).toMatchObject({ model: "sonnet", effort: "high" });

      // Steer running member directly and stop it.
      yield* p.agents.message(p.leadId, {
        itemId: buildItem.itemId,
        text: "Focus on tests",
        next: "Verify tests",
        steer: true,
      });
      yield* p.until(
        "build steered",
        Effect.sync(() => claude.at(buildThread.cwd).messages.length >= 2),
      );
      expect(claude.at(buildThread.cwd).messages.at(-1)).toContain("Focus on tests");
      yield* p.agents.stop(p.leadId, buildItem.itemId);
      yield* p.until(
        "build idle",
        Effect.map(p.store.workspace, ({ threads }) => threads.get(buildThread.threadId)?.status === "idle"),
      );

      // Mark completed and reopen.
      yield* p.agents.complete(p.leadId, buildItem.itemId, true);
      expect((yield* p.item("Build")).completed).toBe("user");
      yield* p.agents.complete(p.leadId, buildItem.itemId, false);
      expect((yield* p.item("Build")).completed).toBeNull();

      // Write and delete a memo.
      yield* p.agents.writeMemo(p.leadId, "Scratch", "Temporary");
      yield* p.agents.deleteMemo(p.leadId, "Scratch");
      expect(yield* p.agents.listMemos(p.leadId)).toBe("There are no memos yet.");

      // Clear timers.
      yield* p.agents.waitUntil(p.leadId, { minutes: 10, note: "Later" });
      expect((yield* p.project).timers).toHaveLength(1);
      yield* p.agents.clearWaits(p.leadId);
      expect((yield* p.project).timers).toEqual([]);

      // Uncommitted change: commitAndPush is refused in an autonomous turn, allowed in a user-asked turn.
      writeFileSync(join(buildThread.cwd, "new.txt"), "hello");
      expect(
        (yield* Effect.flip(
          p.agents.runGitAction(p.leadId, { itemId: buildItem.itemId, action: "commitAndPush", next: "Done" }),
        )).message,
      ).toContain("propose_actions");

      // In a user-asked turn, pauseProject and resumeProject run immediately.
      yield* p.client.steerTurn({ params: { threadId: p.leadId }, payload: { text: "Pause and commit" } });
      yield* p.leadIsTold(2);
      yield* p.agents.runGitAction(p.leadId, { itemId: buildItem.itemId, action: "commit", next: "Check commit" });
      yield* p.agents.pauseProject(p.leadId);
      expect((yield* p.project).paused).toBe("user");
      yield* p.client.resumeProject({ params: p.params });
      expect((yield* p.project).paused).toBeNull();
    }),
  ));

test("lead proposed actions execute on approval and wake lead with results", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const repo = makeRepo();
      const p = yield* makeProject(claude, repo);
      yield* p.propose("Feature");
      yield* p.leadSays("Proposed.");
      yield* p.start("Feature");
      const item = yield* p.item("Feature");
      const member = yield* p.threadOf("Feature");
      commitFile(member.cwd, "feature.txt", "shipped");
      claude.at(member.cwd).say("Ready to merge.");
      yield* p.untilItem("Feature", "review", ({ report }) => report?.outcome === "review");
      yield* p.leadIsTold(2);

      // Lead proposes merging into base + a second action that the user will decline.
      yield* p.agents.proposeActions(p.leadId, {
        actions: [
          {
            summary: "Merge Feature into base branch",
            reason: "Diff verified",
            action: { _tag: "MergeIntoBase", itemId: item.itemId },
          },
          {
            summary: "Pause the project",
            reason: "Done for today",
            action: { _tag: "PauseProject" },
          },
        ],
        next: "Report merge status",
      });
      yield* p.leadSays("Please approve.");

      const [mergeAction, pauseAction] = (yield* p.project).actions;
      yield* p.client.settleProjectActions({
        params: p.params,
        payload: { actionIds: [mergeAction!.actionId], approved: true },
      });
      yield* p.client.settleProjectActions({
        params: p.params,
        payload: { actionIds: [pauseAction!.actionId], approved: false },
      });

      expect(readFileSync(join(repo, "feature.txt"), "utf8")).toBe("shipped");
      expect((yield* p.project).paused).toBeNull();
      yield* p.untilProject("actions notified", ({ actions }) => actions.every((action) => action.notified));
      yield* p.until(
        "lead received action results",
        Effect.sync(() => claude.at(p.folder).messages.slice(2).join("\n").includes("Approved and succeeded")),
      );
      const wakeMsg = claude.at(p.folder).messages.slice(2).join("\n");
      expect(wakeMsg).toContain("Merge Feature into base branch");
      expect(wakeMsg).toContain("Approved and succeeded");
      expect(wakeMsg).toContain("Declined by the user");
    }),
  ));

test("lead handles member approvals when user asks or when project delegates memberApprovals", () =>
  run(
    Effect.fnUntraced(function* (claude) {
      const repo = makeRepo();
      const p = yield* makeProject(claude, repo);
      yield* p.propose("Worker");
      yield* p.leadSays("Proposed.");
      yield* p.start("Worker");
      const item = yield* p.item("Worker");
      const member = yield* p.threadOf("Worker");

      // Member asks for a Bash tool approval.
      const askTool = (command: string) =>
        claude.at(member.cwd).options.canUseTool("Bash", { command }, { signal: new AbortController().signal });
      const firstDecision = askTool("bun test");
      yield* p.until(
        "first pending approval",
        Effect.map(
          p.store.workspace,
          ({ threads }) => (threads.get(member.threadId)?.pendingApprovals.length ?? 0) === 1,
        ),
      );
      const firstReqId = (yield* p.store.workspace).threads.get(member.threadId)!.pendingApprovals[0]!.requestId;

      // Default memberApprovals is "user", and the lead is idle / not in a user-asked turn -> refused.
      expect(
        (yield* Effect.flip(
          p.agents.respondToMemberApproval(p.leadId, {
            itemId: item.itemId,
            requestId: firstReqId,
            decision: "allow",
          }),
        )).message,
      ).toContain("member_approvals");

      // When the user asks the lead in a turn to judge and approve, it is allowed immediately.
      yield* p.client.steerTurn({
        params: { threadId: p.leadId },
        payload: { text: "Please judge and approve the test run" },
      });
      yield* p.leadIsTold(2);
      expect(yield* p.agents.listMemberApprovals(p.leadId)).toContain(firstReqId);
      yield* p.agents.respondToMemberApproval(p.leadId, {
        itemId: item.itemId,
        requestId: firstReqId,
        decision: "allow",
      });
      expect(yield* Effect.promise(() => firstDecision)).toMatchObject({ behavior: "allow" });
      yield* p.leadSays("Approved.");

      // When memberApprovals is set to "lead", the server wakes the lead automatically for new member approvals.
      yield* p.client.updateProject({ params: p.params, payload: { settings: { memberApprovals: "lead" } } });
      const secondDecision = askTool("git status");
      yield* p.until(
        "second pending approval",
        Effect.map(
          p.store.workspace,
          ({ threads }) => (threads.get(member.threadId)?.pendingApprovals.length ?? 0) === 1,
        ),
      );
      yield* p.leadIsTold(3);
      expect(claude.at(p.folder).messages[2]).toContain("<member_approvals>");
      expect(claude.at(p.folder).messages[2]).toContain("git status");
      const secondReqId = (yield* p.store.workspace).threads.get(member.threadId)!.pendingApprovals[0]!.requestId;
      yield* p.agents.respondToMemberApproval(p.leadId, {
        itemId: item.itemId,
        requestId: secondReqId,
        decision: "deny",
        reason: "Not needed",
      });
      expect(yield* Effect.promise(() => secondDecision)).toMatchObject({ behavior: "deny", message: "Not needed" });
      yield* p.leadSays("Denied.");

      // Member questions can be answered directly via answerMemberQuestion.
      const qDecision = claude
        .at(member.cwd)
        .options.canUseTool(
          "AskUserQuestion",
          { questions: [{ question: "Which format?", options: [{ label: "JSON" }, { label: "YAML" }] }] },
          { signal: new AbortController().signal },
        );
      yield* p.until(
        "question pending",
        Effect.map(
          p.store.workspace,
          ({ threads }) => (threads.get(member.threadId)?.pendingApprovals.length ?? 0) === 1,
        ),
      );
      const qReqId = (yield* p.store.workspace).threads.get(member.threadId)!.pendingApprovals[0]!.requestId;
      yield* p.agents.answerMemberQuestion(p.leadId, {
        itemId: item.itemId,
        requestId: qReqId,
        answers: { "Which format?": "JSON" },
      });
      expect(yield* Effect.promise(() => qDecision)).toMatchObject({
        behavior: "allow",
        updatedInput: expect.objectContaining({ answers: { "Which format?": "JSON" } }),
      });
    }),
  ));
