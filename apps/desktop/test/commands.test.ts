import { describe, expect, test } from "bun:test";
import { MergeConflicts, NotAGitRepository, TurnInProgress } from "@hiramake/protocol";
import { Cause, Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import type { ConfirmOptions } from "../src/preload/api";
import {
  AddProject,
  CommandError,
  ConfirmDeleteThread,
  ConfirmRemoveProject,
  ConfirmRemoveWorktree,
  CopyText,
  DiscardWorktree,
  failureMessage,
  formatApiError,
  OpenInEditor,
  OpenInTerminal,
  RespondToApproval,
  SendTurn,
  StartThread,
} from "../src/renderer/services/Commands";
import { DesktopBridge } from "../src/renderer/services/DesktopBridge";
import { HiramakeClient } from "../src/renderer/services/HiramakeClient";

const config = { serverUrl: "http://127.0.0.1:4100", serverToken: "token", defaultCwd: "/tmp", homeDir: null };

const bridgeLayer = (overrides: Partial<DesktopBridge["Service"]> = {}) =>
  Layer.succeed(
    DesktopBridge,
    DesktopBridge.of({
      config,
      pickDirectory: Effect.succeed(null),
      confirm: () => Effect.succeed(true),
      openInEditor: () => Effect.succeed({ ok: true }),
      openInTerminal: () => Effect.succeed({ ok: true }),
      copyText: () => Effect.succeed({ ok: true }),
      setTheme: () => Effect.void,
      ...overrides,
    }),
  );

/** A server that answers every request with `body`, and the requests it got. */
const fakeServer = (status: number, body?: unknown) => {
  const requests: Array<{
    readonly method: string;
    readonly path: string;
    readonly auth: string | undefined;
    readonly body: unknown;
  }> = [];
  const layer = HiramakeClient.layer.pipe(
    Layer.provide(bridgeLayer()),
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((req, url) =>
          Effect.sync(() => {
            requests.push({
              method: req.method,
              path: url.pathname,
              auth: req.headers["authorization"],
              body: req.body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(req.body.body)) : undefined,
            });
            return HttpClientResponse.fromWeb(
              req,
              new Response(body === undefined ? null : JSON.stringify(body), {
                status,
                headers: { "content-type": "application/json" },
              }),
            );
          }),
        ),
      ),
    ),
  );
  return { layer, requests };
};

describe("confirmations", () => {
  /** What the native dialog is given by `confirm`, which gets the answer of the user. */
  const asked = async (
    confirm: (layer: Layer.Layer<DesktopBridge>) => Effect.Effect<boolean>,
    answer = true,
  ): Promise<ConfirmOptions> => {
    const shown: Array<ConfirmOptions> = [];
    const layer = bridgeLayer({
      confirm: (options) =>
        Effect.sync(() => {
          shown.push(options);
          return answer;
        }),
    });
    expect(await Effect.runPromise(confirm(layer))).toBe(answer);
    expect(shown).toHaveLength(1);
    return shown[0]!;
  };

  test("removing a worktree says what happens to its branch and threads", async () => {
    const ask = (args: {
      readonly threadCount: number;
      readonly deleteThreads: boolean;
      readonly deleteBranch: boolean;
    }) =>
      asked((bridge) =>
        ConfirmRemoveWorktree.make({ branch: "feat/login", ...args }).effect.pipe(
          Effect.provide(ConfirmRemoveWorktree.layer.pipe(Layer.provide(bridge))),
        ),
      );

    const everything = await ask({ threadCount: 2, deleteThreads: true, deleteBranch: true });
    expect(everything.message).toBe("Worktree「feat/login」を削除しますか？");
    expect(everything.detail).toContain("未コミットの変更を含めて削除されます");
    expect(everything.detail).toContain("ローカルブランチ「feat/login」も削除されます");
    expect(everything.detail).toContain("2 件のスレッドも削除されます");

    const kept = await ask({ threadCount: 1, deleteThreads: false, deleteBranch: false });
    expect(kept.detail).toContain("ブランチ「feat/login」は残ります");
    expect(kept.detail).toContain("1 件のスレッドはプロジェクトフォルダの履歴に読み取り専用として残ります");

    const empty = await ask({ threadCount: 0, deleteThreads: true, deleteBranch: true });
    expect(empty.detail).not.toContain("スレッド");
  });

  test("deleting a thread shortens a long title by characters, and warns of a running turn", async () => {
    const ask = (title: string, running: boolean) =>
      asked((bridge) =>
        ConfirmDeleteThread.make({ title, running }).effect.pipe(
          Effect.provide(ConfirmDeleteThread.layer.pipe(Layer.provide(bridge))),
        ),
      );

    const idle = await ask("𠮷".repeat(60), false);
    expect(idle.message).toBe(`スレッド「${"𠮷".repeat(60)}」を削除しますか？`);
    expect(idle.detail).not.toContain("中断");

    const running = await ask("𠮷".repeat(61), true);
    expect(running.message).toBe(`スレッド「${"𠮷".repeat(60)}…」を削除しますか？`);
    expect(running.detail).toContain("実行中の処理は中断されます");
  });

  test("removing a project gives back that the user declined", async () => {
    const options = await asked(
      (bridge) =>
        ConfirmRemoveProject.make({ name: "hiramake" }).effect.pipe(
          Effect.provide(ConfirmRemoveProject.layer.pipe(Layer.provide(bridge))),
        ),
      false,
    );
    expect(options).toMatchObject({ message: "プロジェクト「hiramake」を削除しますか？", confirmLabel: "削除" });
  });
});

