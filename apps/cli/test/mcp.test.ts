import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP_HEADER, CLI_ENV, type CliProgress, MCP_ACCESS_FILE } from "@hiramake/protocol/cli";
import { bundleHrmk } from "./bundle";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hrmk-mcp-")));
const main = await bundleHrmk(dir);

const thread = {
  id: "t1",
  title: "Fix it",
  repository: "app",
  project: null,
  provider: "claude",
  model: null,
  status: "idle",
  path: "/code/app",
  queuedMessages: 0,
  lastActiveAt: "2026-12-29T10:00:00.000Z",
} as const;
const done: CliProgress = {
  thread,
  requests: [],
  ended: { status: "completed", error: null, reply: "Fixed" },
  unsent: null,
};
const prompt = { message: "May it?", field: "Answer", allow: "Yes", deny: "No" };
const approval: CliProgress = {
  thread: { ...thread, status: "waiting" },
  requests: [{ _tag: "Approval", id: "r1", tool: "Bash", prompt }],
  ended: null,
  unsent: null,
};
const question: CliProgress = {
  thread: { ...thread, status: "waiting" },
  requests: [{ _tag: "Question", id: "q1", questions: [{ question: "Which?", options: [], multiSelect: false }] }],
  ended: null,
  unsent: null,
};

interface Asked {
  readonly app: string | null;
  readonly token: string | null;
  readonly what: string;
  readonly body: unknown;
}
const asked: Array<Asked> = [];
/** How the thread stands, until its request is answered. */
let progress: CliProgress = done;

/** In the server's place. Every look at the repositories, by which it is found, is left out of `asked`. */
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    const { pathname, search } = new URL(request.url);
    const token = request.headers.get("authorization");
    if (pathname === "/cli/status") {
      const inThread = token === "Bearer of-a-thread" ? thread : null;
      return Response.json({ repository: null, worktree: null, baseBranch: null, thread: inThread, askedBy: null });
    }
    if (pathname === "/cli/repositories" && request.method === "GET") return Response.json({ repositories: [] });
    const text = await request.text();
    const app = request.headers.get(APP_HEADER);
    const body = text === "" ? null : JSON.parse(text, (_, value) => value ?? undefined);
    asked.push({ app, token, what: `${request.method} ${pathname}${search}`, body });
    if (pathname.endsWith("/progress")) return Response.json(progress);
    if (pathname.includes("/approvals/") || pathname.includes("/questions/")) {
      progress = done;
      return new Response(null, { status: 204 });
    }
    if (pathname === "/cli/threads" && request.method === "GET") {
      const older = { ...thread, id: "t0", repository: "site", lastActiveAt: "2026-12-28T10:00:00.000Z" };
      return Response.json({ threads: [older, thread] });
    }
    if (pathname === "/cli/threads/t1/messages") {
      if (request.method === "POST") return Response.json({ thread });
      const steps = [{ tool: "Bash", target: "bun test", status: "running", at: thread.lastActiveAt }];
      return Response.json({
        thread,
        messages: [],
        activity: search.includes("activity") ? { steps, omitted: 0 } : null,
      });
    }
    if (pathname === "/cli/threads" && request.method === "POST") {
      return Response.json({ threadId: "t1", path: "/code/app" });
    }
    if (pathname === "/cli/git-actions") return Response.json({ threadId: "t1", path: "/code/app" });
    if (pathname === "/cli/worktrees") {
      return Response.json({ path: "/wt/fox", branch: "fox", baseBranch: "main", threadId: "t2" });
    }
    return Response.json({ _tag: "CommandFailed", message: "Thread not found: nope" }, { status: 422 });
  },
});
const url = `http://127.0.0.1:${server.port}`;
const home = join(dir, "home");
mkdirSync(home);
writeFileSync(join(home, MCP_ACCESS_FILE), JSON.stringify({ url, token: "apps-token", scheme: "hiramake" }));

