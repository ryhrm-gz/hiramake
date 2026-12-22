import { describe, expect, test } from "bun:test";
import { Deferred, Effect, Layer, type Scope } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { FileDrop, FileDropEvents } from "effect/ui/kit";
import { TestHost } from "effect/ui/testing";
import type { Attachment, MessageInput } from "@hiramake/protocol";
import { MAX_ATTACHMENT_BYTES } from "@hiramake/protocol";
import { ThreadComposerEvents, ThreadComposerNoDeps } from "../src/renderer/components/thread/Composer";
import {
  addFiles,
  clearItems,
  messageToSend,
  noAttachments,
  pastedFiles,
  removeItem,
  setUploaded,
} from "../src/renderer/components/thread/lib/draftAttachments";
import { NewThreadPanelEvents, NewThreadPanelNoDeps } from "../src/renderer/components/thread/NewThreadPanel";
import { TimelineItemView } from "../src/renderer/components/thread/Timeline";
import {
  attachmentsFailingLayer,
  attachmentsLayer,
  sampleImage,
  sampleLog,
} from "../src/renderer/fixtures/attachments";
import { startThreadLayer, threadCommandsLayer } from "../src/renderer/fixtures/commands";
import { userMessage } from "../src/renderer/fixtures/workspace";
import { UploadAttachment } from "../src/renderer/services/Attachments";
import { CommandError, SendTurn, StartThread } from "../src/renderer/services/Commands";

const file = (name: string, type = "") => new File(["x"], name, { type });
const uploaded = (name: string): Attachment => ({ id: `id-${name}`, name, mimeType: "", size: 1 });

describe("draft attachments", () => {
  test("an upload that ends after its file was removed, or the draft was sent, changes nothing", () => {
    const first = addFiles(noAttachments, [file("a"), file("b")]);
    expect(first.added.map(({ key, file }) => [key, file.name])).toEqual([
      [0, "a"],
      [1, "b"],
    ]);
    const removed = removeItem(first.attachments, 0);
    expect(setUploaded(removed, 0, uploaded("a"))).toEqual(removed);

    const next = addFiles(clearItems(removed), [file("c")]);
    expect(next.added.map(({ key }) => key)).toEqual([2]);
    expect(setUploaded(next.attachments, 1, uploaded("b"))).toEqual(next.attachments);
  });

  test("a message needs text or a file, and every file uploaded", () => {
    expect(messageToSend("  ", noAttachments)).toBeNull();
    expect(messageToSend(" hi ", noAttachments)).toEqual({ text: "hi" });
    const { attachments } = addFiles(noAttachments, [file("a")]);
    expect(messageToSend("hi", attachments)).toBeNull();
    expect(messageToSend("", setUploaded(attachments, 0, uploaded("a")))).toEqual({
      text: "",
      attachmentIds: ["id-a"],
    });
  });

  test("a paste adds files unless it also carries text of its own", () => {
    const files = [file("a.png"), file("b.txt")];
    expect(pastedFiles({ text: "", files })).toEqual(files);
    expect(pastedFiles({ text: "a.png\nb.txt", files })).toEqual(files);
    expect(pastedFiles({ text: "Name\tPrice", files: [file("image.png")] })).toEqual([]);
  });
});

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope | TestHost.TestHost>) =>
  effect.pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise);

const card = HtmlLocator.role("textbox", { name: "メッセージ" });
const sendButton = HtmlLocator.role("button", { name: "送信" });
const removeButton = (name: string) => HtmlLocator.role("button", { name: `${name} を外す` });
const drop = (files: ReadonlyArray<File>) => ({ files, types: ["Files"] });

const composerProps = {
  threadId: "t1",
  cwd: "/repo",
  provider: "claude",
  status: "idle",
  model: "default",
  effort: "high",
  connected: true,
} as const;

const newThreadProps = { cwd: "/repo", title: "repo · main", connected: true } as const;

test("the composer sends dropped files once they are uploaded, then empties its tray", () =>
  run(
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const sent: Array<MessageInput> = [];
      const Composer = ThreadComposerNoDeps.pipe(
        Component.provide(
          Layer.mergeAll(
            threadCommandsLayer,
            attachmentsLayer,
            UploadAttachment.toLayer(({ file }) => Deferred.await(gate).pipe(Effect.as(uploaded(file.name)))),
            SendTurn.toLayer(({ message }) =>
              Effect.sync(() => {
                sent.push(message);
                return { turnId: "turn-1" };
              }),
            ),
          ),
        ),
      );
      const play = yield* HtmlPlay.make(Composer, composerProps);
      yield* play.expect(sendButton).toBeDisabled();
      yield* play.drop(card, drop([file("a.log"), file("b.log")]));
      yield* play.expect(removeButton("a.log")).toExist();
      yield* play.expect(sendButton).toBeDisabled();

      yield* play.click(removeButton("a.log"));
      yield* Deferred.succeed(gate, undefined);
      yield* play.expect(removeButton("a.log")).toBeAbsent();
      yield* play.expect(sendButton).toBeDisabled(false);
      yield* play.submit(card);
      yield* play.expect(removeButton("b.log")).toBeAbsent();
      expect(sent).toEqual([{ text: "", attachmentIds: ["id-b.log"] }]);
    }),
  ));

