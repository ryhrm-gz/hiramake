import { expect, test } from "bun:test";
import { Deferred, Effect, Exit, Fiber, Layer, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import { emptyWorkspace, type ProviderSkill, ProviderSkillsFailed } from "@hiramake/protocol";
import { CliAccess } from "../src/cli/CliAccess";
import { Git } from "../src/git/Git";
import { DiscardedChanges } from "../src/git/DiscardedChanges";
import { TurnCheckpoints } from "../src/git/TurnCheckpoints";
import { AntigravityAdapter } from "../src/providers/AntigravityAdapter";
import { ClaudeAdapter } from "../src/providers/ClaudeAdapter";
import { GrokAdapter } from "../src/providers/GrokAdapter";
import { ProviderService } from "../src/providers/ProviderService";
import { AttachmentStore } from "../src/store/AttachmentStore";
import { EventStore } from "../src/store/EventStore";

const skill = (name: string): ProviderSkill => ({ name, description: "", builtin: false });

/** An agent that answers each read when the test does. */
const makeAgent = () => {
  const asked: Array<string> = [];
  const answers: Array<Deferred.Deferred<ReadonlyArray<ProviderSkill>, ProviderSkillsFailed>> = [];
  let stopped = 0;
  return {
    /** The folders of all reads. */
    asked,
    stopped: () => stopped,
    listSkills: Effect.fnUntraced(function* (cwd: string) {
      const answer = yield* Deferred.make<ReadonlyArray<ProviderSkill>, ProviderSkillsFailed>();
      asked.push(cwd);
      answers.push(answer);
      return yield* Deferred.await(answer).pipe(Effect.onInterrupt(() => Effect.sync(() => stopped++)));
    }),
    /** Answers the last read. */
    has: (...names: ReadonlyArray<string>) =>
      Effect.andThen(Deferred.succeed(answers.at(-1)!, names.map(skill)), Effect.yieldNow),
    fails: () =>
      Effect.andThen(
        Deferred.fail(answers.at(-1)!, new ProviderSkillsFailed({ provider: "claude", message: "offline" })),
        Effect.yieldNow,
      ),
  };
};

const run = (
  agent: ReturnType<typeof makeAgent>,
  use: (providers: ProviderService["Service"], scope: Scope.Closeable) => Effect.Effect<void, unknown>,
) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const context = yield* ProviderService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EventStore, {
            live: Stream.never,
            workspace: Effect.succeed(emptyWorkspace),
            appendFrom: () => Effect.void,
          }),
          CliAccess.layer({ url: "", bin: "" }),
          Layer.mock(AttachmentStore, { directory: "", removeAbandoned: Effect.void }),
          Layer.mock(Git, {}),
          Layer.mock(TurnCheckpoints, {}),
          Layer.mock(DiscardedChanges, {}),
          Layer.mock(ClaudeAdapter, { kind: "claude", listSkills: agent.listSkills }),
          Layer.mock(AntigravityAdapter, { kind: "antigravity", listSkills: () => Effect.succeed([skill("agy")]) }),
          Layer.mock(GrokAdapter, { kind: "grok" }),
        ),
      ),
      Layer.buildWithScope(scope),
    );
    yield* Effect.provide(
      Effect.flatMap(ProviderService, (providers) => use(providers, scope)),
      context,
    );
    yield* Scope.close(scope, Exit.void);
  }).pipe(Effect.provide(TestClock.layer()), Effect.runPromise);

const names = (skills: ReadonlyArray<ProviderSkill>) => skills.map(({ name }) => name);

test("whoever asks for the skills of a folder while they are read waits for the same read", async () => {
  const agent = makeAgent();
  await run(agent, (providers) =>
    Effect.gen(function* () {
      const ask = (cwd: string) =>
        providers
          .listProviderSkills("claude", cwd)
          .pipe(Effect.map(names), Effect.forkChild({ startImmediately: true }));
      const asking = [yield* ask("/repo"), yield* ask("/repo/"), yield* ask("/repo")];
      expect(agent.asked).toEqual(["/repo"]);
      // Another agent is not kept waiting.
      expect(names(yield* providers.listProviderSkills("antigravity", "/repo"))).toEqual(["agy"]);
      yield* agent.has("review");
      expect(yield* Effect.forEach(asking, Fiber.join)).toEqual([["review"], ["review"], ["review"]]);

      yield* ask("/other");
      expect(agent.asked).toEqual(["/repo", "/other"]);
    }),
  );
});

