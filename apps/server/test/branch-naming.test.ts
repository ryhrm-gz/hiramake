import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { Effect, Fiber, Layer, Schedule, Stream } from "effect";
import { type AppEvent, type GitAction, hasInitialBranch, type StoredEvent, worktreeAt } from "@hiramake/protocol";
import { BranchNamingLive, firstPrompt, parseBranchName } from "../src/repositories/BranchNaming";
import { EventStore } from "../src/store/EventStore";
import { RepositoryService } from "../src/repositories/RepositoryService";
import { OngoingNaming } from "../src/providers/OngoingNaming";
import { ProviderService } from "../src/providers/ProviderService";
import { WorktreeNameGenerator, WorktreeService } from "../src/repositories/WorktreeService";
import { commit, git, initRepo } from "./repo";
import { testServices } from "./server";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-branch-naming-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let repos = 0;
const makeRepo = () => {
  const path = join(dir, `repo-${++repos}`);
  initRepo(path);
  commit(path, "init");
  return path;
};

interface NamingCall {
  readonly prompt: string;
  readonly cwd: string;
  readonly model: string | undefined;
  readonly effort: string | undefined;
}

/** A Claude whose threads never finish a turn, and which answers `generateText` with `answer`. */
const makeClaude = (answer: (call: number) => string) => {
  const calls: Array<NamingCall> = [];
  const queryFn = (({ prompt, options }: any) => {
    const gen = (async function* () {
      if (typeof prompt === "string") {
        calls.push({ prompt, cwd: options.cwd, model: options.model, effort: options.effort });
        yield { type: "result", subtype: "success", is_error: false, result: answer(calls.length) };
        return;
      }
      for await (const _ of prompt as AsyncIterable<SDKUserMessage>) {
        yield { type: "system", subtype: "init", model: "fake", permissionMode: "default", session_id: "s" };
      }
    })();
    return Object.assign(gen, {
      interrupt: async () => {},
      setPermissionMode: async () => {},
      close: () => void gen.return(undefined),
    });
  }) as unknown as typeof query;
  return { calls, queryFn };
};

const makeLive = (queryFn: typeof query, names?: ReadonlyArray<string>) => {
  const left = [...(names ?? [])];
  return BranchNamingLive.pipe(
    Layer.provideMerge(testServices({ query: queryFn, worktreeRoot: join(dir, "worktrees") })),
    Layer.provide(
      names === undefined
        ? Layer.empty
        : Layer.succeed(WorktreeNameGenerator, { generate: Effect.sync(() => left.shift() ?? "exhausted") }),
    ),
  );
};

const addWorktree = Effect.fnUntraced(function* (repo: string) {
  yield* (yield* RepositoryService).addRepository(repo);
  return yield* (yield* WorktreeService).createWorktree(repo);
});

/** The only worktree, once its branch is no longer the one it was created with. */
const branchRenamed = Effect.gen(function* () {
  const store = yield* EventStore;
  return yield* store.stream.pipe(
    Stream.mapEffect(() => store.workspace),
    Stream.flatMap(({ worktrees }) => Stream.fromIterable(worktrees.values())),
    Stream.filter((worktree) => !hasInitialBranch(worktree)),
    Stream.runHead,
    Effect.flatMap(Effect.fromOption),
    Effect.timeout("10 seconds"),
  );
});

test("a new worktree's folder and branch share a name of two words and six characters", async () => {
  const repo = makeRepo();
  await Effect.gen(function* () {
    const { path, branch } = yield* addWorktree(repo);
    expect(branch).toMatch(/^[a-z]+-[a-z]+-[a-z0-9]{6}$/);
    expect(basename(path)).toBe(branch);
    expect(hasInitialBranch({ path, branch })).toBe(true);
  }).pipe(Effect.scoped, Effect.provide(makeLive(makeClaude(() => "").queryFn)), Effect.runPromise);
});

