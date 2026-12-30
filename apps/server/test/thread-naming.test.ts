import { expect, test } from "bun:test";
import type { query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { Effect, Layer, Schedule, Stream } from "effect";
import type { GitAction } from "@hiramake/protocol";
import { parseTitle, ThreadNamingLive } from "../src/providers/ThreadNaming";
import { OngoingNaming } from "../src/providers/OngoingNaming";
import { ProviderService } from "../src/providers/ProviderService";
import { WorktreeService } from "../src/repositories/WorktreeService";
import { EventStore } from "../src/store/EventStore";
import { testServices } from "./server";

interface NamingCall {
  readonly prompt: string;
  readonly model: string | undefined;
  readonly effort: string | undefined;
  /** Of the session that answers. Claude Code asks the model for one if there is none. */
  readonly title: string | undefined;
}

/** A Claude whose threads never finish a turn, and which answers `generateText` with `answer`. */
const makeClaude = (answer: (call: number) => string) => {
  const calls: Array<NamingCall> = [];
  const queryFn = (({ prompt, options }: any) => {
    const gen = (async function* () {
      if (typeof prompt === "string") {
        calls.push({ prompt, model: options.model, effort: options.effort, title: options.title });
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
  return { calls, live: ThreadNamingLive.pipe(Layer.provideMerge(testServices({ query: queryFn }))) };
};

const start = (text: string, options: { readonly model?: string; readonly gitAction?: GitAction } = {}) =>
  ProviderService.use(({ startThread }) =>
    startThread({
      provider: "claude",
      cwd: "/tmp",
      model: options.model,
      effort: "high",
      initialMessage: { text, gitAction: options.gitAction },
    }),
  ).pipe(Effect.map(({ threadId }) => threadId));

const titleOf = (threadId: string) =>
  EventStore.use((store) => store.workspace).pipe(Effect.map(({ threads }) => threads.get(threadId)?.title));

const eventually = (check: () => boolean) =>
  Effect.suspend(() => (check() ? Effect.void : Effect.fail("waiting"))).pipe(
    Effect.retry({ times: 1000, schedule: Schedule.spaced("10 millis") }),
  );

const titled = (threadId: string, title: string) =>
  titleOf(threadId).pipe(
    Effect.flatMap((now) => (now === title ? Effect.void : Effect.fail(`The title is ${now}`))),
    Effect.retry({ times: 1000, schedule: Schedule.spaced("10 millis") }),
  );

test("the first message titles the thread while its turn still runs, by the thread's own model, and only once", async () => {
  const { calls, live } = makeClaude(() => "「CSV 書き出し」");
  await Effect.gen(function* () {
    const store = yield* EventStore;
    const threadId = yield* start("一覧を CSV で書き出せるようにして", { model: "opus" });
    yield* titled(threadId, "CSV 書き出し");
    expect((yield* store.workspace).threads.get(threadId)?.status).toBe("running");
    expect(calls).toEqual([
      {
        prompt: expect.stringContaining("一覧を CSV で書き出せるようにして"),
        model: "opus",
        effort: "high",
        title: expect.any(String),
      },
    ]);

    yield* store.append({ _tag: "TurnStarted", threadId, turnId: "t2", text: "次の依頼" });
    yield* Effect.sleep("50 millis");
    expect(calls.length).toBe(1);
    expect(yield* titleOf(threadId)).toBe("CSV 書き出し");
  }).pipe(Effect.scoped, Effect.provide(live), Effect.runPromise);
});

test("the model chosen in the settings titles the thread, and a failure is tried again at the next message", async () => {
  const { calls, live } = makeClaude((call) => (call === 1 ? "?" : "ログインの修正"));
  await Effect.gen(function* () {
    const store = yield* EventStore;
    const { updateSettings } = yield* WorktreeService;
    const { settings } = yield* updateSettings({
      naming: { provider: "claude", model: " haiku ", effort: "low" },
      prompts: { threadTitle: { choice: "custom", custom: { from: "ja", parts: { text: "題名: {request}" } } } },
    });
    expect(settings.naming).toEqual({ provider: "claude", model: "haiku", effort: "low" });
    const unsupported = updateSettings({ naming: { provider: "antigravity", model: null, effort: "max" } });
    expect((yield* Effect.flip(unsupported)).message).toContain("max");

    const threadId = yield* start("最初の依頼", { model: "opus" });
    yield* eventually(() => calls.length === 1);
    yield* Effect.sleep("50 millis");
    expect(yield* titleOf(threadId)).toBe("最初の依頼");

    yield* store.append({ _tag: "TurnStarted", threadId, turnId: "t2", text: "次の依頼" });
    yield* titled(threadId, "ログインの修正");
    expect(calls.map(({ model, effort }) => [model, effort])).toEqual([
      ["haiku", "low"],
      ["haiku", "low"],
    ]);
    expect(calls[1]?.prompt).toBe("題名: 最初の依頼");
  }).pipe(Effect.scoped, Effect.provide(live), Effect.runPromise);
});

test("a thread is among those being named only while a model makes its title, also when that fails", async () => {
  const { live } = makeClaude((call) => (call === 1 ? "?" : "ログインの修正"));
  await Effect.gen(function* () {
    const store = yield* EventStore;
    const naming = yield* OngoingNaming;
    const updates: Array<ReadonlyArray<string>> = [];
    yield* naming.updates.pipe(
      Stream.runForEach(({ threadIds }) => Effect.sync(() => updates.push(threadIds))),
      Effect.forkScoped({ startImmediately: true }),
    );
    const threadId = yield* start("最初の依頼");
    yield* eventually(() => updates.length === 3);
    yield* store.append({ _tag: "TurnStarted", threadId, turnId: "t2", text: "次の依頼" });
    yield* titled(threadId, "ログインの修正");
    yield* eventually(() => updates.length === 5);
    expect(updates).toEqual([[], [threadId], [], [threadId], []]);
  }).pipe(Effect.scoped, Effect.provide(live), Effect.runPromise);
});

test("a thread that begins with a git action keeps its title, and one that begins with files waits for a text", async () => {
  const { calls, live } = makeClaude(() => "余白の調整");
  await Effect.gen(function* () {
    const store = yield* EventStore;
    const action = yield* start("# コミット\n\n変更をコミットしてください。", { gitAction: "commit" });
    yield* store.append({ _tag: "TurnStarted", threadId: action, turnId: "t2", text: "ありがとう" });

    const { threadId } = yield* ProviderService.use((s) => s.startThread({ provider: "claude", cwd: "/tmp" }));
    const attachments = [{ id: "a", name: "a.png", mimeType: "image/png", size: 1 }];
    yield* store.append({ _tag: "TurnStarted", threadId, turnId: "t1", text: "", attachments });
    yield* Effect.sleep("50 millis");
    expect(calls.length).toBe(0);
    expect(yield* titleOf(threadId)).toBe("a.png");

    yield* store.append({ _tag: "TurnStarted", threadId, turnId: "t2", text: "余白を揃えて" });
    yield* titled(threadId, "余白の調整");
    expect(calls.length).toBe(1);
    expect(yield* titleOf(action)).toBe("コミット");
  }).pipe(Effect.scoped, Effect.provide(live), Effect.runPromise);
});

test.each([
  ["CSV 書き出し", "CSV 書き出し"],
  ['"Fix login redirect."\n', "Fix login redirect"],
  ["Here is the title:\n```\nサイドバーの幅を保存\n```", "サイドバーの幅を保存"],
  ["# **タブの自動命名**", "タブの自動命名"],
  ["「A」と「B」の統合。", "「A」と「B」の統合"],
  ["「A」と「B」", "「A」と「B」"],
  ["#123 の修正", "#123 の修正"],
  ["?", null],
  ["", null],
  ["x".repeat(80), null],
])("parseTitle(%p) is %p", (answer, title) => {
  expect(parseTitle(answer)).toBe(title);
});
