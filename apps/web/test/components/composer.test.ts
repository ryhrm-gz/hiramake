import { describe, expect, test } from "bun:test";
import { type Attachment, defaultSettings } from "@hiramake/protocol";
import { ComposerAction } from "@hiramake/protocol/window";
import { Effect, type Scope } from "effect";
import { Component } from "effect/ui";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import {
  ThreadComposerEvents,
  ThreadComposerMessage,
  ThreadComposerNoDeps,
} from "../../src/components/thread/Composer";
import {
  addComment,
  clearDraft,
  editDraft,
  emptyDraft,
  messageToSend,
} from "../../src/components/thread/lib/composerDraft";
import { KeepAtEnd } from "../../src/components/thread/lib/KeepAtEnd";
import { TimelineList } from "../../src/components/thread/Timeline";
import { SelectionComment, SelectionCommentEvents } from "../../src/components/comment/SelectionComment";
import { sampleProviderCatalog, userMessage } from "../../src/fixtures/workspace";
import {
  CommandError,
  InterruptThread,
  SendFollowUp,
  SendTurn,
  SetEffort,
  SetModel,
} from "../../src/services/Commands";
import { shownComposer, typed } from "../composer";
import { childProps } from "./lib/scene";

const uploaded = (name: string): Attachment => ({ id: `id-${name}`, name, mimeType: "", size: 1 });
const added = (key: string) => ComposerAction.AddedFile({ key, name: `${key}.log` });
const finished = (key: string) => ComposerAction.UploadedFile({ key, attachment: uploaded(`${key}.log`) });

describe("a draft", () => {
  const edited = (...actions: ReadonlyArray<ComposerAction>) => actions.reduce(editDraft, emptyDraft);

  test("an upload that ends after its file was removed, or the draft was sent, changes nothing", () => {
    const removed = edited(added("a"), added("b"), ComposerAction.RemovedFile({ key: "a" }));
    expect(editDraft(removed, finished("a"))).toEqual(removed);
    const cleared = clearDraft(removed, "");
    expect(editDraft(cleared, finished("b"))).toEqual(cleared);
    expect(edited(added("a"), ComposerAction.FailedUpload({ key: "a", message: "down" }))).toEqual(emptyDraft);
  });

  test("a message needs text or a file, and every file uploaded", () => {
    expect(messageToSend(edited(typed("  ")))).toBeNull();
    expect(messageToSend(edited(typed(" hi ")))).toEqual({ text: "hi" });
    expect(messageToSend(edited(typed("hi"), added("a")))).toBeNull();
    expect(messageToSend(edited(added("a"), finished("a")))).toEqual({ text: "", attachmentIds: ["id-a.log"] });
  });

  test("a sent one is empty, and still has the app's last edit", () => {
    expect(clearDraft(edited(typed("hi", 7), added("a")), "hi")).toEqual({ ...emptyDraft, edit: 7 });
  });

  test("a comment goes below what is written, after the passage it is on", () => {
    const first = addComment(emptyDraft, { passage: "a\n\nb", comment: " why? ", send: false });
    expect(first).toEqual({ ...emptyDraft, text: "> a\n>\n> b\n\nwhy?", quotes: ["> a\n>\n> b"] });
    const second = addComment(first, { passage: "c", comment: "", send: true });
    expect(second).toMatchObject({ text: `${first.text}\n\n> c`, quotes: [...first.quotes, "> c"], submits: 1 });
  });

  test("text without a passage, as of a message that was taken back, is no quote", () => {
    const back = addComment(edited(typed("draft", 1)), { passage: "", comment: "fix the bug\n", send: false });
    expect(back).toMatchObject({ text: "draft\n\nfix the bug", quotes: [], submits: 0 });
  });

  test("a comment that is added while the message is on its way stays", () => {
    const draft = edited(typed(" hi ", 2));
    const commented = addComment(draft, { passage: "a", comment: "why?", send: true });
    expect(clearDraft(commented, "hi")).toEqual({
      ...emptyDraft,
      text: "> a\n\nwhy?",
      edit: 2,
      quotes: ["> a"],
      submits: 1,
    });
    expect(clearDraft(commented, commented.text)).toEqual({ ...emptyDraft, edit: 2, submits: 1 });
  });
});

