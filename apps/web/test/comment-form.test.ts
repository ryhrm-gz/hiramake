import { expect, test } from "bun:test";
import { defaultSettings } from "@hiramake/protocol";
import { ComposerAction, type CommentFormState } from "@hiramake/protocol/window";
import { Effect, Layer, Queue, Stream } from "effect";
import { Mount } from "effect/ui";
import { HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { ShowCommentForm } from "../src/components/comment/lib/ShowCommentForm";
import { NewThreadPanelNoDeps } from "../src/components/thread/NewThreadPanel";
import { ThreadPanelNoDeps } from "../src/components/thread/ThreadPanel";
import { startThreadLayer, threadCommandsLayer } from "../src/fixtures/commands";
import { gitLayer, makeGitStatus } from "../src/fixtures/git";
import { liveThreadsLayer } from "../src/fixtures/live";
import { claudeProps, FIXTURE_CWD, makeThread } from "../src/fixtures/workspace";
import { act, typed } from "./composer";
import { setGlobal } from "./globals";

/** Has the app show a form for the composer of the tab `composer`, which `follow` changes. */
const showForm = Effect.fnUntraced(function* (composer: string) {
  const shown: Array<CommentFormState> = [];
  const postMessage = (message: string) => {
    const { part, state } = JSON.parse(message);
    if (part === "CommentForm" && state !== null) shown.push(state);
  };
  setGlobal("webkit", { messageHandlers: { frame: { postMessage } } });
  setGlobal("requestAnimationFrame", () => 0);
  setGlobal("cancelAnimationFrame", () => {});
  const end = { x: 1, y: 2, width: 0, height: 20 };
  const args = (composer: string) => ({ id: "c1", passage: "It works.", composer });
  const composers = yield* Queue.unbounded<string>();
  yield* Mount.run(ShowCommentForm, {
    node: { getBoundingClientRect: () => end } as HTMLElement,
    args: args(composer),
    changes: Stream.fromQueue(composers).pipe(Stream.map(args)),
    send: () => Effect.void,
  }).pipe(Effect.forkScoped);
  /** Waits until the app shows it so. */
  const expectCanSend = Effect.fnUntraced(function* (canSend: boolean) {
    for (let waited = 0; waited < 2000 && shown.at(-1)?.canSend !== canSend; waited += 10) {
      yield* Effect.sleep("10 millis");
    }
    expect(shown.at(-1)).toEqual({ passage: "It works.", end, canSend });
  });
  return { expectCanSend, follow: (composer: string) => Queue.offer(composers, composer) };
});

/** What the user does in the composer of the tab `id`, which the host takes in with its next step. */
const does = (id: string, action: ComposerAction) => Effect.andThen(act(id, action), TestHost.settle);

test("a comment can be sent only while nothing is in the composer of the tab it is for", async () => {
  await Effect.gen(function* () {
    yield* HtmlPlay.make(ThreadPanelNoDeps, { thread: makeThread(), connected: true, ...claudeProps });
    yield* HtmlPlay.make(NewThreadPanelNoDeps, {
      id: "new-1",
      cwd: FIXTURE_CWD,
      connected: true,
      agentsSettings: defaultSettings.agents,
    });
    const { expectCanSend, follow } = yield* showForm("t1");
    yield* expectCanSend(true);
    yield* does("t1", typed("hello"));
    yield* expectCanSend(false);
    // Nothing to send.
    yield* does("t1", typed(" \n", 2));
    yield* expectCanSend(true);

    yield* does("new-1", ComposerAction.AddedFile({ key: "k1", name: "shot.png" }));
    yield* expectCanSend(true);
    // The user shows another tab beside the diff.
    yield* follow("new-1");
    yield* expectCanSend(false);
    yield* does("new-1", ComposerAction.RemovedFile({ key: "k1" }));
    yield* expectCanSend(true);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(
        threadCommandsLayer,
        startThreadLayer,
        liveThreadsLayer(() => []),
        gitLayer({ status: makeGitStatus(FIXTURE_CWD) }),
      ).pipe(Layer.provideMerge(TestHost.layer())),
    ),
    Effect.runPromise,
  );
});
