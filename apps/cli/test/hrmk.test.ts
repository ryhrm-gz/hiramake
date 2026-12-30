import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLI_ENV } from "@hiramake/protocol/cli";
import { bundleHrmk } from "./bundle";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hrmk-")));
const main = await bundleHrmk(dir);

interface Asked {
  readonly token: string | null;
  readonly what: string;
  readonly body: unknown;
}
const asked: Array<Asked> = [];
let answer: { readonly status?: number; readonly body: unknown };

/** In the server's place: it notes what it is asked, and gives `answer`. */
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    const { pathname, search } = new URL(request.url);
    const text = await request.text();
    asked.push({
      token: request.headers.get("authorization"),
      what: `${request.method} ${pathname}${search}`,
      // What is left out is sent as null.
      body: text === "" ? null : JSON.parse(text, (_, value) => value ?? undefined),
    });
    return Response.json(answer.body, { status: answer.status ?? 200 });
  },
});
beforeEach(() => void asked.splice(0));
afterAll(async () => {
  await server.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

const inApp = { [CLI_ENV.url]: `http://127.0.0.1:${server.port}`, [CLI_ENV.token]: "callers-token" };

const hrmk = async (args: ReadonlyArray<string>, { env = inApp as Record<string, string>, stdin = "" } = {}) => {
  const { [CLI_ENV.url]: _url, [CLI_ENV.token]: _token, ...outside } = process.env;
  const child = Bun.spawn([process.execPath, main, ...args], {
    cwd: dir,
    env: { ...outside, ...env },
    stdin: new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { out: out.trimEnd(), err, code };
};

const created = { path: "/wt/calm-fox", branch: "calm-fox", baseBranch: "main", threadId: null };

test("the guides can be read anywhere, and the rest says where it works", async () => {
  const outside = { env: {} };
  const [overview, worktree, thread, status] = await Promise.all([
    hrmk(["instructions"], outside),
    hrmk(["instructions", "worktree"], outside),
    hrmk(["instructions", "thread"], outside),
    hrmk(["status"], outside),
  ]);
  expect(overview.out).toStartWith("# hrmk");
  expect(worktree.out).toStartWith("# Worktrees");
  expect(thread.out).toStartWith("# Threads");
  expect(status).toMatchObject({ code: 1, out: "" });
  expect(status.err).toContain("inside a hiramake thread or terminal");
});

test("a worktree is created with what was given, and shown as text or as JSON", async () => {
  answer = { body: created };
  const { out, code } = await hrmk(["worktree", "create", "--branch", "fix/login"]);
  expect(out).toBe("worktree: /wt/calm-fox\nbranch: calm-fox\nbase: main");
  expect(code).toBe(0);
  expect(asked).toEqual([
    { token: "Bearer callers-token", what: "POST /cli/worktrees", body: { branch: "fix/login" } },
  ]);
  expect(JSON.parse((await hrmk(["worktree", "create", "--title", "Login", "--json"])).out)).toEqual(created);
  expect(asked[1]!.body).toEqual({ title: "Login" });
});

test("the list of worktrees marks those whose work is merged", async () => {
  const worktree = {
    path: "/wt/a",
    branch: "a",
    repository: "app",
    main: false,
    setup: null,
    threads: 1,
    merged: true,
  };
  const main = { ...worktree, path: "/code/app", branch: "main", main: true, threads: 0, merged: false };
  answer = { body: { worktrees: [main, worktree] } };
  expect((await hrmk(["worktree", "list"])).out).toBe(
    "worktree: /code/app (main worktree)\nbranch: main\nthreads: 0\n\nworktree: /wt/a\nbranch: a\nthreads: 1\nmerged: yes",
  );
});

test("a prompt comes from the option, a file or stdin, as it was written", async () => {
  answer = { body: created };
  const text = 'Fix `login`: $HOME stays\n\n- and "this"\n';
  writeFileSync(join(dir, "task.md"), text);
  await hrmk(["worktree", "create", "--from-file", "task.md", "--provider", "claude", "--effort", "high"]);
  await hrmk(["worktree", "create", "--prompt", "-", "--repo", "../other"], { stdin: text });
  await hrmk(["worktree", "create", "--prompt", "do it", "--repo", "hiramake"]);
  expect(asked.map(({ body }) => body)).toEqual([
    { thread: { text, provider: "claude", effort: "high" } },
    // The server does not know where the command ran.
    { repository: join(dir, "../other"), thread: { text } },
    { repository: "hiramake", thread: { text: "do it" } },
  ]);
});

test("a command that can't be meant asks the server for nothing", async () => {
  mkdirSync(join(dir, "folder"), { recursive: true });
  const results = await Promise.all([
    hrmk(["worktree", "create", "--prompt", "a", "--from-file", "b"]),
    hrmk(["worktree", "create", "--model", "opus"]),
    hrmk(["worktree", "create", "--title", " "]),
    hrmk(["thread", "start"]),
    hrmk(["thread", "start", "--prompt", " "]),
    hrmk(["thread", "start", "--from-file", "folder"]),
    hrmk(["thread", "send", "t1", "-"]),
    hrmk(["thread", "read", "t1", "--last", "0"]),
    hrmk(["thread", "start", "--prompt", "a", "--provider", "codex"]),
    hrmk(["worktree", "remove", "x"]),
    hrmk(["usage", "stop-at"]),
    hrmk(["usage", "stop-at", "0"]),
    hrmk(["usage", "stop-at", "--weekly", "100"]),
  ]);
  expect(results.map(({ code }) => code)).toEqual(results.map(() => 1));
  expect(results.every(({ err }) => err !== "")).toBe(true);
  expect(results[0]!.err).toContain("Cannot specify both --prompt and --from-file");
  expect(asked).toEqual([]);
});

test("why the server refused, or that it is gone, goes to stderr", async () => {
  answer = {
    status: 422,
    body: { _tag: "CommandFailed", message: "Cannot remove a worktree that has threads: /wt/a" },
  };
  const refused = await hrmk(["worktree", "discard", "/wt/a", "--json"]);
  expect(refused).toMatchObject({ code: 1, out: "" });
  expect(refused.err).toContain("Cannot remove a worktree that has threads: /wt/a");
  expect(refused.err).not.toContain("callers-token");

  answer = { status: 401, body: { _tag: "CallerUnknown", message: "Reopen the thread or terminal" } };
  expect((await hrmk(["status"])).err).toContain("Reopen the thread or terminal");

  const gone = await hrmk(["status"], { env: { ...inApp, [CLI_ENV.url]: "http://127.0.0.1:1" } });
  expect(gone.code).toBe(1);
  expect(gone.err).toContain("Cannot connect to hiramake");
  expect(gone.err).not.toContain("callers-token");
});

test("a thread is read with who said what", async () => {
  const at = "2026-12-27T00:00:00.000Z";
  const thread = {
    id: "t1",
    title: "Export",
    repository: "app",
    project: "Site",
    provider: "claude",
    model: null,
    status: "waiting",
    path: "/wt/a",
    queuedMessages: 1,
    lastActiveAt: at,
  };
  answer = {
    body: {
      thread,
      messages: [
        { from: "user", fromThread: "t0", fromApp: null, text: "Do it", at },
        { from: "agent", fromThread: null, fromApp: null, text: "Done", at },
      ],
      activity: null,
    },
  };
  const { out } = await hrmk(["thread", "read", "t1", "--last", "2"]);
  expect(asked[0]!.what).toBe("GET /cli/threads/t1/messages?last=2");
  expect(out).toBe(
    [
      "thread: t1\ntitle: Export\nproject: Site\nstatus: waiting\nagent: claude\npath: /wt/a\nqueued: 1",
      `--- agent of thread t0 (${at})\nDo it`,
      `--- agent (${at})\nDone`,
    ].join("\n\n"),
  );
});

test("a terminal is shown with what runs in it, and what is on it below", async () => {
  const shell = {
    name: "terminal-1",
    run: null,
    status: "running",
    exitCode: null,
    text: "$ ls\n  a.ts",
    hasEarlier: true,
  };
  answer = { body: shell };
  expect((await hrmk(["terminal", "read", "terminal-1", "--last", "2"])).out).toBe(
    "terminal: terminal-1\n\nThere is more above this. A higher --last shows it.\n\n---\n$ ls\n  a.ts",
  );
  expect(asked[0]!.what).toBe("GET /cli/terminals/terminal-1/output?last=2");
  answer = {
    body: { ...shell, name: "run-d1", run: "dev", status: "exited", exitCode: 1, text: "", hasEarlier: false },
  };
  expect((await hrmk(["terminal", "read", "run-d1"])).out).toBe(
    "terminal: run-d1\ncommand: dev\nstatus: exited with 1\n\nNothing is on it yet",
  );
});

test("work is handed to a model by its name or as the user mentioned it", async () => {
  answer = { body: { threadId: "t2", worktree: null } };
  const delegate = (to: string, ...more: ReadonlyArray<string>) =>
    hrmk(["thread", "delegate", "--to", to, "--title", "UI copy", "--prompt", "check", ...more]);
  expect((await delegate("antigravity/gemini-4-neon")).out).toStartWith("thread: t2\nIts report comes");
  await delegate("@model:antigravity/gemini-4-neon");
  const to = { provider: "antigravity", model: "gemini-4-neon" };
  const body = { to, title: "UI copy", text: "check", worktree: false };
  const sent = { token: "Bearer callers-token", what: "POST /cli/delegates", body };
  expect(asked.splice(0)).toEqual([sent, sent]);

  answer = { body: { threadId: "t3", worktree: { path: "/wt/calm-fox", branch: "calm-fox" } } };
  expect((await delegate("antigravity/gemini-4-neon", "--worktree")).out).toStartWith(
    "thread: t3\nworktree: /wt/calm-fox\nbranch: calm-fox\nIts report comes",
  );
  expect(asked.splice(0)).toEqual([{ ...sent, body: { ...body, worktree: true } }]);

  const wrongModels = ["gemini-4-neon", "codex/gpt", "claude/"];
  const [wrongResults, blankTitle, missingPrompt] = await Promise.all([
    Promise.all(wrongModels.map((wrong) => delegate(wrong))),
    hrmk(["thread", "delegate", "--to", "claude/opus", "--title", " ", "--prompt", "a"]),
    hrmk(["thread", "delegate", "--to", "claude/opus", "--title", "a"]),
  ]);
  for (const [i, wrong] of wrongModels.entries()) {
    expect(wrongResults[i]!.err).toContain(`Not a model: ${wrong}`);
  }
  expect(blankTitle.code).toBe(1);
  expect(missingPrompt.code).toBe(1);
  expect(asked).toEqual([]);
});

test("the work of a thread is stopped, and it says if there was none", async () => {
  answer = { body: { stopped: true } };
  expect((await hrmk(["thread", "stop", "t2"])).out).toStartWith("stopped\nNo report comes from it.");
  expect(asked.splice(0)).toEqual([{ token: "Bearer callers-token", what: "POST /cli/threads/t2/stop", body: null }]);
  answer = { body: { stopped: false } };
  expect((await hrmk(["thread", "stop", "t2"])).out).toBe("It was not at work, so there was nothing to stop.");
  expect((await hrmk(["thread", "stop", "t2", "--json"])).out).toBe('{\n  "stopped": false\n}');
});

test("what is left of the plan is shown, and where the thread stops is set for one limit or both", async () => {
  const stop = { lines: [{ window: "fiveHour", remaining: 10 }], resume: true, reached: null };
  answer = {
    body: {
      agents: [
        {
          provider: "claude",
          windows: [
            { kind: "fiveHour", models: null, usedPercent: 60, resetsAt: "2026-12-24T10:50:00.000Z" },
            { kind: "weekly", models: "Opus", usedPercent: 5, resetsAt: null },
          ],
          error: null,
        },
      ],
      stop,
    },
  };
  const { out } = await hrmk(["usage"]);
  expect(out).toBe(
    [
      "agent: claude",
      "5-hour: 40% left, starts over at 2026-12-24T10:50:00.000Z",
      "weekly (Opus): 95% left",
      "",
      "this thread stops at: 10% left of 5-hour",
      "It goes on by itself once that limit starts over.",
    ].join("\n"),
  );
  await hrmk(["usage", "--provider", "antigravity"]);
  await hrmk(["usage", "stop-at", "10", "--resume"]);
  await hrmk(["usage", "stop-at", "--weekly", "20"]);
  await hrmk(["usage", "stop-at", "10", "--weekly", "20"]);
  await hrmk(["usage", "clear"]);
  const [five, week] = [
    { window: "fiveHour", remaining: 10 },
    { window: "weekly", remaining: 20 },
  ];
  expect(asked.map(({ what, body }) => [what, body])).toEqual([
    ["GET /cli/usage", null],
    ["GET /cli/usage?provider=antigravity", null],
    ["PUT /cli/usage/stop", { lines: [five], resume: true }],
    ["PUT /cli/usage/stop", { lines: [week], resume: false }],
    ["PUT /cli/usage/stop", { lines: [five, week], resume: false }],
    ["DELETE /cli/usage/stop", null],
  ]);
});

test("a project is found by its name, and shown with how its threads stand", async () => {
  const project = {
    name: "Site",
    goal: "Better pages",
    paused: false,
    repositories: ["app", "docs"],
    lead: "t0",
    threads: [
      { id: "t1", title: "Header", status: "review", repository: "app" },
      { id: null, title: "Footer", status: "proposed", repository: "docs" },
    ],
  };
  answer = { body: { projects: [project, { ...project, name: "Old", goal: "", paused: true, threads: [] }] } };
  const [listed, shown, json, missing] = await Promise.all([
    hrmk(["project", "list"]),
    hrmk(["project", "show", "site"]),
    hrmk(["project", "show", "Site", "--json"]),
    hrmk(["project", "show", "Other"]),
  ]);
  const site = "project: Site\ngoal: Better pages\nrepositories: app, docs\nlead: thread t0";
  expect(listed.out).toBe(
    `${site}\nthreads: 2\n\nproject: Old\nstatus: paused\nrepositories: app, docs\nlead: thread t0\nthreads: 0`,
  );
  expect(shown.out).toBe(
    `${site}\n\nthread: t1\ntitle: Header\nstatus: ready for review\nrepository: app\n\ntitle: Footer\nstatus: proposed\nrepository: docs`,
  );
  expect(JSON.parse(json.out)).toEqual(project);
  expect(missing).toMatchObject({ code: 1, out: "" });
  expect(missing.err).toContain("Project not found: Other");
});
