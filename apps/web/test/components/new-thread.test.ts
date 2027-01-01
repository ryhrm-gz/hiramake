import { expect, test } from "bun:test";
import { defaultSettings, type Settings } from "@hiramake/protocol";
import {
  CommentFormAction,
  ComposerAction,
  type ComposerState,
  GitButtonAction,
  SidebarAction,
} from "@hiramake/protocol/window";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { AppNoDeps } from "../../src/components/app/App";
import { autoTabId } from "../../src/components/app/lib/panes";
import { ShowGitButton } from "../../src/components/app/lib/windowParts";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import {
  CommandError,
  ConfirmRemoveWorktree,
  CreateWorktree,
  RemoveWorktree,
  StartGitAction,
  StartThread,
  WorktreeRemovalResult,
} from "../../src/services/Commands";
import { SaveOpenTabs } from "../../src/services/OpenTabsStore";
import { providerModelsLayer } from "../../src/fixtures/commands";
import { workbenchConnection } from "../../src/fixtures/connection";
import { liveThreadsLayer, liveWorkspaceLayer } from "../../src/fixtures/live";
import { makeRepository, makeWorkspace, makeWorktree, sampleProviderCatalog } from "../../src/fixtures/workspace";
import {
  NewThreadPanel,
  NewThreadPanelEvents,
  NewThreadPanelMessage,
  NewThreadPanelNoDeps,
} from "../../src/components/thread/NewThreadPanel";
import { WorktreeBranchNoDeps } from "../../src/components/git/WorktreeBranch";
import { WorktreeGitStatus } from "../../src/services/GitQueries";
import { FollowSelection } from "../../src/components/comment/lib/FollowSelection";
import { ShowCommentForm } from "../../src/components/comment/lib/ShowCommentForm";
import { makePane, makePanes, newThreadTab, toolTab } from "../../src/fixtures/panes";
import { noOpenTabs } from "../../src/state/OpenTabs";
import { act, shownComposer, typed } from "../composer";
import { makeGitStatus } from "../../src/fixtures/git";
import { unusedGitLayers, unusedRepositoryLayers, unusedTerminalLayers } from "./lib/layers";
import { childProps, loadedModels } from "./lib/scene";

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
  grok: { permissionMode: "bypassPermissions", defaultModel: null, defaultEffort: null, visibleModels: null },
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
      grok: ["grok-4.7", "composer-2.5"],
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

    const bare = { id: "new-1", cwd: "/workspace", connected: true, agentsSettings: defaultSettings.agents };
    const standsIn = (label: string) => ({ models: [{ value: "", label, resolved: null }] });
    s.props({ ...bare, modelsLoading: ["claude"] });
    expect(shown().model).toBe("");
    expect(shown().agents).toMatchObject([standsIn("Loading…"), standsIn("Default"), standsIn("Default")]);
    s.props({ ...bare, modelsLoading: [] });
    expect(shown().agents).toMatchObject(Array(3).fill(standsIn("Default")));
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
    s.resolve(StartThread, { threadId: "t-agy" }).emitted(
      NewThreadPanelEvents.Started({ threadId: "t-agy", path: "/workspace", draftLeft: false }),
    );
    expect(shown().draft.text).toBe("");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("NewThreadPanel takes a comment made elsewhere, also while a thread starts", () => {
  Effect.gen(function* () {
    const { s, act, shown } = yield* makeScene();
    const comment = (passage: string, send: boolean) =>
      s.subscription('comments:"new-1"', NewThreadPanelMessage.Commented({ passage, comment: "why?", send }));
    comment("a", true);
    expect(shown().draft).toMatchObject({ text: "> a\n\nwhy?", submits: 1 });
    act(ComposerAction.Submitted({ followUp: "steer" })).expectExact(StartThread);
    s.keepPending(StartThread);
    comment("b", false);
    s.resolve(StartThread, { threadId: "t1" }).emitted(
      NewThreadPanelEvents.Started({ threadId: "t1", path: "/workspace", draftLeft: true }),
    );
    expect(shown().draft.text).toBe("> b\n\nwhy?");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("NewThreadPanel starts a thread for a git action with what is picked, once, and tells of a draft that is left", () => {
  Effect.gen(function* () {
    const { s, act, shown } = yield* makeScene();
    act(ComposerAction.PickedModel({ provider: "antigravity", value: "gemini-4-carbon" }));
    s.props({ ...props, gitAction: "commit" }).expectExact(StartGitAction);
    expect(s.pending[0]?.command.args).toEqual({
      path: "/workspace",
      action: "commit",
      provider: "antigravity",
      model: "gemini-4-carbon",
      effort: null,
    });
    expect(shown()).toMatchObject({ sending: true, modelFixed: true });
    // The same request, with other props changed.
    s.keepPending(StartGitAction);
    s.props({ ...props, gitAction: "commit", branch: "feat" }).expectExact(StartGitAction);
    s.fail(StartGitAction, new CommandError({ message: "Provider down" }))
      .emitted(NewThreadPanelEvents.FailedGitAction())
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/Provider down/);
    expect(shown().sending).toBe(false);

    s.props({ ...props, gitAction: null }).expectNone();
    act(typed("Next"));
    s.props({ ...props, gitAction: "commit" })
      .expectExact(StartGitAction)
      .keepPending(StartGitAction);
    act(ComposerAction.Submitted({ followUp: "steer" })).expectExact(StartGitAction);
    s.resolve(StartGitAction, { threadId: "t-git" }).emitted(
      NewThreadPanelEvents.Started({ threadId: "t-git", path: "/workspace", draftLeft: true }),
    );
    expect(shown().draft.text).toBe("Next");

    // While the draft itself starts one, there is none to start for git.
    s.props({ ...props, gitAction: null });
    act(ComposerAction.Submitted({ followUp: "steer" }))
      .expectExact(StartThread)
      .keepPending(StartThread);
    s.props({ ...props, gitAction: "commit" })
      .emitted(NewThreadPanelEvents.FailedGitAction())
      .expectExact(StartThread)
      .resolve(StartThread, { threadId: "t-next" })
      .emitted(NewThreadPanelEvents.Started({ threadId: "t-next", path: "/workspace", draftLeft: false }));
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
    s.fail(StartThread, new CommandError({ message: "Provider down" }))
      .expect(alert)
      .toHaveText(/Provider down/);
    expect(shown().draft).toMatchObject({ text: "First line", attachments: [{ key: "a" }] });
    s.click(HtmlLocator.role("button", { name: "Dismiss error" }))
      .expect(alert)
      .toBeAbsent();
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

/** The app on a repository with a changed file and no thread, and what it asks the server for. */
const makeApp = (catalog = sampleProviderCatalog) => {
  const requests: Array<{ method: string; url: string; body: unknown }> = [];
  const fakeWorkspace = makeWorkspace({
    lastSeq: 1,
    repositories: new Map([["/tmp/my-app", makeRepository("/tmp/my-app", { addedSeq: 1 })]]),
  });

  const AppTest = AppNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        liveWorkspaceLayer(fakeWorkspace),
        liveThreadsLayer(() => []),
        providerModelsLayer(catalog),
        unusedRepositoryLayers,
        unusedGitLayers,
        // In place of that of `unusedGitLayers`.
        WorktreeGitStatus.toLayer(({ path }) => Effect.succeed(makeGitStatus(path, { totalFiles: 1 }))),
        unusedTerminalLayers,
      ),
    ),
  );

  const PlatformTest = Layer.mergeAll(
    workbenchConnection,
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req, url) => {
        const body =
          req.body._tag === "Uint8Array"
            ? JSON.parse(req.body.text ?? new TextDecoder().decode(req.body.body))
            : undefined;
        requests.push({ method: req.method, url: url.toString(), body });
        if (req.method === "POST" && ["/threads", "/git/actions"].includes(url.pathname)) {
          return Effect.succeed(HttpClientResponse.fromWeb(req, Response.json({ threadId: "t-created" })));
        }
        return Effect.succeed(HttpClientResponse.fromWeb(req, new Response("", { status: 204 })));
      }),
    ),
  ).pipe(Layer.provideMerge(TestHost.layer()));
  return { AppTest, PlatformTest, requests };
};

test("App submits NewThreadPanel through HiramakeClient POST /threads with initialMessage", async () => {
  const { AppTest, PlatformTest, requests } = makeApp();
  await Effect.gen(function* () {
    const play = yield* HtmlPlay.make(AppTest, {});
    yield* play.expect(HtmlLocator.role("region", { name: "New Thread" })).toExist();
    const composer = autoTabId("/tmp/my-app");
    yield* act(composer, ComposerAction.PickedModel({ provider: "claude", value: "sonnet" }));
    yield* act(composer, typed("Build sidebar"));
    yield* act(composer, ComposerAction.Submitted({ followUp: "steer" }));
    yield* play.expect(HtmlLocator.role("status").pipe(Locator.and(Locator.text("Starting thread…")))).toExist();

    expect(requests).toEqual([
      {
        method: "POST",
        url: "http://workbench.invalid/threads",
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

test("App starts a thread with a level of the agent that has answered, while the other never does", async () => {
  const { AppTest, PlatformTest, requests } = makeApp(sampleProviderCatalog.filter((e) => e.provider === "claude"));
  await Effect.gen(function* () {
    const play = yield* HtmlPlay.make(AppTest, {});
    yield* play.expect(HtmlLocator.role("region", { name: "New Thread" })).toExist();
    const composer = autoTabId("/tmp/my-app");
    yield* act(composer, ComposerAction.PickedModel({ provider: "claude", value: "sonnet" }));
    yield* act(composer, ComposerAction.PickedEffort({ value: "high" }));
    yield* act(composer, typed("Build sidebar"));
    yield* act(composer, ComposerAction.Submitted({ followUp: "steer" }));
    yield* play.expect(HtmlLocator.role("status").pipe(Locator.and(Locator.text("Starting thread…")))).toExist();
    expect(requests).toMatchObject([{ body: { provider: "claude", model: "sonnet", effort: "high" } }]);
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise);
});

test("App takes a comment on a diff that covers the composer into it, and shows it to be sent", async () => {
  const { AppTest, PlatformTest, requests } = makeApp();
  const path = "/tmp/my-app";
  await Effect.gen(function* () {
    // The diff is in front of the composer, among the tabs of one pane.
    const tabs = makePane("pane-0", [newThreadTab(autoTabId(path)), toolTab("changes")], "changes");
    const play = yield* HtmlPlay.make(AppTest, {
      openTabs: { ...noOpenTabs, panes: { [path]: makePanes(tabs, { lastThread: autoTabId(path) }) } },
    });
    const panel = HtmlLocator.role("region", { name: "Changes" });
    const comment = Effect.fnUntraced(function* (passage: string, text: string, send: boolean) {
      yield* play.mounted(FollowSelection, passage);
      yield* play.click(HtmlLocator.role("button", { name: "Comment" }));
      yield* play.mounted(ShowCommentForm, CommentFormAction.Submitted({ comment: text, send }));
    });
    yield* play.expect(panel).toExist();
    yield* comment("src/a.ts:1\n+a", "why?", false);
    yield* play.expect(panel).toExist();
    yield* comment("src/a.ts:2\n-b", "and this?", true);
    yield* play.expect(panel).toBeAbsent();
    yield* play.expect(HtmlLocator.role("region", { name: "New Thread" })).toExist();

    // As the app does once it has been asked.
    yield* act(autoTabId(path), ComposerAction.Submitted({ followUp: "steer" }));
    yield* play.expect(HtmlLocator.role("status").pipe(Locator.and(Locator.text("Starting thread…")))).toExist();
    expect(requests).toMatchObject([
      { body: { initialMessage: { text: "> src/a.ts:1\n> +a\n\nwhy?\n\n> src/a.ts:2\n> -b\n\nand this?" } } },
    ]);
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise);
});

test("App has the shown composer start a thread for a git action, with the model picked in it", async () => {
  const { AppTest, PlatformTest, requests } = makeApp();
  await Effect.gen(function* () {
    const play = yield* HtmlPlay.make(AppTest, {});
    yield* play.expect(HtmlLocator.role("region", { name: "New Thread" })).toExist();
    yield* act(autoTabId("/tmp/my-app"), ComposerAction.PickedModel({ provider: "claude", value: "sonnet" }));
    yield* play.mounted(ShowGitButton, GitButtonAction.PickedItem({ value: "commit" }));
    yield* play.expect(HtmlLocator.role("status").pipe(Locator.and(Locator.text("Starting thread…")))).toExist();

    expect(requests).toEqual([
      {
        method: "POST",
        url: "http://workbench.invalid/git/actions",
        body: { path: "/tmp/my-app", action: "commit", provider: "claude", model: "sonnet" },
      },
    ]);
  }).pipe(Effect.scoped, Effect.provide(PlatformTest), Effect.runPromise);
});

test("NewThreadPanel creates a new worktree on send when target.worktreePath is null", () => {
  Effect.gen(function* () {
    const { s, act } = yield* makeScene({
      ...props,
      target: {
        repositories: [
          {
            cwd: "/workspace",
            name: "app",
            branch: "main",
            worktrees: [{ path: "/wt/existing", label: "feat/existing" }],
          },
        ],
        repositoryCwd: "/workspace",
        worktreePath: null,
      },
    });
    act(typed("Start in new worktree"));
    act(ComposerAction.Submitted({ followUp: "steer" })).expectExact(CreateWorktree);
    expect(s.pending[0]?.command.args).toEqual({ repositoryCwd: "/workspace" });
    s.resolve(CreateWorktree, { path: "/wt/fresh", branch: "fresh", seq: 2 }).expectExact(StartThread);
    expect(s.pending[0]?.command.args).toEqual({
      provider: "claude",
      cwd: "/wt/fresh",
      model: "opus",
      effort: "xhigh",
      initialMessage: { text: "Start in new worktree" },
    });
    s.resolve(StartThread, { threadId: "t-fresh" }).emitted(
      NewThreadPanelEvents.Started({ threadId: "t-fresh", path: "/wt/fresh", draftLeft: false }),
    );
  }).pipe(Effect.scoped, Effect.runSync);
});

test("NewThreadPanel reuses created worktree on retry after StartThread fails and sends captured message", () => {
  Effect.gen(function* () {
    const { s, act } = yield* makeScene({
      ...props,
      target: {
        repositories: [{ cwd: "/workspace", name: "app", branch: "main", worktrees: [] }],
        repositoryCwd: "/workspace",
        worktreePath: null,
      },
    });
    act(typed("Initial prompt"));
    act(ComposerAction.Submitted({ followUp: "steer" }))
      .expectExact(CreateWorktree)
      .keepPending(CreateWorktree);
    // Editing while CreateWorktree is in flight must not alter the submitted message.
    act(typed("Edited later", 2));
    s.resolve(CreateWorktree, { path: "/wt/reused", branch: "reused", seq: 2 }).expectExact(StartThread);
    expect(s.pending[0]?.command.args).toMatchObject({
      cwd: "/wt/reused",
      initialMessage: { text: "Initial prompt" },
    });
    s.fail(StartThread, new CommandError({ message: "Temporary failure" }));

    // Retrying must reuse `/wt/reused` instead of calling CreateWorktree again.
    act(ComposerAction.Submitted({ followUp: "steer" })).expectExact(StartThread);
    expect(s.pending[0]?.command.args).toMatchObject({
      cwd: "/wt/reused",
      initialMessage: { text: "Edited later" },
    });
    s.resolve(StartThread, { threadId: "t-reused" }).emitted(
      NewThreadPanelEvents.Started({ threadId: "t-reused", path: "/wt/reused", draftLeft: false }),
    );
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App keeps standalone New Thread composer across switching and background worktree removal, and disambiguates unnamed worktrees", () => {
  const repo = "/Users/me/hiramake";
  const wt = "/Users/me/wt/swift-owl";
  const workspace = makeWorkspace({
    lastSeq: 2,
    repositories: new Map([[repo, makeRepository(repo)]]),
    worktrees: new Map([[wt, makeWorktree(wt, repo, "swift-owl", { title: null, createdSeq: 2 })]]),
  });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", workspace).loadedMany("providerModels", loadedModels);
    s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: wt }));

    // Start removing the selected worktree (teardown in flight).
    s.childEmit(SidebarNoDeps, SidebarAction.ClickedRemoveWorktree({ path: wt }))
      .resolve(ConfirmRemoveWorktree, true)
      .keepPending(RemoveWorktree);

    // Meanwhile, open standalone New Thread screen.
    s.childEmit(SidebarNoDeps, SidebarAction.ClickedNewThread());
    expect(childProps(s, SidebarNoDeps).isNewThread).toBe(true);
    const standalone = childProps(s, NewThreadPanel, "new-1");
    expect(standalone.target?.worktreePath).toBeNull();
    // Unnamed existing worktree is disambiguated with its folder name so it does not collide with "New Worktree".
    expect(standalone.target?.repositories[0]?.worktrees).toEqual([{ path: wt, label: "New Worktree (swift-owl)" }]);

    // Background removal of the previously selected worktree completes and must NOT close the New Thread screen.
    s.resolve(RemoveWorktree, WorktreeRemovalResult.Removed({ branchError: null })).resolve(
      SaveOpenTabs,
      Component.noop,
    );
    expect(childProps(s, SidebarNoDeps).isNewThread).toBe(true);

    // Leaving and returning to New Thread preserves the same composer key (tabId) and picked repository/worktree.
    s.childEmit(NewThreadPanel, "new-1", NewThreadPanelEvents.PickedWorktree({ path: repo }));
    s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: repo }));
    expect(childProps(s, SidebarNoDeps).isNewThread).toBe(false);
    s.childEmit(SidebarNoDeps, SidebarAction.ClickedNewThread());
    expect(childProps(s, SidebarNoDeps).isNewThread).toBe(true);
    expect(childProps(s, NewThreadPanel, "new-1").target?.worktreePath).toBe(repo);
  }).pipe(Effect.scoped, Effect.runSync);
});
