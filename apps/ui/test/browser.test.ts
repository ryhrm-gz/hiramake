import { expect, test } from "bun:test";
import { Effect, Stream } from "effect";
import { ConfirmRemoveProject, CopyText } from "../src/services/Commands";
import { OpenSettings, SendKeyChanges } from "../src/services/AppSettings";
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

test("the send key is what the app has set on the page, also when it changes", async () => {
  const dataset: { sendKey?: string } = {};
  setGlobal("document", { documentElement: { dataset } });
  let changed = () => {};
  let watched = false;
  setGlobal(
    "MutationObserver",
    class {
      constructor(listener: () => void) {
        changed = listener;
      }
      observe() {
        watched = true;
      }
      disconnect() {
        watched = false;
      }
    },
  );
  const set = (sendKey: string) => {
    dataset.sendKey = sendKey;
    changed();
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
  expect(watched).toBe(false);
});

test("the settings are the app's to open", async () => {
  const opened: Array<string> = [];
  setGlobal("window", { open: (url: string) => opened.push(url) });
  await OpenSettings.make().effect.pipe(Effect.provide(OpenSettings.layer), Effect.runPromise);
  expect(opened).toEqual(["hiramake:settings"]);
});
