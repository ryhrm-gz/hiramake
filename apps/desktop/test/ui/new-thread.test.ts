import { expect, test } from "bun:test";
import { defaultSettings, type Settings } from "@hiramake/protocol";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { AppNoDeps } from "../../src/renderer/components/app/App";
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
} from "../../src/renderer/services/Commands";
import { DesktopBridge } from "../../src/renderer/services/DesktopBridge";
import { liveThreadsLayer, liveWorkspaceLayer } from "../../src/renderer/fixtures/live";
import { sampleProviderCatalog } from "../../src/renderer/fixtures/workspace";
import {
  NewThreadConfigRow,
  NewThreadConfigRowEvents,
  NewThreadPanelEvents,
  NewThreadPanelNoDeps,
} from "../../src/renderer/components/thread/NewThreadPanel";
import { SelectMenu } from "../../src/renderer/components/kit/SelectMenu";
import { ProviderModels } from "../../src/renderer/services/ProviderQueries";
import { PromptInput } from "../../src/renderer/components/thread/PromptInput";
import { EditPrompt } from "../../src/renderer/components/thread/lib/PromptEditor";
import { PromptInputEvents } from "../../src/renderer/components/thread/lib/PromptInputModel";
import { typedPrompt } from "../prompt-editor";
import { makeProject, makeWorkspace } from "./lib/builders";
import { unusedGitLayers, unusedTerminalLayers } from "./lib/layers";
import { childProps, pick, selectValues, showing } from "./lib/scene";

