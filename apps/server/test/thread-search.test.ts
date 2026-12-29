import { expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import type { AppEvent } from "@hiramake/protocol";
import { textForAgent } from "../src/providers/ProviderAdapter";
import { searchThreads } from "../src/providers/threadSearch";
import * as Database from "../src/store/Database";
import { EventStore } from "../src/store/EventStore";

const run = <A, E>(body: Effect.Effect<A, E, EventStore>) =>
  body.pipe(Effect.provide(EventStore.layer.pipe(Layer.provide(Database.layer(":memory:")))), Effect.runPromise);

/** The events of a thread in `/code/app`, or in the worktree given, that was asked `title`. */
const thread = (threadId: string, title: string, options: { worktreeId?: string; delegatedBy?: string } = {}) =>
  [
    { _tag: "ThreadStarted", threadId, repositoryId: "p-app", provider: "claude", cwd: "/code/app", ...options },
    { _tag: "TurnStarted", threadId, turnId: `turn-${threadId}`, text: title },
  ] satisfies ReadonlyArray<AppEvent>;

const reply = (threadId: string, text: string, parentToolUseId?: string): AppEvent => ({
  _tag: "MessageCompleted",
  threadId,
  turnId: `turn-${threadId}`,
  text,
  ...(parentToolUseId === undefined ? {} : { parentToolUseId }),
});

const events: ReadonlyArray<AppEvent> = [
  { _tag: "RepositoryAdded", repositoryId: "p-app", cwd: "/code/app", branch: "main" },
  { _tag: "WorktreeCreated", worktreeId: "w-old", repositoryId: "p-app", path: "/wt/old", branch: "feat/old" },
  ...thread("t-login", "Fix the login"),
  ...thread("t-old", "Try a new store", { worktreeId: "w-old" }),
  ...thread("t-quiet", "Say nothing yet"),
  ...thread("t-delegate", "Check the login", { delegatedBy: "t-login" }),
  reply("t-old", "It works"),
  reply("t-login", "Found it"),
  reply("t-login", "from a subagent", "tool-1"),
  { _tag: "TurnCompleted", threadId: "t-old", turnId: "turn-t-old", status: "completed" },
  { _tag: "WorktreeRemoved", worktreeId: "w-old" },
];

test("searchThreads finds threads by title, repository or branch, the last to reply first, and no delegates", () =>
  run(
    Effect.gen(function* () {
      const store = yield* EventStore;
      yield* Effect.forEach(events, store.append);
      const ids = (search: Parameters<typeof searchThreads>[1]) =>
        Effect.map(searchThreads(store, search), (threads) => threads.map(({ threadId }) => threadId));

      const [login, old, quiet] = yield* searchThreads(store, { query: "" });
      expect(login).toMatchObject({
        threadId: "t-login",
        title: "Fix the login",
        repository: "app",
        branch: "main",
        running: true,
        lastReply: { text: "Found it" },
      });
      expect(old).toMatchObject({ threadId: "t-old", branch: "feat/old", running: false });
      expect(quiet).toMatchObject({ threadId: "t-quiet", lastReply: null });

      expect(yield* ids({ query: "LOGIN" })).toEqual(["t-login"]);
      expect(yield* ids({ query: "feat/" })).toEqual(["t-old"]);
      expect(yield* ids({ query: "app", except: "t-login" })).toEqual(["t-old", "t-quiet"]);
      // Its worktree is gone, so it can be read and not written to.
      expect(yield* ids({ query: "", writable: true })).toEqual(["t-login", "t-quiet"]);
      yield* store.append({ _tag: "RepositoryRemoved", repositoryId: "p-app" });
      expect(yield* ids({ query: "" })).toEqual([]);
    }),
  ));

test("an agent is told how to read a thread that the user names, and that a forwarded reply is not the user's", () => {
  const sent = (text: string) => textForAgent({ text, files: [] });
  expect(sent("hello")).toBe("hello");

  const named = sent("Compare with @thread:t-1");
  expect(named).toStartWith("Compare with @thread:t-1\n\n<mentioned_threads>\n`@thread:t-1` in the message above");
  expect(named).toContain("hrmk thread read t-1 --last 5");
  expect(named).not.toContain("forwarded");

  const forwarded = sent("> @thread:t-2\n> Ask @model:claude/opus or see @thread:t-3\n\nIs this right?");
  expect(forwarded).toContain("hrmk thread read t-2 --last 5");
  expect(forwarded).toContain("The agent there wrote it, not the user.");
  // Only the user can allow the use of a model.
  expect(forwarded).not.toContain("<mentioned_models>");
  expect(forwarded).not.toContain("`@thread:t-3`");
});
