import { expect, test } from "bun:test";
import type { Settings } from "@hiramake/protocol";
import { ComposerAction, type ComposerState } from "@hiramake/protocol/window";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { AppNoDeps } from "../../src/components/app/App";
import { autoTabId } from "../../src/components/app/lib/tabs";
import {
  AddProject,
  CommandError,
  ConfirmDeleteThread,
  ConfirmRemoveProject,
  ConfirmRemoveWorktree,
  CreateWorktree,
  DeleteThread,
  DiscardWorktree,
  PickDirectory,
  RemoveProject,
  RemoveWorktree,
  RunWorktreeSetup,
  StartThread,
} from "../../src/services/Commands";
import { testConnection } from "../connection";
import { liveThreadsLayer, liveWorkspaceLayer } from "../../src/fixtures/live";
import { sampleProviderCatalog } from "../../src/fixtures/workspace";
import {
  NewThreadPanelEvents,
  NewThreadPanelMessage,
  NewThreadPanelNoDeps,
} from "../../src/components/thread/NewThreadPanel";
import { WorktreeBranchNoDeps } from "../../src/components/git/WorktreeBranch";
import { ProviderModels, RefreshProviderModels } from "../../src/services/ProviderQueries";
import { act, shownComposer, typed } from "../composer";
import { makeProject, makeWorkspace } from "./lib/builders";
import { unusedGitLayers, unusedTerminalLayers } from "./lib/layers";
import { childProps } from "./lib/scene";

const agentsSettings: Settings["agents"] = {
  claude: {
    permissionMode: "acceptEdits",
    defaultModel: "opus",
    defaultEffort: "xhigh",
    visibleModels: ["opus", "sonnet", "haiku"],
  },
  antigravity: {
    permissionMode: "auto",
    defaultModel: null,
    defaultEffort: null,
    visibleModels: ["gemini-4-neon", "gemini-4-carbon", "gemini-pro-orchestrator-neon"],
  },
};
const props = {
  id: "new-1",
  cwd: "/workspace",
  branch: "main",
  connected: true,
  agentsSettings,
  providerCatalog: sampleProviderCatalog,
};

/** A new thread's panel, and what the user does in its composer. */
const makeScene = (given: Parameters<typeof HtmlScene.make<typeof NewThreadPanelNoDeps>>[1] = props) =>
  Effect.map(HtmlScene.make(NewThreadPanelNoDeps, given), (s) => {
    shownComposer(s);
    const act = (action: ComposerAction) => s.subscription('composer:"new-1"', NewThreadPanelMessage.Acted({ action }));
    return { s, act, shown: () => shownComposer(s) };
  });

const values = ({ agents }: ComposerState) =>
  Object.fromEntries(agents.map(({ provider, models }) => [provider, models.map(({ value }) => value)]));