const claudeCatalog = sampleProviderCatalog.find(({ provider }) => provider === "claude")!;
const props = {
  threadId: "t1",
  cwd: "/repo",
  provider: "claude",
  mentionable: [],
  turnStartedAt: null,
  model: "claude-opus-5-5",
  effort: "high",
  context: null,
  usageLines: [],
  connected: true,
  agentSettings: defaultSettings.agents.claude,
  providerCatalog: claudeCatalog,
} as const;

const turnStartedAt = "2026-12-13T10:00:01.000Z";

/** A composer, and what the user does in it. */
const makeScene = (given: Parameters<typeof HtmlScene.make<typeof ThreadComposerNoDeps>>[1] = props) =>
  Effect.map(HtmlScene.make(ThreadComposerNoDeps, given), (s) => {
    shownComposer(s);
    const act = (action: ComposerAction) => s.subscription('composer:"t1"', ThreadComposerMessage.Acted({ action }));
    return { s, act, shown: () => shownComposer(s) };
  });

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) => Effect.runSync(Effect.scoped(effect));

test("ThreadComposer sends the draft, and clears it once it is sent", () =>
  run(
    Effect.gen(function* () {
      const { s, act, shown } = yield* makeScene();
      expect(shown()).toMatchObject({ variant: "reply", cwd: "/repo", provider: "claude", sending: false });
      act(ComposerAction.Submitted({ followUp: "steer" })).expectNone();
      act(typed("Inspect src/index.ts", 3));
      expect(shown().draft).toEqual({ ...emptyDraft, text: "Inspect src/index.ts", edit: 3 });

      act(ComposerAction.Submitted({ followUp: "steer" }))
        .emitted(ThreadComposerEvents.ClearedError())
        .expectExact(SendTurn);
      expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", message: { text: "Inspect src/index.ts" } });
      expect(shown().sending).toBe(true);
      s.resolve(SendTurn, { turnId: "turn-1" });
      expect(shown()).toMatchObject({ sending: false, draft: { text: "", edit: 3 } });

      act(typed("Keep on failure", 4));
      act(ComposerAction.Submitted({ followUp: "steer" })).emitted(ThreadComposerEvents.ClearedError());
      s.fail(SendTurn, new CommandError({ message: "send failed" })).emitted(
        ThreadComposerEvents.Failed({ message: "send failed" }),
      );
      expect(shown().draft.text).toBe("Keep on failure");
    }),
  ));

test("ThreadComposer sends files once they are uploaded, and says why one is not", () =>
  run(
    Effect.gen(function* () {
      const { s, act, shown } = yield* makeScene();
      act(added("a")).emitted(ThreadComposerEvents.ClearedError());
      act(added("b")).emitted(ThreadComposerEvents.ClearedError());
      act(finished("a"));
      act(ComposerAction.Submitted({ followUp: "steer" })).expectNone();
      act(ComposerAction.FailedUpload({ key: "b", message: "down" })).emitted(
        ThreadComposerEvents.Failed({ message: "down" }),
      );
      act(ComposerAction.RejectedFiles({ message: "too large" })).emitted(
        ThreadComposerEvents.Failed({ message: "too large" }),
      );
      expect(shown().draft.attachments).toEqual([{ key: "a", name: "a.log", attachment: uploaded("a.log") }]);
      act(ComposerAction.Submitted({ followUp: "steer" }))
        .emitted(ThreadComposerEvents.ClearedError())
        .expectExact(SendTurn);
      expect(s.pending[0]?.command.args).toMatchObject({ message: { text: "", attachmentIds: ["id-a.log"] } });
      s.resolve(SendTurn, { turnId: "turn-1" });
      expect(shown().draft.attachments).toEqual([]);
    }),
  ));

