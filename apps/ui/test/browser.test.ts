import { expect, test } from "bun:test";
import { Effect, Stream } from "effect";
import { ConfirmRemoveProject, CopyText } from "../src/services/Commands";
import { OpenSettings, SendKeyChanges } from "../src/services/AppSettings";
import { ThreadsToOpen } from "../src/services/ThreadsToOpen";
import type { SendKey } from "../src/state/SendKey";
import { setGlobal } from "./globals";

test("confirming and copying use the browser's own dialog and clipboard", async () => {
  const copied: Array<string> = [];
  const asked: Array<string> = [];
  setGlobal("confirm", (text: string) => {
    asked.push(text);
    return true;
  });
  setGlobal("navigator", { clipboard: { writeText: async (text: string) => void copied.push(text) } });

  const confirm = ConfirmRemoveProject.make({ name: "hiramake" }).effect.pipe(
    Effect.provide(ConfirmRemoveProject.layer),
    Effect.runPromise,
  );
  expect(await confirm).toBe(true);
  expect(asked).toEqual([expect.stringMatching(/^プロジェクト「hiramake」を削除しますか？\n\n/)]);

  const copy = CopyText.make({ text: "/repo" }).effect.pipe(Effect.provide(CopyText.layer));
  expect(await Effect.runPromise(copy)).toEqual({ text: "/repo" });
  expect(copied).toEqual(["/repo"]);

  const failure = { _tag: "CommandError", message: "テキストをコピーできませんでした" };
  setGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error("not allowed")) } });
  expect(await Effect.runPromise(Effect.flip(copy))).toMatchObject(failure);
  // Over plain HTTP, other than from this machine, a browser has no clipboard.
  setGlobal("navigator", {});
  expect(await Effect.runPromise(Effect.flip(copy))).toMatchObject(failure);
});

/** The page's root, whose attributes the app sets. */
const makeRoot = () => {
  const dataset: { sendKey?: string; openThread?: string } = {};
  setGlobal("document", { documentElement: { dataset } });
  const root = { dataset, changed: () => {}, watched: false };
  setGlobal(
    "MutationObserver",
    class {
      constructor(listener: () => void) {
        root.changed = listener;
      }
      observe() {
        root.watched = true;
      }
      disconnect() {
        root.watched = false;
      }
    },
  );
  return root;
};

test("the send key is what the app has set on the page, also when it changes", async () => {
  const root = makeRoot();
  const set = (sendKey: string) => {
    root.dataset.sendKey = sendKey;
    root.changed();
  };
  const seen: Array<SendKey> = [];
  await Effect.gen(function* () {
    const changes = yield* SendKeyChanges;
    // Without one, as in the workbench, it is the default.
    yield* changes.pipe(
      Stream.take(3),
      Stream.runForEach((sendKey) =>
        Effect.sync(() => {
          seen.push(sendKey);
          set(seen.length === 1 ? "enter" : "unknown");
        }),
      ),
    );
  }).pipe(Effect.provide(SendKeyChanges.layer), Effect.runPromise);
  expect(seen).toEqual(["mod-enter", "enter", "mod-enter"]);
  expect(root.watched).toBe(false);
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

test("the settings are the app's to open", async () => {
  const opened: Array<string> = [];
  setGlobal("window", { open: (url: string) => opened.push(url) });
  await OpenSettings.make().effect.pipe(Effect.provide(OpenSettings.layer), Effect.runPromise);
  expect(opened).toEqual(["hiramake:settings"]);
});
