import { describe, expect, test } from "bun:test";
import { BaseBranchNotFound, MergeConflicts } from "@hiramake/protocol";
import { Cause, Effect, Layer, Result } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import {
  AddRepository,
  AddRepositoryResult,
  CommandError,
  ConfirmDeleteThread,
  ConfirmDialog,
  ConfirmInitGit,
  type ConfirmOptions,
  ConfirmRemoveRepository,
  ConfirmRemoveWorktree,
  ConfirmSkipTeardown,
  ConfirmRewindThread,
  CreateRepository,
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
    expect(everything.message).toBe('Delete worktree "feat/login"?');
    expect(everything.detail).toContain("along with any uncommitted changes");
    expect(everything.detail).toContain(
      'Local branch "feat/login" will also be deleted, including any unmerged commits.',
    );
    expect(everything.detail).toContain("2 threads will also be deleted.");

    const merged = await ask({ threadCount: 2, deleteThreads: true, deleteBranch: true, merged: true });
    expect(merged.detail).toBe(
      'The pull request is merged. The worktree folder will be deleted. Local branch "feat/login" will also be deleted. 2 threads will also be deleted.',
    );

    const kept = await ask({ threadCount: 1, deleteThreads: false, deleteBranch: false });
    expect(kept.detail).toContain('Branch "feat/login" will be kept.');
    expect(kept.detail).toContain("1 thread will remain read-only in the repository folder's history.");

    const empty = await ask({ threadCount: 0, deleteThreads: true, deleteBranch: true });
    expect(empty.detail).not.toContain("thread");
  });

  test("a failed teardown is shown with the end of its output", async () => {
    const ask = (output: string) =>
      asked((dialog) =>
        ConfirmSkipTeardown.make({ branch: "feat/login", message: "終了コード 1", output }).effect.pipe(
          Effect.provide(ConfirmSkipTeardown.layer.pipe(Layer.provide(dialog))),
        ),
      );
    const { message, detail } = await ask(Array.from({ length: 20 }, (_, i) => `line ${i}\n`).join(""));
    expect(message).toBe('Cleanup failed. Delete worktree "feat/login" anyway?');
    expect(detail).toStartWith("終了コード 1\n\nline 12\n");
    expect(detail).toEndWith("line 19\n\nContinuing will delete the worktree without running cleanup.");
    expect((await ask("")).detail).toBe("終了コード 1\n\nContinuing will delete the worktree without running cleanup.");
  });

  test("deleting a thread shortens a long title by characters, and warns of a running turn", async () => {
    const ask = (title: string, running: boolean) =>
      asked((dialog) =>
        ConfirmDeleteThread.make({ title, running }).effect.pipe(
          Effect.provide(ConfirmDeleteThread.layer.pipe(Layer.provide(dialog))),
        ),
      );

    const idle = await ask("𠮷".repeat(60), false);
    expect(idle.message).toBe(`Delete thread "${"𠮷".repeat(60)}"?`);
    expect(idle.detail).not.toContain("interrupted");

    const running = await ask("𠮷".repeat(61), true);
    expect(running.message).toBe(`Delete thread "${"𠮷".repeat(60)}…"?`);
    expect(running.detail).toContain("The running turn will be interrupted");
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
    expect(changed.message).toBe("Rewind to before this message?");
    expect(changed.detail).toContain("removed from the thread");
    expect(changed.detail).toContain(
      "3 files in the folder will be restored to their state when this message was sent",
    );
    expect(changed.detail).toContain("cannot be undone");
    expect((await ask(0)).detail).toContain("have not changed since this message was sent");
    expect((await ask(null)).detail).toContain("no checkpoint was recorded at that time");
    expect(`${changed.message}${changed.detail}`).not.toContain("conversation");
  });

  test("making a folder a repository names the one it is in", async () => {
    const ask = (outerRepository: string | null) =>
      asked((dialog) =>
        ConfirmInitGit.make({ name: "app", outerRepository }).effect.pipe(
          Effect.provide(ConfirmInitGit.layer.pipe(Layer.provide(dialog))),
        ),
      );
    expect((await ask(null)).message).toContain('"app"');
    expect((await ask(null)).detail).not.toContain("another Git repository");
    expect((await ask("/repo")).detail).toContain("/repo");
  });

  test("removing a repository gives back that the user declined", async () => {
    const options = await asked(
      (dialog) =>
        ConfirmRemoveRepository.make({ name: "hiramake" }).effect.pipe(
          Effect.provide(ConfirmRemoveRepository.layer.pipe(Layer.provide(dialog))),
        ),
      false,
    );
    expect(options.message).toBe('Remove "hiramake" from the list?');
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
    expect(refused.message).toBe("This message is no longer in the thread");
  });

  test("RespondToApproval sends the reason, option and answers only when there are any", async () => {
    const server = fakeServer(204);
    const args = { threadId: "t1", requestId: "req-1" };
    const content = { team: "app", points: 3, notify: false, tags: ["x"] };
    await Effect.all([
      RespondToApproval.make({ ...args, decision: "allow", message: null }).effect,
      RespondToApproval.make({ ...args, decision: "deny", message: "危険", optionId: "reject" }).effect,
      RespondToApproval.make({ ...args, decision: "allow", message: "", answers: { "Which?": "A" } }).effect,
      RespondToApproval.make({ ...args, decision: "allow", message: null, content }).effect,
    ]).pipe(Effect.provide(RespondToApproval.layer.pipe(Layer.provide(server.layer))), Effect.runPromise);
    expect(server.requests[0]?.path).toBe("/threads/t1/approvals/req-1");
    expect(server.requests.map(({ body }) => body)).toEqual([
      { decision: "allow" },
      { decision: "deny", message: "危険", optionId: "reject" },
      { decision: "allow", answers: { "Which?": "A" } },
      { decision: "allow", content },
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
      "Could not delete worktree: fatal: locked",
    );
  });

  test("a refused request fails with what the user can read", async () => {
    const send = SendTurn.make({ threadId: "t1", message: { text: "go" } }).effect.pipe(
      Effect.provide(
        SendTurn.layer.pipe(Layer.provide(fakeServer(409, { _tag: "TurnInProgress", threadId: "t1" }).layer)),
      ),
    );
    expect(await Effect.runPromise(Effect.flip(send))).toEqual(
      new CommandError({ message: "This thread is already running" }),
    );

    const create = CreateRepository.make({ cwd: "/tmp/x" }).effect.pipe(
      Effect.provide(
        CreateRepository.layer.pipe(
          Layer.provide(fakeServer(409, { _tag: "RepositoryFolderExists", cwd: "/tmp/x" }).layer),
        ),
      ),
    );
    expect((await Effect.runPromise(Effect.flip(create))).message).toContain("already exists");
  });

  test("AddRepository tells a folder without git from one that could not be added", async () => {
    const add = (server: ReturnType<typeof fakeServer>) =>
      AddRepository.make({ cwd: "/x", initGit: false }).effect.pipe(
        Effect.provide(AddRepository.layer.pipe(Layer.provide(server.layer))),
      );
    const needsGit = fakeServer(422, { _tag: "RepositoryNeedsGit", cwd: "/x", outerRepository: null });
    expect(await Effect.runPromise(add(needsGit))).toEqual(
      AddRepositoryResult.NeedsGit({ cwd: "/x", outerRepository: null }),
    );
    const failed = fakeServer(500, { _tag: "RepositorySetupFailed", cwd: "/x", message: "disk full" });
    expect((await Effect.runPromise(Effect.flip(add(failed)))).message).toContain("disk full");
  });
});

test("formatApiError explains the server's errors", () => {
  expect(formatApiError(new MergeConflicts({ path: "/wt", baseBranch: "main" }))).toContain("conflicts with main");
  expect(formatApiError(new BaseBranchNotFound({ path: "/wt" }))).toContain(
    "Base branch for this worktree was not found",
  );
  expect(formatApiError(new MergeConflicts({ path: "/wt", baseBranch: "main" }), "ja")).toContain(
    "main と競合するため",
  );
  expect(formatApiError(new BaseBranchNotFound({ path: "/wt" }), "ja")).toContain("ベースブランチが見つかりません");
});

test("failureMessage shows a CommandError's message, and a defect as it is", () => {
  expect(failureMessage(Cause.fail(new CommandError({ message: "down" })))).toBe("down");
  expect(failureMessage(Cause.die(new Error("bug")))).toContain("bug");
});