test("the first prompt names the branch while its turn still runs, and the folder keeps its name", async () => {
  const repo = makeRepo();
  const { calls, queryFn } = makeClaude(() => "feat/export-csv");
  await Effect.gen(function* () {
    const providers = yield* ProviderService;
    const { path } = yield* addWorktree(repo);
    const named = yield* (yield* OngoingNaming).updates.pipe(
      Stream.map(({ worktreeIds }) => worktreeIds),
      Stream.drop(1),
      Stream.take(2),
      Stream.runCollect,
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* providers.startThread({
      provider: "claude",
      cwd: path,
      model: "opus",
      effort: "high",
      initialMessage: { text: "CSV で書き出せるようにして", attachmentIds: [] },
    });
    const { worktreeId } = (yield* (yield* EventStore).workspace).worktrees.values().next().value!;
    expect(yield* branchRenamed).toMatchObject({
      path,
      branch: "hiramake/feat/export-csv",
    });
    expect(yield* Fiber.join(named)).toEqual([[worktreeId], []]);
    expect(git(path, "branch", "--show-current")).toBe("hiramake/feat/export-csv");
    expect(basename(path)).toBe("wt-first");
    expect(git(repo, "branch", "--list", "wt-first")).toBe("");
    // With nothing chosen in the settings, the thread's own model does it.
    expect(calls).toEqual([
      {
        prompt: expect.stringContaining("CSV で書き出せるようにして"),
        cwd: path,
        model: "opus",
        effort: "high",
      },
    ]);

    // Removing the worktree later deletes the renamed branch.
    yield* (yield* WorktreeService).removeWorktree(path);
    expect(git(repo, "branch", "--format=%(refname:short)")).toBe("main");
  }).pipe(Effect.scoped, Effect.provide(makeLive(queryFn, ["wt-first"])), Effect.runPromise);
});

test("the model chosen in the settings names the branch, and a failure is tried again at the next prompt", async () => {
  const repo = makeRepo();
  const { calls, queryFn } = makeClaude((call) => (call === 1 ? "?" : "fix/login"));
  await Effect.gen(function* () {
    const store = yield* EventStore;
    const providers = yield* ProviderService;
    const { updateSettings } = yield* WorktreeService;
    const { settings } = yield* updateSettings({
      naming: { provider: "claude", model: " sonnet ", effort: "low" },
    });
    expect(settings.naming).toEqual({ provider: "claude", model: "sonnet", effort: "low" });
    const unsupported = updateSettings({ naming: { provider: "antigravity", model: null, effort: "max" } });
    expect((yield* Effect.flip(unsupported)).message).toContain("max");

    const { path } = yield* addWorktree(repo);
    const { threadId } = yield* providers.startThread({
      provider: "claude",
      cwd: path,
      model: "opus",
      initialMessage: { text: "最初の依頼", attachmentIds: [] },
    });
    yield* Effect.suspend(() => (calls.length === 1 ? Effect.void : Effect.fail("waiting"))).pipe(
      Effect.retry({ times: 1000, schedule: Schedule.spaced("10 millis") }),
    );
    yield* Effect.sleep("50 millis");
    expect(worktreeAt(yield* store.workspace, path)?.branch).toBe("wt-retry");

    yield* store.append({ _tag: "TurnStarted", threadId, turnId: "t2", text: "次の依頼" });
    expect((yield* branchRenamed).branch).toBe("hiramake/fix/login");
    expect(calls.map(({ model, effort }) => [model, effort])).toEqual([
      ["sonnet", "low"],
      ["sonnet", "low"],
    ]);
    expect(calls[1]?.prompt).toContain("最初の依頼");
    expect(calls[1]?.prompt).not.toContain("次の依頼");

    const cleared = yield* updateSettings({ naming: null });
    expect(cleared.settings.naming).toBeNull();
  }).pipe(Effect.scoped, Effect.provide(makeLive(queryFn, ["wt-retry"])), Effect.runPromise);
});

test("the prefix of the settings is put before the name, and has to make a branch name", async () => {
  const repo = makeRepo();
  const { queryFn } = makeClaude(() => "feat/export-csv");
  await Effect.gen(function* () {
    const { updateSettings } = yield* WorktreeService;
    const { startThread } = yield* ProviderService;
    for (const branchPrefix of ["my name/", "/me/", "-", "me//", "a..", "x.lock/"]) {
      expect((yield* Effect.flip(updateSettings({ branchPrefix }))).message).toContain(branchPrefix);
    }
    for (const branchPrefix of [" me/ ", "me"]) {
      expect((yield* updateSettings({ branchPrefix })).settings.branchPrefix).toBe("me/");
    }
    const { path, branch } = yield* addWorktree(repo);
    // Until there is something to name it after.
    expect(branch).toBe("wt-prefix");
    yield* startThread({ provider: "claude", cwd: path, initialMessage: { text: "CSV で書き出せるようにして" } });
    expect((yield* branchRenamed).branch).toBe("me/feat/export-csv");
    expect(git(path, "branch", "--show-current")).toBe("me/feat/export-csv");
    expect((yield* updateSettings({ branchPrefix: " " })).settings.branchPrefix).toBe("");
  }).pipe(Effect.scoped, Effect.provide(makeLive(queryFn, ["wt-prefix"])), Effect.runPromise);
});

test("a git action's prompt names no branch", async () => {
  const repo = makeRepo();
  const { calls, queryFn } = makeClaude(() => "feat/export-csv");
  await Effect.gen(function* () {
    const { startThread } = yield* ProviderService;
    const { path } = yield* addWorktree(repo);
    const start = (text: string, gitAction?: GitAction) =>
      startThread({ provider: "claude", cwd: path, initialMessage: { text, gitAction } });
    yield* start("変更をコミットしてください。", "commit");
    yield* start("CSV で書き出せるようにして");
    expect((yield* branchRenamed).branch).toBe("hiramake/feat/export-csv");
    expect(calls.length).toBe(1);
    expect(calls[0]?.prompt).toContain("CSV で書き出せるようにして");
  }).pipe(Effect.scoped, Effect.provide(makeLive(queryFn, ["wt-git-action"])), Effect.runPromise);
});

test("nameBranch avoids names that are taken, and leaves a branch that was renamed by hand", async () => {
  const repo = makeRepo();
  git(repo, "branch", "feat/login");
  git(repo, "branch", "docs");
  git(repo, "branch", "chore/deps");
  git(repo, "branch", "me/fix");
  await Effect.gen(function* () {
    const store = yield* EventStore;
    const { createWorktree, nameBranch } = yield* WorktreeService;
    const taken = yield* addWorktree(repo);
    const grouped = yield* createWorktree(repo);
    const group = yield* createWorktree(repo);
    const byHand = yield* createWorktree(repo);
    const switched = yield* createWorktree(repo);
    const nested = yield* createWorktree(repo);

    yield* nameBranch(taken.path, "feat/login");
    yield* nameBranch(grouped.path, "docs/readme");
    yield* nameBranch(group.path, "chore");
    git(byHand.path, "branch", "-m", "mine");
    yield* nameBranch(byHand.path, "feat/other");
    git(switched.path, "switch", "-q", "-c", "elsewhere");
    yield* nameBranch(switched.path, "feat/other");
    yield* nameBranch(nested.path, "me/fix/login");
    // Once it has a name, it keeps it.
    yield* nameBranch(taken.path, "feat/second");

    const { worktrees } = yield* store.workspace;
    expect([...worktrees.values()].map(({ branch }) => branch)).toEqual([
      "feat/login-2",
      "docs-readme",
      "chore-2",
      "mine",
      "wt-5",
      "me/fix-login",
    ]);
    expect(git(taken.path, "branch", "--show-current")).toBe("feat/login-2");
    expect(git(repo, "branch", "--list", "feat/other")).toBe("");
  }).pipe(
    Effect.scoped,
    Effect.provide(makeLive(makeClaude(() => "").queryFn, ["wt-1", "wt-2", "wt-3", "wt-4", "wt-5", "wt-6"])),
    Effect.runPromise,
  );
});

test("discardWorktree removes only a worktree nothing was done in, unless told to take merged ones", async () => {
  const repo = makeRepo();
  await Effect.gen(function* () {
    const { createWorktree, discardWorktree } = yield* WorktreeService;
    const unused = yield* addWorktree(repo);
    const withThread = yield* createWorktree(repo);
    const withFile = yield* createWorktree(repo);
    const withCommit = yield* createWorktree(repo);
    yield* (yield* ProviderService).startThread({ provider: "claude", cwd: withThread.path });
    writeFileSync(join(withFile.path, "note.txt"), "x");
    commit(withCommit.path, "work");
    const merged = yield* createWorktree(repo);
    yield* (yield* ProviderService).startThread({ provider: "claude", cwd: merged.path });
    commit(merged.path, "merged work");
    git(repo, "merge", "-q", merged.branch);

    yield* discardWorktree(unused.path);
    expect(existsSync(unused.path)).toBe(false);
    expect(git(repo, "branch", "--list", unused.branch)).toBe("");

    for (const [path, use] of [
      [withThread.path, "threads"],
      [withFile.path, "changes"],
      [withCommit.path, "changes"],
      // As the app asks for it when the last tab is closed.
      [merged.path, "threads"],
    ] as const) {
      expect(yield* Effect.flip(discardWorktree(path))).toMatchObject({ _tag: "WorktreeInUse", path, use });
      expect(existsSync(path)).toBe(true);
    }
    expect(yield* Effect.flip(discardWorktree(unused.path))).toMatchObject({ _tag: "WorktreeNotFound" });
    yield* discardWorktree(merged.path, { merged: true });
    expect(existsSync(merged.path)).toBe(false);
  }).pipe(
    Effect.scoped,
    Effect.provide(makeLive(makeClaude(() => "").queryFn, ["wt-1", "wt-2", "wt-3", "wt-4", "wt-5"])),
    Effect.runPromise,
  );
});

test("firstPrompt is the first message's text, or the names of its files", () => {
  const stored = (...events: ReadonlyArray<AppEvent>): ReadonlyArray<StoredEvent> =>
    events.map((event, i) => ({ seq: i + 1, at: "2026-01-01T00:00:00.000Z", event }));
  const turn = (text: string, files: ReadonlyArray<string> = []): AppEvent => ({
    _tag: "TurnStarted",
    threadId: "t",
    turnId: text,
    text,
    attachments: files.map((name) => ({ id: name, name, mimeType: "image/png", size: 1 })),
  });
  expect(firstPrompt([])).toBeNull();
  expect(firstPrompt(stored(turn("one"), turn("two")))).toBe("one");
  expect(firstPrompt(stored(turn("", ["a.png", "b.png"])))).toBe("a.png, b.png");
});

test.each([
  ["feat/export-csv", "feat/export-csv"],
  ["`Fix/Login Redirect`\n", "fix/login-redirect"],
  ["Here is the name:\n```\nchore/update-deps\n```", "chore/update-deps"],
  ["feat/ui/side-panel", "feat/ui-side-panel"],
  ["日本語だけ", null],
  ["", null],
  [`feat/${"x".repeat(80)}`, null],
])("parseBranchName(%p) is %p", (answer, name) => {
  expect(parseBranchName(answer)).toBe(name);
});