test("pasted files are attached, and a picture of copied text is not", () =>
  run(
    Effect.gen(function* () {
      const Composer = ThreadComposerNoDeps.pipe(Component.provide(threadCommandsLayer));
      const play = yield* HtmlPlay.make(Composer, composerProps);
      yield* play.fire(card, "paste", { text: "Name\tPrice", files: [file("table.png")] });
      yield* play.expectIgnored();
      yield* play.fire(card, "paste", { text: "", files: [file("shot.png")] });
      yield* play.expect(removeButton("shot.png")).toExist();
      yield* play.expect(removeButton("table.png")).toBeAbsent();
    }),
  ));

test("a file that cannot be uploaded leaves the new thread's draft, with the reason", () =>
  run(
    Effect.gen(function* () {
      const Panel = NewThreadPanelNoDeps.pipe(
        Component.provide(Layer.mergeAll(startThreadLayer, attachmentsFailingLayer("保存できませんでした"))),
      );
      const play = yield* HtmlPlay.make(Panel, newThreadProps);
      yield* play.drop(card, drop([file("a.log")]));
      yield* play.expect(HtmlLocator.role("alert")).toHaveText(/保存できませんでした/);
      yield* play.expect(removeButton("a.log")).toBeAbsent();
    }),
  ));

test("a new thread starts with its files, and keeps them when it does not start", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(NewThreadPanelNoDeps, newThreadProps);
    s.childEmit(FileDrop, "card", FileDropEvents.Picked({ files: [file("a.log")] }))
      .expectExact(UploadAttachment)
      .resolve(UploadAttachment, uploaded("a.log"))
      .click(sendButton)
      .expectExact(StartThread);
    expect(s.pending[0]?.command.args).toMatchObject({ initialMessage: { text: "", attachmentIds: ["id-a.log"] } });
    s.fail(StartThread, new CommandError({ message: "down" }))
      .expect(removeButton("a.log"))
      .toExist()
      .click(sendButton)
      .resolve(StartThread, { threadId: "t1" })
      .emitted(NewThreadPanelEvents.Started({ threadId: "t1" }))
      .expect(removeButton("a.log"))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a file over the limit is named in the error and not added", () => {
  const huge = file("huge.bin");
  Object.defineProperty(huge, "size", { value: MAX_ATTACHMENT_BYTES + 1 });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadComposerNoDeps, composerProps);
    s.childEmit(FileDrop, "card", FileDropEvents.Rejected({ files: [huge], reason: "file-too-large" }))
      .emitted(ThreadComposerEvents.Failed({ message: "30MB を超えるファイルは添付できません: huge.bin" }))
      .expect(removeButton("huge.bin"))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a sent message shows its images and names its other files", () =>
  run(
    Effect.gen(function* () {
      const Item = TimelineItemView.pipe(Component.provide(threadCommandsLayer));
      const play = yield* HtmlPlay.make(Item, {
        item: userMessage("", { attachments: [sampleImage, sampleLog] }),
        provider: "claude",
        cwd: "/repo",
      });
      yield* play.expect(HtmlLocator.role("img", { name: sampleImage.name })).toHaveAttribute("src", /^data:image/);
      yield* play.expect(HtmlLocator.role("list", { name: "添付ファイル" })).toHaveText(new RegExp(sampleLog.name));
    }),
  ));

test("clicking an attached image enlarges it, another click closes it, and neither sends the draft", () =>
  run(
    Effect.gen(function* () {
      const sent: Array<MessageInput> = [];
      const Composer = ThreadComposerNoDeps.pipe(
        Component.provide(
          Layer.mergeAll(
            threadCommandsLayer,
            SendTurn.toLayer(({ message }) =>
              Effect.sync(() => {
                sent.push(message);
                return { turnId: "turn-1" };
              }),
            ),
          ),
        ),
      );
      const play = yield* HtmlPlay.make(Composer, composerProps);
      yield* play.drop(card, drop([file("shot.png", "image/png")]));
      const thumbnail = HtmlLocator.role("button", { name: "shot.png を拡大" });
      const enlarged = HtmlLocator.role("dialog", { name: "shot.png" });
      yield* play.expect(enlarged).toBeAbsent();
      yield* play.click(thumbnail);
      yield* play.expect(enlarged).toExist();
      yield* play.click(HtmlLocator.role("button", { name: "拡大表示を閉じる" }));
      yield* play.expect(enlarged).toBeAbsent();
      expect(sent).toEqual([]);
    }),
  ));