test("NewThreadPanel offers the models and efforts of the settings and the catalog", () => {
  Effect.gen(function* () {
    const { s, act, shown } = yield* makeScene();
    expect(shown()).toMatchObject({ variant: "start", cwd: "/workspace", provider: "claude", turnStartedAt: null });
    expect(values(shown())).toEqual({
      claude: ["opus", "sonnet", "haiku"],
      antigravity: ["gemini-4-neon", "gemini-4-carbon", "gemini-pro-orchestrator-neon"],
    });
    expect([shown().model, shown().effort?.value]).toEqual(["opus", "xhigh"]);
    expect(childProps(s, WorktreeBranchNoDeps, "branch")).toMatchObject({ path: "/workspace", branch: "main" });

    // Sonnet has no xhigh, and Haiku no levels at all.
    act(ComposerAction.PickedModel({ provider: "claude", value: "sonnet" }));
    expect(shown().effort?.value).toBe("high");
    act(ComposerAction.PickedModel({ provider: "claude", value: "haiku" }));
    expect(shown().effort).toBeNull();

    act(ComposerAction.PickedModel({ provider: "antigravity", value: "gemini-4-carbon" }));
    expect(shown()).toMatchObject({ provider: "antigravity", model: "gemini-4-carbon" });
    expect(shown().effort?.value).toBe("high");

    const bare = { id: "new-1", cwd: "/workspace", connected: true };
    s.props({ ...bare, modelsLoading: true });
    expect(shown().model).toBe("");
    expect(shown().agents[0]?.models).toEqual([{ value: "", label: "読み込み中…", resolved: null }]);
    s.props({ ...bare, modelsLoading: false });
    expect(shown().agents[0]?.models).toEqual([{ value: "", label: "デフォルト", resolved: null }]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("NewThreadPanel starts a thread with what is picked, and emits Started", () => {
  Effect.gen(function* () {
    const { s, act, shown } = yield* makeScene();
    act(ComposerAction.Submitted({ followUp: "steer" })).expectNone();
    act(ComposerAction.PickedModel({ provider: "antigravity", value: "gemini-4-neon" }));
    act(ComposerAction.PickedEffort({ value: "xhigh" }));
    act(ComposerAction.PickedModel({ provider: "antigravity", value: "gemini-4-carbon" }));
    act(typed("Inspect repo"));
    act(ComposerAction.Submitted({ followUp: "steer" })).expectExact(StartThread);
    expect(s.pending[0]?.command.args).toEqual({
      provider: "antigravity",
      cwd: "/workspace",
      model: "gemini-4-carbon",
      effort: "high",
      initialMessage: { text: "Inspect repo" },
    });
    expect(shown()).toMatchObject({ sending: true, modelFixed: true });
    s.resolve(StartThread, { threadId: "t-agy" }).emitted(NewThreadPanelEvents.Started({ threadId: "t-agy" }));
    expect(shown().draft.text).toBe("");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("NewThreadPanel keeps the draft and its files when the thread does not start", () => {
  Effect.gen(function* () {
    const { s, act, shown } = yield* makeScene();
    const alert = HtmlLocator.role("alert");
    act(typed("First line"));
    act(ComposerAction.AddedFile({ key: "a", name: "a.log" }));
    act(ComposerAction.UploadedFile({ key: "a", attachment: { id: "id-a", name: "a.log", mimeType: "", size: 1 } }));
    act(ComposerAction.Submitted({ followUp: "steer" })).expectExact(StartThread);
    expect(s.pending[0]?.command.args).toMatchObject({
      initialMessage: { text: "First line", attachmentIds: ["id-a"] },
    });
    s.fail(StartThread, new CommandError({ message: "Provider down" })).expect(alert).toHaveText(/Provider down/);
    expect(shown().draft).toMatchObject({ text: "First line", attachments: [{ key: "a" }] });
    s.click(HtmlLocator.role("button", { name: "エラーを閉じる" })).expect(alert).toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("NewThreadPanel says why a file is not attached", () => {
  Effect.gen(function* () {
    const { s, act, shown } = yield* makeScene();
    const alert = HtmlLocator.role("alert");
    act(ComposerAction.RejectedFiles({ message: "too large" }));
    s.expect(alert).toHaveText(/too large/);
    act(ComposerAction.AddedFile({ key: "a", name: "a.log" }));
    s.expect(alert).toBeAbsent();
    act(ComposerAction.FailedUpload({ key: "a", message: "down" }));
    s.expect(alert).toHaveText(/down/);
    expect(shown().draft.attachments).toEqual([]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App submits NewThreadPanel through HiramakeClient POST /threads with initialMessage", async () => {
  const requests: Array<{ method: string; url: string; body: unknown }> = [];
  const fakeWorkspace = makeWorkspace({
    lastSeq: 1,
    projects: new Map([["/tmp/my-app", makeProject("/tmp/my-app", { addedSeq: 1 })]]),
  });

  const AppTest = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        liveWorkspaceLayer(fakeWorkspace),
        liveThreadsLayer(() => []),
        ProviderModels.toLayer(() => Effect.succeed({ providers: sampleProviderCatalog })),
        RefreshProviderModels.toLayer(() => Effect.void),
        AddProject.toLayer(({ cwd }) => Effect.succeed({ cwd, seq: 1 })),
        RemoveProject.toLayer(({ cwd }) => Effect.succeed({ cwd })),
        CreateWorktree.toLayer(() => Effect.die("unused")),
        RemoveWorktree.toLayer(() => Effect.die("unused")),
        DiscardWorktree.toLayer(() => Effect.die("unused")),
        RunWorktreeSetup.toLayer(() => Effect.die("unused")),
        ConfirmRemoveProject.toLayer(() => Effect.succeed(false)),
        ConfirmRemoveWorktree.toLayer(() => Effect.succeed(false)),
        ConfirmDeleteThread.toLayer(() => Effect.succeed(false)),
        DeleteThread.toLayer(() => Effect.die("unused")),
        PickDirectory.toLayer(() => Effect.succeed(null)),
        unusedGitLayers,
        unusedTerminalLayers,
      ),
    ),
  );

  const PlatformTest = Layer.mergeAll(
    testConnection,
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req, url) => {
        const body =
          req.body._tag === "Uint8Array"
            ? JSON.parse(req.body.text ?? new TextDecoder().decode(req.body.body))
            : undefined;
        requests.push({ method: req.method, url: url.toString(), body });
        if (req.method === "POST" && url.pathname === "/threads") {
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(JSON.stringify({ threadId: "t-created" }), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            ),
          );
        }
        return Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })));
      }),
    ),
  ).pipe(Layer.provideMerge(TestHost.layer()));

  await Effect.gen(function* () {
    const play = yield* HtmlPlay.make(AppTest, {});
    yield* play.expect(HtmlLocator.role("region", { name: "新しいスレッド" })).toExist();
    const composer = autoTabId("/tmp/my-app");
    yield* act(composer, ComposerAction.PickedModel({ provider: "claude", value: "sonnet" }));
    yield* act(composer, typed("Build sidebar"));
    yield* act(composer, ComposerAction.Submitted({ followUp: "steer" }));
    yield* play.expect(HtmlLocator.role("heading", { name: "スレッドを開始中…" })).toExist();

    expect(requests).toEqual([
      {
        method: "POST",
        url: "http://127.0.0.1:4100/threads",
        body: {
          provider: "claude",
          cwd: "/tmp/my-app",
          model: "sonnet",
          initialMessage: { text: "Build sidebar" },
        },
      },
    ]);
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise);
});