test("ThreadComposer steers the running turn, or queues for after it, as the app says", () =>
  run(
    Effect.gen(function* () {
      const { s, act, shown } = yield* makeScene({ ...props, turnStartedAt });
      for (const followUp of ["steer", "queue"] as const) {
        act(typed("And then this"));
        act(ComposerAction.Submitted({ followUp }))
          .emitted(ThreadComposerEvents.ClearedError())
          .expectExact(SendFollowUp);
        expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", message: { text: "And then this" }, followUp });
        expect(shown()).toMatchObject({ turnStartedAt, sending: true });
        s.resolve(SendFollowUp, Component.noop);
        expect(shown()).toMatchObject({ sending: false, draft: { text: "" } });
      }

      act(typed("Keep on failure"));
      s.props({ ...props, turnStartedAt, connected: false });
      act(ComposerAction.Submitted({ followUp: "steer" })).expectNone();
      s.props({ ...props, turnStartedAt });
      act(ComposerAction.Submitted({ followUp: "steer" })).emitted(ThreadComposerEvents.ClearedError());
      s.fail(SendFollowUp, new CommandError({ message: "gone" })).emitted(
        ThreadComposerEvents.Failed({ message: "gone" }),
      );
      expect(shown().draft.text).toBe("Keep on failure");
    }),
  ));

test("ThreadComposer takes a comment into the draft, and has the app send it", () =>
  run(
    Effect.gen(function* () {
      const { s, shown } = yield* makeScene();
      const passage = "It works.";
      s.childEmit(
        SelectionComment,
        SelectionCommentEvents.Commented({ passage, comment: "Does it?", send: false }),
      ).emitted(ThreadComposerEvents.Commented());
      expect(shown().draft).toMatchObject({ text: "> It works.\n\nDoes it?", quotes: ["> It works."], submits: 0 });
      s.childEmit(
        SelectionComment,
        SelectionCommentEvents.Commented({ passage, comment: "Show me", send: true }),
      ).emitted(ThreadComposerEvents.Commented());
      s.expectNone();
      expect(shown().draft).toMatchObject({
        text: "> It works.\n\nDoes it?\n\n> It works.\n\nShow me",
        submits: 1,
      });
    }),
  ));

test("ThreadComposer interrupts a turn, and only while one runs", () =>
  run(
    Effect.gen(function* () {
      const { s, act, shown } = yield* makeScene();
      act(ComposerAction.Interrupted()).expectNone();
      s.props({ ...props, turnStartedAt });
      act(ComposerAction.Interrupted()).emitted(ThreadComposerEvents.ClearedError()).expectExact(InterruptThread);
      expect(s.pending[0]?.command.args).toEqual({ threadId: "t1" });
      expect(shown().interrupting).toBe(true);
      s.fail(InterruptThread, new CommandError({ message: "gone" })).emitted(
        ThreadComposerEvents.Failed({ message: "gone" }),
      );
      expect(shown().interrupting).toBe(false);
    }),
  ));

test("ThreadComposer has the conversation compacted, but not during a turn, and keeps the draft", () =>
  run(
    Effect.gen(function* () {
      const context = { usedTokens: 90_000, maxTokens: 167_000, autoCompact: true, parts: null };
      const { s, act, shown } = yield* makeScene({ ...props, context });
      expect(shown().context).toEqual(context);
      act(typed("/compact", 2));
      act(ComposerAction.ClickedCompact()).emitted(ThreadComposerEvents.ClearedError()).expectExact(SendTurn);
      expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", message: { text: "/compact" } });
      s.resolve(SendTurn, { turnId: "turn-1" });
      expect(shown().draft.text).toBe("/compact");
      s.props({ ...props, context, turnStartedAt });
      act(ComposerAction.ClickedCompact()).expectNone();
    }),
  ));

