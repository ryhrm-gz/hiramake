import { expect, test } from "bun:test";
import { Effect, Stream } from "effect";
import { ConfirmRemoveRepository, CopyText } from "../src/services/Commands";
import { PullRequestsToOpen } from "../src/services/PullRequestsToOpen";
import { ThreadsToOpen } from "../src/services/ThreadsToOpen";
import { WindowInFront } from "../src/services/WindowInFront";
import { setGlobal } from "./globals";

test("confirming and copying use the browser's own dialog and clipboard", async () => {
  const copied: Array<string> = [];
  const asked: Array<string> = [];
  setGlobal("confirm", (text: string) => {
    asked.push(text);
    return true;
  });
  setGlobal("navigator", { clipboard: { writeText: async (text: string) => void copied.push(text) } });

  const confirm = ConfirmRemoveRepository.make({ name: "hiramake" }).effect.pipe(
    Effect.provide(ConfirmRemoveRepository.layer),
    Effect.runPromise,
  );
  expect(await confirm).toBe(true);
  expect(asked).toEqual([expect.stringMatching(/^Remove "hiramake" from the list\?\n\n/)]);

  const copy = CopyText.make({ text: "/repo" }).effect.pipe(Effect.provide(CopyText.layer));
  expect(await Effect.runPromise(copy)).toEqual({ text: "/repo" });
  expect(copied).toEqual(["/repo"]);

  const failure = { _tag: "CommandError", message: "Could not copy text" };
  setGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error("not allowed")) } });
  expect(await Effect.runPromise(Effect.flip(copy))).toMatchObject(failure);
  // Over plain HTTP, other than from this machine, a browser has no clipboard.
  setGlobal("navigator", {});
  expect(await Effect.runPromise(Effect.flip(copy))).toMatchObject(failure);
});

/** The page's root, whose attributes the app sets. */
const makeRoot = () => {
  const dataset: { openThread?: string; openPullRequest?: string; inFront?: string } = {};
  setGlobal("document", { documentElement: { dataset } });
  const root = { dataset, changed: () => {} };
  setGlobal(
    "MutationObserver",
    class {
      constructor(listener: () => void) {
        root.changed = listener;
      }
      observe() {}
      disconnect() {}
    },
  );
  return root;
};

test("the pull request that the app asks for is that of the worktree it names", async () => {
  const root = makeRoot();
  root.dataset.openPullRequest = "/wt/feat";
  const taken = PullRequestsToOpen.pipe(
    Effect.flatMap((paths) => paths.pipe(Stream.take(1), Stream.runCollect)),
    Effect.provide(PullRequestsToOpen.layer),
  );
  expect([...(await Effect.runPromise(taken))]).toEqual(["/wt/feat"]);
  expect(root.dataset).toEqual({});
});

test("a thread that the app asks for is opened once, also one from before the page was there", async () => {
  const root = makeRoot();
  root.dataset.openThread = "t1";
  const seen: Array<string> = [];
  await Effect.gen(function* () {
    const threads = yield* ThreadsToOpen;
    yield* threads.pipe(
      Stream.take(2),
      Stream.runForEach((threadId) =>
        Effect.sync(() => {
          seen.push(threadId);
          expect(root.dataset).toEqual({});
          // Taking it is a change too.
          root.changed();
          root.dataset.openThread = "t2";
          root.changed();
        }),
      ),
    );
  }).pipe(Effect.provide(ThreadsToOpen.layer), Effect.runPromise);
  expect(seen).toEqual(["t1", "t2"]);
});

test("the app tells whether its window is in front, also before the page asks", async () => {
  const root = makeRoot();
  root.dataset.inFront = "true";
  const told: Array<boolean> = [];
  await Effect.gen(function* () {
    const inFront = yield* WindowInFront;
    yield* inFront.pipe(
      Stream.take(2),
      Stream.runForEach((value) =>
        Effect.sync(() => {
          told.push(value);
          root.dataset.inFront = "false";
          root.changed();
        }),
      ),
    );
  }).pipe(Effect.provide(WindowInFront.layer), Effect.runPromise);
  expect(told).toEqual([true, false]);
});