test("a read of the skills goes on without the request that began it, but not without the server", async () => {
  const agent = makeAgent();
  await run(agent, (providers, scope) =>
    Effect.gen(function* () {
      const ask = Effect.forkChild(providers.listProviderSkills("claude", "/repo"), { startImmediately: true });
      yield* Fiber.interrupt(yield* ask);
      const next = yield* ask;
      expect(agent.asked).toHaveLength(1);
      yield* agent.has("review");
      expect(names(yield* Fiber.join(next))).toEqual(["review"]);

      yield* TestClock.adjust("10 seconds");
      yield* providers.listProviderSkills("claude", "/repo");
      expect([agent.asked.length, agent.stopped()]).toEqual([2, 0]);
      yield* Scope.close(scope, Exit.void);
      expect(agent.stopped()).toBe(1);
    }),
  );
});

test("skills older than ten seconds come at once and are read again, for which `current` waits", async () => {
  const agent = makeAgent();
  await run(agent, (providers) =>
    Effect.gen(function* () {
      const known = Effect.map(providers.listProviderSkills("claude", "/repo"), names);
      const current = Effect.map(providers.listProviderSkills("claude", "/repo", { current: true }), names);
      const first = yield* Effect.forkChild(known, { startImmediately: true });
      yield* agent.has("review");
      yield* Fiber.join(first);

      yield* TestClock.adjust("9 seconds");
      expect(yield* known).toEqual(["review"]);
      expect(yield* current).toEqual(["review"]);
      expect(agent.asked).toHaveLength(1);

      yield* TestClock.adjust("1 second");
      expect(yield* known).toEqual(["review"]);
      expect(agent.asked).toHaveLength(2);
      const waiting = yield* Effect.forkChild(current, { startImmediately: true });
      expect(yield* known).toEqual(["review"]);
      yield* agent.has("review", "deploy");
      expect(yield* Fiber.join(waiting)).toEqual(["review", "deploy"]);
      expect(yield* known).toEqual(["review", "deploy"]);
      expect(agent.asked).toHaveLength(2);
    }),
  );
});

test("a failed read of the skills is not kept, and leaves those known", async () => {
  const agent = makeAgent();
  await run(agent, (providers) =>
    Effect.gen(function* () {
      const ask = (current: boolean) =>
        providers
          .listProviderSkills("claude", "/repo", { current })
          .pipe(Effect.map(names), Effect.forkChild({ startImmediately: true }));
      const failing = yield* ask(false);
      yield* agent.fails();
      expect(yield* Effect.flip(Fiber.join(failing))).toMatchObject({ message: "offline" });

      const again = yield* ask(false);
      expect(agent.asked).toHaveLength(2);
      yield* agent.has("review");
      expect(yield* Fiber.join(again)).toEqual(["review"]);

      yield* TestClock.adjust("10 seconds");
      const current = yield* ask(true);
      yield* agent.fails();
      expect(yield* Effect.flip(Fiber.join(current))).toMatchObject({ message: "offline" });
      expect(yield* Fiber.join(yield* ask(false))).toEqual(["review"]);
      expect(agent.asked).toHaveLength(4);
    }),
  );
});

test("the skills are kept for the hundred folders read last", async () => {
  const agent = makeAgent();
  await run(agent, (providers) =>
    Effect.gen(function* () {
      const read = Effect.fnUntraced(function* (cwd: string) {
        const asking = yield* Effect.forkChild(providers.listProviderSkills("claude", cwd), { startImmediately: true });
        yield* agent.has(cwd);
        yield* Fiber.join(asking);
      });
      for (let i = 0; i <= 100; i++) yield* read(`/repo-${i}`);
      expect(names(yield* providers.listProviderSkills("claude", "/repo-1"))).toEqual(["/repo-1"]);
      expect(agent.asked).toHaveLength(101);
      // The first folder's list is gone, so it is waited for.
      const asking = yield* Effect.forkChild(providers.listProviderSkills("claude", "/repo-0"), {
        startImmediately: true,
      });
      expect(agent.asked.at(-1)).toBe("/repo-0");
      expect(asking.pollUnsafe()).toBeUndefined();
    }),
  );
});