beforeEach(() => {
  asked.splice(0);
  progress = done;
});
afterAll(async () => {
  await server.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

type Answer = { readonly action: string; readonly content?: unknown };

interface Options {
  readonly args?: ReadonlyArray<string>;
  readonly env?: Record<string, string>;
  /** What the user does with a form. Without it the app has none; without an answer the user leaves it be. */
  readonly onAsk?: (params: any) => Answer | undefined;
}

/** An app that runs `hrmk mcp`, for as long as `use` takes. */
const withApp = async (
  { args = ["--home", home], env = {}, onAsk }: Options,
  use: (call: (tool: string, input?: unknown) => Promise<any>) => Promise<void>,
) => {
  const { [CLI_ENV.url]: _url, [CLI_ENV.token]: _token, HRMK_APP: _app, ...outside } = process.env;
  const child = Bun.spawn([process.execPath, main, "mcp", ...args], {
    cwd: dir,
    env: { ...outside, ...env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  const waiting = new Map<number, (message: any) => void>();
  const send = (message: object) => {
    void child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    void child.stdin.flush();
  };
  void (async () => {
    let rest = "";
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + chunk).split("\n");
      rest = lines.pop()!;
      for (const message of lines.map((line) => JSON.parse(line))) {
        if (message.method === "elicitation/create") {
          const result = onAsk?.(message.params);
          if (result !== undefined) send({ id: message.id, result });
        } else if (message.method === undefined) {
          waiting.get(message.id)?.(message);
        }
      }
    }
  })();
  let id = 0;
  const request = (method: string, params: object) =>
    new Promise<any>((resolve) => {
      waiting.set(++id, resolve);
      send({ id, method, params });
    });
  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: onAsk === undefined ? {} : { elicitation: {} },
    clientInfo: { name: "some-app", version: "1" },
  });
  send({ method: "notifications/initialized" });
  await use(async (name, input = {}) => (await request("tools/call", { name, arguments: input })).result);
  void child.stdin.end();
  expect(await child.exited).toBe(0);
};

test("a thread is started in the repository, or in a worktree of its own, with a link to it", () =>
  withApp({ args: ["--home", home, "--app", "codex"] }, async (call) => {
    const started = await call("start_thread", { key: "k1", repository: "app", prompt: "Fix it", model: "haiku" });
    expect(started.structuredContent).toMatchObject({ thread: "t1", branch: null, link: "hiramake://thread/t1" });
    const apart = await call("start_thread", { key: "k2", repository: "app", prompt: "Fix it", new_worktree: true });
    expect(apart.structuredContent).toMatchObject({ thread: "t2", path: "/wt/fox", branch: "fox" });
    const from = { app: "codex", token: "Bearer apps-token" };
    expect(asked).toEqual([
      { ...from, what: "POST /cli/threads", body: { key: "k1", path: "app", text: "Fix it", model: "haiku" } },
      { ...from, what: "POST /cli/worktrees", body: { key: "k2", repository: "app", thread: { text: "Fix it" } } },
    ]);
    const wrong = await call("start_thread", { key: "k3", repository: "app", prompt: "Fix it", branch: "mine" });
    expect(wrong).toMatchObject({ isError: true });
    const failed = await call("send_message", { thread: "nope", text: "hi" });
    expect(failed).toMatchObject({ isError: true, content: [{ text: "Thread not found: nope" }] });
  }));

test("the threads of all repositories come with the last active first, and what an agent does only when asked for", () =>
  withApp({}, async (call) => {
    const { threads } = (await call("list_threads")).structuredContent;
    expect(threads.map(({ id, repository }: any) => [id, repository])).toEqual([
      ["t1", "app"],
      ["t0", "site"],
    ]);
    expect((await call("list_threads", { repository: "app", last: 1 })).structuredContent.threads).toHaveLength(1);
    expect((await call("read_thread", { thread: "t1" })).structuredContent.activity).toBeNull();
    const read = await call("read_thread", { thread: "t1", activity: true });
    expect(read.structuredContent).toMatchObject({
      thread: { link: "hiramake://thread/t1" },
      activity: { steps: [{ tool: "Bash", target: "bun test", status: "running" }], omitted: 0 },
    });
    await call("send_message", { thread: "t1", text: "Not that file", steer: true });
    expect(asked.map(({ what }) => what)).toEqual([
      "GET /cli/threads",
      "GET /cli/threads?repository=app",
      "GET /cli/threads/t1/messages?last=10",
      "GET /cli/threads/t1/messages?last=10&activity=true",
      "POST /cli/threads/t1/messages",
    ]);
    expect(asked.at(-1)!.body).toEqual({ text: "Not that file", steer: true });
  }));

test("a git action goes to a thread or a new one in a repository, and never to both", () =>
  withApp({}, async (call) => {
    const sent = await call("run_git_action", { key: "k1", action: "commit", thread: "t1" });
    expect(sent.structuredContent).toMatchObject({ thread: "t1", path: "/code/app", link: "hiramake://thread/t1" });
    await call("run_git_action", { key: "k2", action: "commitAndPush", repository: "app", model: "haiku" });
    expect(asked.map(({ what, body }) => [what, body])).toEqual([
      ["POST /cli/git-actions", { key: "k1", action: "commit", target: { _tag: "Thread", threadId: "t1" } }],
      [
        "POST /cli/git-actions",
        { key: "k2", action: "commitAndPush", target: { _tag: "NewThread", path: "app", model: "haiku" } },
      ],
    ]);
    for (const where of [{}, { thread: "t1", repository: "app" }, { thread: "t1", model: "haiku" }]) {
      expect(await call("run_git_action", { key: "k3", action: "commit", ...where })).toMatchObject({ isError: true });
    }
    expect(asked).toHaveLength(2);
  }));

test("the wait for a thread tells its last words, or what it asks, which the agent may answer", () =>
  withApp({}, async (call) => {
    expect((await call("wait_thread", { thread: "t1" })).structuredContent).toMatchObject({
      state: "completed",
      reply: "Fixed",
    });
    // By the name that the app gives itself.
    expect(asked[0]).toMatchObject({ app: "some-app", what: "GET /cli/threads/t1/progress?seconds=30" });
    progress = question;
    expect((await call("wait_thread", { thread: "t1", seconds: 0 })).structuredContent).toMatchObject({
      state: "question",
      questions: [{ request: "q1", questions: [{ question: "Which?" }] }],
    });
    await call("answer_question", { thread: "t1", request: "q1", answers: [{ question: "Which?", answer: "This" }] });
    expect(asked.at(-1)).toMatchObject({
      what: "POST /cli/threads/t1/questions/q1",
      body: { answers: { "Which?": "This" } },
    });
  }));

test("the wait tells of a message that could not be sent, and not the reply to the one before", () =>
  withApp({}, async (call) => {
    progress = { ...done, thread: { ...thread, queuedMessages: 1 }, unsent: "Not logged in" };
    const { structuredContent } = await call("wait_thread", { thread: "t1" });
    expect(structuredContent).toMatchObject({
      state: "unsent",
      reply: null,
      error: "Not logged in",
      link: "hiramake://thread/t1",
    });
    expect(structuredContent.next).toContain("hiramake://thread/t1");
  }));

test("the user is asked for approval in the app they are in, and the wait goes on with what they decide", async () => {
  const answers: ReadonlyArray<readonly [Answer, string]> = [
    [{ action: "accept", content: { decision: "Yes" } }, "allow"],
    [{ action: "accept", content: { decision: "No" } }, "deny"],
    [{ action: "decline" }, "deny"],
  ];
  for (const [answer, decision] of answers) {
    progress = approval;
    asked.splice(0);
    const forms: Array<any> = [];
    const onAsk = (params: any) => (forms.push(params), answer);
    await withApp({ onAsk }, async (call) => {
      expect((await call("wait_thread", { thread: "t1" })).structuredContent.state).toBe("completed");
    });
    expect(forms).toMatchObject([
      { message: "May it?", requestedSchema: { properties: { decision: { title: "Answer", enum: ["Yes", "No"] } } } },
    ]);
    expect(asked.filter(({ what }) => what.includes("/approvals/"))).toMatchObject([
      { what: "POST /cli/threads/t1/approvals/r1", body: { decision } },
    ]);
  }
});

test("an approval that the user does not give here waits in hiramake, and no agent can give it", async () => {
  progress = approval;
  const waits = { state: "approval", link: "hiramake://thread/t1" };
  const isApproved = () => asked.some(({ what }) => what.includes("/approvals/"));
  await withApp({}, async (call) => {
    expect((await call("wait_thread", { thread: "t1" })).structuredContent).toMatchObject(waits);
  });
  for (const answer of [{ action: "cancel" }, { action: "accept", content: {} }]) {
    await withApp({ onAsk: () => answer }, async (call) => {
      expect((await call("wait_thread", { thread: "t1" })).structuredContent).toMatchObject(waits);
    });
  }
  expect(isApproved()).toBe(false);
  // The user decides in hiramake while the app still asks.
  const onAsk = () => {
    progress = done;
    return undefined;
  };
  await withApp({ onAsk }, async (call) => {
    expect((await call("wait_thread", { thread: "t1" })).structuredContent.state).toBe("completed");
  });
  expect(isApproved()).toBe(false);
});

test("what the user has to fill in is not asked for here, but waits in hiramake", async () => {
  progress = { ...approval, requests: [{ _tag: "Form", id: "f1" }] };
  const forms: Array<unknown> = [];
  await withApp({ onAsk: (params) => (forms.push(params), { action: "accept" }) }, async (call) => {
    const { structuredContent } = await call("wait_thread", { thread: "t1" });
    expect(structuredContent).toMatchObject({ state: "approval", questions: [], link: "hiramake://thread/t1" });
    expect(structuredContent.next).toContain("only the user");
  });
  expect(forms).toEqual([]);
});

test("without a server it says so, as in a thread of hiramake, whose agent has hrmk itself", async () => {
  const gone = join(dir, "gone");
  mkdirSync(gone);
  writeFileSync(join(gone, MCP_ACCESS_FILE), JSON.stringify({ url: "http://127.0.0.1:9", token: "x", scheme: "x" }));
  for (const args of [
    ["--home", join(dir, "nowhere")],
    ["--home", gone],
  ]) {
    await withApp({ args }, async (call) => {
      expect(await call("list_repositories")).toMatchObject({
        isError: true,
        content: [{ text: "hiramake is not running. Ask the user to open it" }],
      });
    });
  }
  await withApp({ env: { [CLI_ENV.url]: url, [CLI_ENV.token]: "of-a-thread" } }, async (call) => {
    expect((await call("list_repositories")).content[0].text).toContain("inside a hiramake thread");
  });
  // In a terminal of hiramake it is the user who runs the other app.
  await withApp({ env: { [CLI_ENV.url]: url, [CLI_ENV.token]: "of-a-terminal" } }, async (call) => {
    expect((await call("list_repositories")).structuredContent).toEqual({ repositories: [] });
  });
});