test("NewThreadConfigRow renders provider, model, effort selects and loading/default states", () => {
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

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(NewThreadConfigRow, {
      provider: "claude",
      model: "",
      effort: "",
      starting: false,
      agentsSettings,
      providerCatalog: sampleProviderCatalog,
      modelsLoading: false,
    });

    const providerSelect = HtmlLocator.role("combobox", { name: "Provider" });
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" });
    const effortSelect = HtmlLocator.role("combobox", { name: "Effort" });

    // Permission mode select is removed from NewThreadPanel
    s.expect(HtmlLocator.role("combobox", { name: "権限モード" })).toBeAbsent();
    expect(selectValues(s, "model", "Model")).toEqual(["opus", "sonnet", "haiku"]);
    s.expect(modelSelect).toHaveText(showing("Opus 5.5")).expect(effortSelect).toHaveText(showing("Extra High"));

    // Switching to sonnet clamps xhigh -> high; switching to haiku hides effort select
    s.childEmit(SelectMenu, "model", pick("sonnet"))
      .emitted(NewThreadConfigRowEvents.ChangedModel({ value: "sonnet" }))
      .props({
        provider: "claude",
        model: "sonnet",
        effort: "",
        starting: false,
        agentsSettings,
        providerCatalog: sampleProviderCatalog,
        modelsLoading: false,
      })
      .expect(effortSelect)
      .toHaveText(showing("High"))
      .props({
        provider: "claude",
        model: "haiku",
        effort: "",
        starting: false,
        agentsSettings,
        providerCatalog: sampleProviderCatalog,
        modelsLoading: false,
      })
      .expect(effortSelect)
      .toBeAbsent();

    s.childEmit(SelectMenu, "provider", pick("antigravity"))
      .emitted(NewThreadConfigRowEvents.ChangedProvider({ provider: "antigravity" }))
      .props({
        provider: "antigravity",
        model: "",
        effort: "",
        starting: false,
        agentsSettings,
        providerCatalog: sampleProviderCatalog,
        modelsLoading: false,
      })
      .expect(providerSelect)
      .toHaveText(showing("Antigravity"));
    expect(selectValues(s, "model", "Model")).toEqual([
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-pro-orchestrator-neon",
    ]);
    s.expect(effortSelect).toHaveText(showing("High"));

    // Loading / unavailable catalog fallback
    s.props({
      provider: "claude",
      model: "",
      effort: "",
      starting: false,
      agentsSettings: defaultSettings.agents,
      modelsLoading: true,
    })
      .expect(modelSelect)
      .toBeDisabled()
      .expect(modelSelect)
      .toHaveText(showing("読み込み中…"))
      .props({
        provider: "claude",
        model: "",
        effort: "",
        starting: false,
        agentsSettings: defaultSettings.agents,
        modelsLoading: false,
      })
      .expect(modelSelect)
      .toBeDisabled(false)
      .expect(modelSelect)
      .toHaveText(showing("デフォルト"));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("NewThreadPanel switches provider, updates model and effort selects from settings and catalog, sends without permissionMode, and emits Started", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(NewThreadPanelNoDeps, {
      cwd: "/workspace",
      title: "workspace · main",
      connected: true,
      agentsSettings: {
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
      },
      providerCatalog: sampleProviderCatalog,
    });
    const sendBtn = HtmlLocator.role("button", { name: "送信" });

    s.expect(sendBtn)
      .toBeDisabled()
      .childEmit(NewThreadConfigRow, NewThreadConfigRowEvents.ChangedProvider({ provider: "antigravity" }))
      .childEmit(NewThreadConfigRow, NewThreadConfigRowEvents.ChangedEffort({ value: "xhigh" }))
      .childEmit(NewThreadConfigRow, NewThreadConfigRowEvents.ChangedModel({ value: "gemini-4-carbon" }));
    expect(childProps(s, NewThreadConfigRow)).toMatchObject({
      provider: "antigravity",
      model: "gemini-4-carbon",
      effort: "xhigh",
    });

    expect(childProps(s, PromptInput)).toMatchObject({
      cwd: "/workspace",
      provider: "antigravity",
      sendKey: "mod-enter",
      variant: "start",
    });

    s.childEmit(PromptInput, PromptInputEvents.Updated({ value: "Inspect repo" }))
      .expect(sendBtn)
      .toBeDisabled(false)
      .childEmit(PromptInput, PromptInputEvents.Submitted())
      .expectExact(StartThread);
    expect(s.pending[0]?.command.args).toEqual({
      provider: "antigravity",
      cwd: "/workspace",
      model: "gemini-4-carbon",
      effort: "high",
      initialMessage: { text: "Inspect repo" },
    });
    s.resolve(StartThread, { threadId: "t-agy" }).emitted(NewThreadPanelEvents.Started({ threadId: "t-agy" }));
    expect(childProps(s, PromptInput).value).toBe("");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("NewThreadPanel shows loading/default option when catalog is unavailable", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(NewThreadPanelNoDeps, {
      cwd: "/workspace",
      title: "workspace · main",
      connected: true,
      modelsLoading: true,
    });
    expect(childProps(s, NewThreadConfigRow).modelsLoading).toBe(true);
    s.props({ cwd: "/workspace", title: "workspace · main", connected: true, modelsLoading: false });
    expect(childProps(s, NewThreadConfigRow).modelsLoading).toBe(false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("NewThreadPanel preserves draft on StartThread failure", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(NewThreadPanelNoDeps, {
      cwd: "/workspace",
      title: "workspace · main",
      connected: true,
      sendKey: "enter",
    });
    expect(childProps(s, PromptInput).sendKey).toBe("enter");

    s.childEmit(PromptInput, PromptInputEvents.Updated({ value: "First line" }))
      .click(HtmlLocator.role("button", { name: "送信" }))
      .expectExact(StartThread)
      .fail(StartThread, new CommandError({ message: "Provider down" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/Provider down/);
    expect(childProps(s, PromptInput).value).toBe("First line");
    s.click(HtmlLocator.role("button", { name: "エラーを閉じる" }))
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent()
      .childEmit(PromptInput, PromptInputEvents.Submitted())
      .expectExact(StartThread)
      .resolve(StartThread, { threadId: "t1" })
      .emitted(NewThreadPanelEvents.Started({ threadId: "t1" }));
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
    DesktopBridge.layer({
      serverUrl: "http://127.0.0.1:4100",
      serverToken: "token",
      defaultCwd: "/tmp",
      homeDir: null,
    }),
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
    const modelSelect = HtmlLocator.role("combobox", { name: "Model" });
    const sendBtn = HtmlLocator.role("button", { name: "送信" });

    yield* play.expect(HtmlLocator.role("heading", { name: "my-app · main" })).toExist();
    yield* play.click(modelSelect);
    yield* play.click(HtmlLocator.role("option", { name: "Sonnet 5.5" }));
    yield* play.expect(modelSelect).toHaveText(showing("Sonnet 5.5"));
    yield* play.mounted(EditPrompt, typedPrompt("Build sidebar"));
    yield* play.click(sendBtn);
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