test("opening and copying fail with the desktop's reason, or one of their own", async () => {
  const outcome = (reason: string | undefined) => {
    const result = Effect.succeed({ ok: false, error: reason });
    const layer = Layer.mergeAll(OpenInEditor.layer, OpenInTerminal.layer, CopyText.layer).pipe(
      Layer.provide(bridgeLayer({ openInEditor: () => result, openInTerminal: () => result, copyText: () => result })),
    );
    return Effect.all([
      Effect.flip(OpenInEditor.make({ path: "/repo" }).effect),
      Effect.flip(OpenInTerminal.make({ path: "/repo" }).effect),
      Effect.flip(CopyText.make({ text: "/repo" }).effect),
    ]).pipe(
      Effect.map((errors) => errors.map((error) => error.message)),
      Effect.provide(layer),
      Effect.runPromise,
    );
  };
  expect(await outcome("not installed")).toEqual(["not installed", "not installed", "not installed"]);
  expect(await outcome(undefined)).toEqual([
    "エディタで開けませんでした",
    "ターミナルを開けませんでした",
    "テキストをコピーできませんでした",
  ]);
});

describe("requests to the server", () => {
  test("StartThread leaves out the model and effort that are the provider's defaults", async () => {
    const server = fakeServer(200, { threadId: "t1" });
    const start = (model: string | null, effort: "high" | null) =>
      StartThread.make({ provider: "claude", cwd: "/repo", model, effort, initialMessage: { text: "go" } }).effect;
    await Effect.all([start(null, null), start("", null), start("opus", "high")]).pipe(
      Effect.provide(StartThread.layer.pipe(Layer.provide(server.layer))),
      Effect.runPromise,
    );
    const defaults = { provider: "claude", cwd: "/repo", initialMessage: { text: "go" } };
    expect(server.requests.map(({ body }) => body)).toEqual([
      defaults,
      defaults,
      { ...defaults, model: "opus", effort: "high" },
    ]);
    expect(server.requests[0]).toMatchObject({ method: "POST", path: "/threads", auth: "Bearer token" });
  });

  test("RespondToApproval sends the reason, option and answers only when there are any", async () => {
    const server = fakeServer(204);
    const args = { threadId: "t1", requestId: "req-1" };
    const results = await Effect.all([
      RespondToApproval.make({ ...args, decision: "allow", message: null }).effect,
      RespondToApproval.make({ ...args, decision: "deny", message: "危険", optionId: "reject" }).effect,
      RespondToApproval.make({ ...args, decision: "allow", message: "", answers: { "Which?": "A" } }).effect,
    ]).pipe(Effect.provide(RespondToApproval.layer.pipe(Layer.provide(server.layer))), Effect.runPromise);
    expect(results).toEqual([{ requestId: "req-1" }, { requestId: "req-1" }, { requestId: "req-1" }]);
    expect(server.requests[0]?.path).toBe("/threads/t1/approvals/req-1");
    expect(server.requests.map(({ body }) => body)).toEqual([
      { decision: "allow" },
      { decision: "deny", message: "危険", optionId: "reject" },
      { decision: "allow", answers: { "Which?": "A" } },
    ]);
  });

  test("DiscardWorktree tells a worktree in use from one that could not be removed", async () => {
    const discard = (server: ReturnType<typeof fakeServer>) =>
      DiscardWorktree.make({ path: "/wt" }).effect.pipe(
        Effect.provide(DiscardWorktree.layer.pipe(Layer.provide(server.layer))),
      );
    expect(
      await Effect.runPromise(discard(fakeServer(409, { _tag: "WorktreeInUse", path: "/wt", use: "changes" }))),
    ).toEqual({ kept: "changes", branchError: null });
    const failed = fakeServer(500, { _tag: "WorktreeRemovalFailed", path: "/wt", message: "fatal: locked" });
    expect((await Effect.runPromise(Effect.flip(discard(failed)))).message).toBe(
      "Worktree を削除できませんでした: fatal: locked",
    );
  });

  test("a refused request fails with what the user can read", async () => {
    const send = SendTurn.make({ threadId: "t1", message: { text: "go" } }).effect.pipe(
      Effect.provide(
        SendTurn.layer.pipe(Layer.provide(fakeServer(409, { _tag: "TurnInProgress", threadId: "t1" }).layer)),
      ),
    );
    expect(await Effect.runPromise(Effect.flip(send))).toEqual(
      new CommandError({ message: "このスレッドではすでにターンが実行中です" }),
    );

    const add = AddProject.make({ cwd: "/tmp/x" }).effect.pipe(
      Effect.provide(
        AddProject.layer.pipe(Layer.provide(fakeServer(422, { _tag: "NotAGitRepository", cwd: "/tmp/x" }).layer)),
      ),
    );
    expect((await Effect.runPromise(Effect.flip(add))).message).toContain("`git init` を実行してください (/tmp/x)");
  });
});

test("formatApiError explains the server's errors, and falls back to what an unknown one says", () => {
  expect(formatApiError(new TurnInProgress({ threadId: "t1" }))).toBe("このスレッドではすでにターンが実行中です");
  expect(formatApiError(new NotAGitRepository({ cwd: "/tmp/x" }))).toContain("(/tmp/x)");
  expect(formatApiError(new MergeConflicts({ path: "/wt", baseBranch: "main" }))).toContain("main と競合するため");
  expect(formatApiError(new Error("socket closed"))).toBe("socket closed");
  expect(formatApiError({ _tag: "Unheard", message: "odd" })).toBe("odd");
  expect(formatApiError("plain")).toBe("plain");
});

test("failureMessage shows a CommandError's message, and a defect as it is", () => {
  expect(failureMessage(Cause.fail(new CommandError({ message: "down" })))).toBe("down");
  expect(failureMessage(Cause.die(new Error("bug")))).toContain("bug");
});