test("ThreadComposer changes the model and the effort, but not during a turn", () =>
  run(
    Effect.gen(function* () {
      const { s, act, shown } = yield* makeScene();
      expect(shown()).toMatchObject({ model: "opus", modelFixed: false });
      expect(shown().agents).toHaveLength(1);
      expect(shown().agents[0]).toMatchObject({
        provider: "claude",
        models: [
          { value: "default", label: "CLI default", resolved: "Opus 5.5" },
          { value: "opus", label: "Opus 5.5", resolved: null },
          { value: "sonnet" },
          { value: "haiku" },
        ],
      });
      // A thread keeps its provider.
      act(ComposerAction.PickedModel({ provider: "antigravity", value: "gemini-4-neon" })).expectNone();
      act(ComposerAction.PickedModel({ provider: "claude", value: "sonnet" }))
        .emitted(ThreadComposerEvents.ClearedError())
        .expectExact(SetModel);
      expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", model: "sonnet" });
      expect(shown().modelFixed).toBe(true);
      s.fail(SetModel, new CommandError({ message: "no such model" })).emitted(
        ThreadComposerEvents.Failed({ message: "no such model" }),
      );
      // The effort it already has is not set again.
      act(ComposerAction.PickedEffort({ value: "high" })).expectNone();
      act(ComposerAction.PickedEffort({ value: "xhigh" }))
        .emitted(ThreadComposerEvents.ClearedError())
        .expectExact(SetEffort);
      expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", effort: "xhigh" });
      s.resolve(SetEffort, Component.noop).props({ ...props, turnStartedAt });
      expect(shown().modelFixed).toBe(true);
      act(ComposerAction.PickedModel({ provider: "claude", value: "haiku" })).expectNone();
    }),
  ));

test("ThreadComposer still offers a thread's model that the settings hide", () =>
  run(
    Effect.gen(function* () {
      const { shown } = yield* makeScene({
        ...props,
        agentSettings: { ...props.agentSettings, visibleModels: ["sonnet"] },
      });
      expect(shown().model).toBe("claude-opus-5-5");
      expect(shown().agents[0]?.models.map(({ value }) => value)).toEqual(["claude-opus-5-5", "sonnet"]);
      expect(shown().effort?.value).toBe("high");
    }),
  ));

test("ThreadComposer offers Antigravity's models and efforts", () =>
  run(
    Effect.gen(function* () {
      const { shown } = yield* makeScene({
        ...props,
        provider: "antigravity",
        model: "gemini-4-neon",
        agentSettings: defaultSettings.agents.antigravity,
        providerCatalog: sampleProviderCatalog.find(({ provider }) => provider === "antigravity")!,
      });
      expect(shown().provider).toBe("antigravity");
      expect(shown().agents[0]?.models.map(({ value }) => value)).toEqual([
        "gemini-4-neon",
        "gemini-4-carbon",
        "gemini-pro-orchestrator-neon",
        "claude-opus-5-5",
      ]);
      expect(shown().effort?.options.map(({ value }) => value)).toEqual(["low", "medium", "high", "xhigh"]);
    }),
  ));

test("ThreadComposer takes comments on its own thread's timeline, also with another thread beside it", () =>
  run(
    Effect.gen(function* () {
      const commentedArea = Effect.fnUntraced(function* (threadId: string) {
        const composer = yield* HtmlScene.make(ThreadComposerNoDeps, { ...props, threadId });
        shownComposer(composer);
        const { source } = childProps(composer, SelectionComment);
        const timeline = yield* HtmlScene.make(TimelineList, {
          threadId,
          items: [userMessage("Hi")],
          steps: {},
          provider: "claude",
          cwd: "/repo",
          activeTurnId: null,
          mentionable: [],
          shown: true,
        });
        const id = source._tag === "Area" ? source.id : "";
        timeline
          .expectMount(KeepAtEnd({ returns: 0 }))
          .expect(Locator.attr("id", id))
          .toExist();
        return id;
      });
      expect(yield* commentedArea("t1")).not.toBe(yield* commentedArea("t2"));
    }),
  ));
