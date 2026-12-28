import { describe, expect, test } from "bun:test";
import { BaseBranchNotFound, MergeConflicts } from "@hiramake/protocol";
import { Cause, Effect, Layer, Result } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import {
  AddProject,
  AddProjectResult,
  CommandError,
  ConfirmDeleteThread,
  ConfirmDialog,
  ConfirmInitGit,
  type ConfirmOptions,
  ConfirmRemoveProject,
  ConfirmRemoveWorktree,
  ConfirmSkipTeardown,
  ConfirmRewindThread,
  CreateProject,
  DiscardWorktree,
  RemoveWorktree,
  WorktreeRemovalResult,
  failureMessage,
  formatApiError,
  OpenInEditor,
  OpenInTerminal,
  PickDirectory,
  PickNewFolder,
  RespondToApproval,
  RewindThread,
  SendTurn,
  StartThread,
} from "../src/services/Commands";
import { HiramakeClient } from "../src/services/HiramakeClient";
import { workbenchConnection } from "../src/fixtures/connection";

/** A server that answers every request with `body`, and the requests it got. */
const fakeServer = (status: number, body?: unknown) => {
  const requests: Array<{
    readonly method: string;
    readonly path: string;
    readonly search: string;
    readonly auth: string | undefined;
    readonly body: unknown;
  }> = [];
  const layer = HiramakeClient.layer.pipe(
    Layer.provide(workbenchConnection),
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((req, url) =>
          Effect.sync(() => {
            requests.push({
              method: req.method,
              path: url.pathname,
              search: url.search,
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
  /** What the dialog is given by `confirm`, which gets the answer of the user. */
  const asked = async (
    confirm: (layer: Layer.Layer<never>) => Effect.Effect<boolean>,
    answer = true,
  ): Promise<ConfirmOptions> => {
    const shown: Array<ConfirmOptions> = [];
    const layer = Layer.succeed(ConfirmDialog, {
      ask: (options) =>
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
      readonly merged?: boolean;
    }) =>
      asked((dialog) =>
        ConfirmRemoveWorktree.make({ branch: "feat/login", merged: false, ...args }).effect.pipe(
          Effect.provide(ConfirmRemoveWorktree.layer.pipe(Layer.provide(dialog))),
        ),
      );

    const everything = await ask({ threadCount: 2, deleteThreads: true, deleteBranch: true });
    expect(everything.message).toBe("Worktree「feat/login」を削除しますか？");
    expect(everything.detail).toContain("未コミットの変更を含めて削除されます");
    expect(everything.detail).toContain("ローカルブランチ「feat/login」も未マージのコミットを含めて削除されます");
    expect(everything.detail).toContain("2 件のスレッドも削除されます");

    const merged = await ask({ threadCount: 2, deleteThreads: true, deleteBranch: true, merged: true });
    expect(merged.detail).toBe(
      "プルリクエストはマージ済みです。Worktree のフォルダは削除されます。ローカルブランチ「feat/login」も削除されます。2 件のスレッドも削除されます。",
    );

    const kept = await ask({ threadCount: 1, deleteThreads: false, deleteBranch: false });
    expect(kept.detail).toContain("ブランチ「feat/login」は残ります");
    expect(kept.detail).toContain("1 件のスレッドはプロジェクトフォルダの履歴に読み取り専用として残ります");

    const empty = await ask({ threadCount: 0, deleteThreads: true, deleteBranch: true });
    expect(empty.detail).not.toContain("スレッド");
  });

  test("a failed teardown is shown with the end of its output", async () => {
    const ask = (output: string) =>
      asked((dialog) =>
        ConfirmSkipTeardown.make({ branch: "feat/login", message: "終了コード 1", output }).effect.pipe(
          Effect.provide(ConfirmSkipTeardown.layer.pipe(Layer.provide(dialog))),
        ),
      );
    const { message, detail } = await ask(Array.from({ length: 20 }, (_, i) => `line ${i}\n`).join(""));
    expect(message).toBe("クリーンアップに失敗しました。このまま Worktree「feat/login」を削除しますか？");
    expect(detail).toStartWith("終了コード 1\n\nline 12\n");
    expect(detail).toEndWith("line 19\n\n続けると、クリーンアップを実行せずに削除します。");
    expect((await ask("")).detail).toBe("終了コード 1\n\n続けると、クリーンアップを実行せずに削除します。");
  });

  test("deleting a thread shortens a long title by characters, and warns of a running turn", async () => {
    const ask = (title: string, running: boolean) =>
      asked((dialog) =>
        ConfirmDeleteThread.make({ title, running }).effect.pipe(
          Effect.provide(ConfirmDeleteThread.layer.pipe(Layer.provide(dialog))),
        ),
      );

    const idle = await ask("𠮷".repeat(60), false);
    expect(idle.message).toBe(`スレッド「${"𠮷".repeat(60)}」を削除しますか？`);
    expect(idle.detail).not.toContain("中断");

    const running = await ask("𠮷".repeat(61), true);
    expect(running.message).toBe(`スレッド「${"𠮷".repeat(60)}…」を削除しますか？`);
    expect(running.detail).toContain("実行中の処理は中断されます");
  });

  test("going back in a thread says what becomes of the folder, as the server tells", async () => {
    const ask = (changedFiles: number | null) => {
      const server = fakeServer(200, { changedFiles });
      return asked((dialog) =>
        ConfirmRewindThread.make({ threadId: "t1", turnId: "turn-2" }).effect.pipe(
          Effect.provide(ConfirmRewindThread.layer.pipe(Layer.provide(Layer.merge(dialog, server.layer)))),
          Effect.orDie,
        ),
      ).then((options) => ({ ...options, requests: server.requests }));
    };
    const changed = await ask(3);
    expect(changed.requests).toMatchObject([{ method: "GET", path: "/threads/t1/rewind" }]);
    expect(changed.message).toBe("このメッセージの前まで巻き戻しますか？");
    expect(changed.detail).toContain("スレッドから削除されます");
    expect(changed.detail).toContain("フォルダの 3 個のファイルが、このメッセージを送ったときの状態に戻ります");
    expect(changed.detail).toContain("元に戻せません");
    expect((await ask(0)).detail).toContain("このメッセージを送ったときから変わっていません");
    expect((await ask(null)).detail).toContain("記録されていないため、いまのまま残ります");
    expect(`${changed.message}${changed.detail}`).not.toContain("会話");
  });

  test("making a folder a repository names the one it is in", async () => {
    const ask = (outerRepository: string | null) =>
      asked((dialog) =>
        ConfirmInitGit.make({ name: "app", outerRepository }).effect.pipe(
          Effect.provide(ConfirmInitGit.layer.pipe(Layer.provide(dialog))),
        ),
      );
    expect((await ask(null)).message).toContain("「app」");
    expect((await ask(null)).detail).not.toContain("別の Git リポジトリ");
    expect((await ask("/repo")).detail).toContain("/repo");
  });

  test("removing a project gives back that the user declined", async () => {
    const options = await asked(
      (dialog) =>
        ConfirmRemoveProject.make({ name: "hiramake" }).effect.pipe(
          Effect.provide(ConfirmRemoveProject.layer.pipe(Layer.provide(dialog))),
        ),
      false,
    );
    expect(options.message).toBe("プロジェクト「hiramake」を削除しますか？");
  });
});

test("what the server's machine does is asked of the server, which tells why it could not", async () => {
  const run = (server: ReturnType<typeof fakeServer>) =>
    Effect.all([
      Effect.result(PickDirectory.make().effect),
      Effect.result(PickNewFolder.make().effect),
      Effect.result(OpenInEditor.make({ path: "/repo" }).effect),
      Effect.result(OpenInTerminal.make({ path: "/repo" }).effect),
    ]).pipe(
      Effect.provide(
        Layer.mergeAll(PickDirectory.layer, PickNewFolder.layer, OpenInEditor.layer, OpenInTerminal.layer).pipe(
          Layer.provide(server.layer),
        ),
      ),
      Effect.runPromise,
    );

  const picking = fakeServer(200, { path: "/repo" });
  expect((await run(picking)).slice(0, 2)).toEqual([Result.succeed("/repo"), Result.succeed("/repo")]);
  expect(picking.requests).toMatchObject([
    { method: "POST", path: "/host/pick-directory" },
    { method: "POST", path: "/host/pick-new-folder" },
    { method: "POST", path: "/host/open-in-editor", body: { path: "/repo" } },
    { method: "POST", path: "/host/open-in-terminal", body: { path: "/repo" } },
  ]);

  const failure = Result.fail(new CommandError({ message: "not installed" }));
  const failing = fakeServer(500, { _tag: "HostActionFailed", message: "not installed" });
  expect(await run(failing)).toEqual([failure, failure, failure, failure]);
});

describe("requests to the server", () => {
  test("StartThread leaves out the model and effort that are the provider's defaults", async () => {
    const server = fakeServer(200, { threadId: "t1" });
    const start = (model: string | null, effort: "high" | null) =>
      StartThread.make({ provider: "claude", cwd: "/repo", model, effort, initialMessage: { text: "go" } }).effect;
    await Effect.all([start(null, null), start("opus", "high")]).pipe(
      Effect.provide(StartThread.layer.pipe(Layer.provide(server.layer))),
      Effect.runPromise,
    );
    const defaults = { provider: "claude", cwd: "/repo", initialMessage: { text: "go" } };
    expect(server.requests.map(({ body }) => body)).toEqual([defaults, { ...defaults, model: "opus", effort: "high" }]);
    expect(server.requests[0]).toMatchObject({ method: "POST", path: "/threads", auth: "Bearer token" });
  });

  test("RewindThread names the turn to go back to, and no question is asked where the server can't tell", async () => {
    const server = fakeServer(204);
    await RewindThread.make({ threadId: "t1", turnId: "turn-2" }).effect.pipe(
      Effect.provide(RewindThread.layer.pipe(Layer.provide(server.layer))),
      Effect.runPromise,
    );
    expect(server.requests).toMatchObject([{ method: "POST", path: "/threads/t1/rewind", body: { turnId: "turn-2" } }]);

    const gone = fakeServer(404, { _tag: "TurnNotFound", threadId: "t1", turnId: "turn-2" });
    const refused = await ConfirmRewindThread.make({ threadId: "t1", turnId: "turn-2" }).effect.pipe(
      Effect.provide(ConfirmRewindThread.layer.pipe(Layer.provide(gone.layer))),
      Effect.flip,
      Effect.runPromise,
    );
    expect(refused.message).toBe("このメッセージはすでにスレッドにありません");
  });

  test("RespondToApproval sends the reason, option and answers only when there are any", async () => {
    const server = fakeServer(204);
    const args = { threadId: "t1", requestId: "req-1" };
    await Effect.all([
      RespondToApproval.make({ ...args, decision: "allow", message: null }).effect,
      RespondToApproval.make({ ...args, decision: "deny", message: "危険", optionId: "reject" }).effect,
      RespondToApproval.make({ ...args, decision: "allow", message: "", answers: { "Which?": "A" } }).effect,
    ]).pipe(Effect.provide(RespondToApproval.layer.pipe(Layer.provide(server.layer))), Effect.runPromise);
    expect(server.requests[0]?.path).toBe("/threads/t1/approvals/req-1");
    expect(server.requests.map(({ body }) => body)).toEqual([
      { decision: "allow" },
      { decision: "deny", message: "危険", optionId: "reject" },
      { decision: "allow", answers: { "Which?": "A" } },
    ]);
  });

  test("RemoveWorktree tells of a teardown that failed, and leaves it out when told to", async () => {
    const remove = (server: ReturnType<typeof fakeServer>, skipTeardown: boolean) =>
      Effect.runPromise(
        RemoveWorktree.make({ path: "/wt", skipTeardown }).effect.pipe(
          Effect.provide(RemoveWorktree.layer.pipe(Layer.provide(server.layer))),
        ),
      );
    const failing = fakeServer(500, { _tag: "WorktreeTeardownFailed", path: "/wt", message: "exit 1", output: "busy" });
    expect(await remove(failing, false)).toEqual(
      WorktreeRemovalResult.TeardownFailed({ message: "exit 1", output: "busy" }),
    );
    const removing = fakeServer(200, {});
    expect(await remove(removing, true)).toEqual(WorktreeRemovalResult.Removed({ branchError: null }));
    expect([failing, removing].map(({ requests }) => requests[0]?.search)).toEqual([
      "?path=%2Fwt",
      "?path=%2Fwt&skipTeardown=true",
    ]);
  });

  test("DiscardWorktree tells a worktree in use from one that could not be removed", async () => {
    const discard = (server: ReturnType<typeof fakeServer>) =>
      DiscardWorktree.make({ path: "/wt" }).effect.pipe(
        Effect.provide(DiscardWorktree.layer.pipe(Layer.provide(server.layer))),
      );
    expect(
      await Effect.runPromise(discard(fakeServer(409, { _tag: "WorktreeInUse", path: "/wt", use: "changes" }))),
    ).toEqual(WorktreeRemovalResult.InUse({ use: "changes" }));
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
      new CommandError({ message: "このスレッドはすでに実行中です" }),
    );

    const create = CreateProject.make({ cwd: "/tmp/x" }).effect.pipe(
      Effect.provide(
        CreateProject.layer.pipe(Layer.provide(fakeServer(409, { _tag: "ProjectFolderExists", cwd: "/tmp/x" }).layer)),
      ),
    );
    expect((await Effect.runPromise(Effect.flip(create))).message).toContain("すでにあります");
  });

  test("AddProject tells a folder without git from one that could not be added", async () => {
    const add = (server: ReturnType<typeof fakeServer>) =>
      AddProject.make({ cwd: "/x", initGit: false }).effect.pipe(
        Effect.provide(AddProject.layer.pipe(Layer.provide(server.layer))),
      );
    const needsGit = fakeServer(422, { _tag: "ProjectNeedsGit", cwd: "/x", outerRepository: null });
    expect(await Effect.runPromise(add(needsGit))).toEqual(
      AddProjectResult.NeedsGit({ cwd: "/x", outerRepository: null }),
    );
    const failed = fakeServer(500, { _tag: "ProjectSetupFailed", cwd: "/x", message: "disk full" });
    expect((await Effect.runPromise(Effect.flip(add(failed)))).message).toContain("disk full");
  });
});

test("formatApiError explains the server's errors", () => {
  expect(formatApiError(new MergeConflicts({ path: "/wt", baseBranch: "main" }))).toContain("main と競合するため");
  expect(formatApiError(new BaseBranchNotFound({ path: "/wt" }))).toContain("分岐元ブランチが見つかりません");
});

test("failureMessage shows a CommandError's message, and a defect as it is", () => {
  expect(failureMessage(Cause.fail(new CommandError({ message: "down" })))).toBe("down");
  expect(failureMessage(Cause.die(new Error("bug")))).toContain("bug");
});
