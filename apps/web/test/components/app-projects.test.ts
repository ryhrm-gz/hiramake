import { expect, test } from "bun:test";
import { emptyWorkspace } from "@hiramake/protocol";
import { PaneAction, SidebarAction } from "@hiramake/protocol/window";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { AppNoDeps } from "../../src/components/app/App";
import { GitButtonNoDeps } from "../../src/components/app/GitButton";
import { PaneViewNoDeps } from "../../src/components/app/PaneView";
import { SidebarNoDeps } from "../../src/components/app/Sidebar";
import { ToolbarButtonsNoDeps } from "../../src/components/app/ToolbarButtons";
import { ProjectFormEvents, ProjectFormNoDeps } from "../../src/components/project/ProjectForm";
import { ProjectSettingsEvents, ProjectSettingsNoDeps } from "../../src/components/project/ProjectSettings";
import { ProjectThreadsEvents, ProjectThreadsNoDeps } from "../../src/components/project/ProjectThreads";
import { ThreadPanel } from "../../src/components/thread/ThreadPanel";
import { PROJECT_FOLDER, sampleProject, sampleProjectWorkspace } from "../../src/fixtures/projects";
import { FIXTURE_CWD, sampleProviderCatalog, sampleWorkspace } from "../../src/fixtures/workspace";
import { findWorktree } from "../../src/state/WorkspaceState";
import { AddRepository, AddRepositoryResult, CommandError, PickDirectory } from "../../src/services/Commands";
import { SaveLayout } from "../../src/services/LayoutStore";
import { SaveOpenTabs } from "../../src/services/OpenTabsStore";
import {
  ConfirmDeleteProject,
  DeleteProject,
  PauseProject,
  ResumeProject,
  UpdateProject,
} from "../../src/services/ProjectCommands";
import { childProps, hasChild, paneKey, paneState, pickTool, shownPaneIds, tabKeys } from "./lib/scene";

const project = sampleProject();
const workspace = sampleProjectWorkspace(project);

const app = Effect.map(HtmlScene.make(AppNoDeps, {}), (s) =>
  s.loaded("workspace", workspace).loaded("providerModels", { providers: sampleProviderCatalog }),
);
/** The App with the project before the user. */
const projectApp = Effect.map(app, (s) =>
  s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: PROJECT_FOLDER })),
);

test("App tells the sidebar how each project is, and lists the worktrees of its threads with their repositories", () => {
  Effect.gen(function* () {
    const s = yield* app;
    const { projects, repositories } = childProps(s, SidebarNoDeps);
    expect(projects).toMatchObject([
      {
        projectId: "p1",
        path: PROJECT_FOLDER,
        name: project.name,
        paused: false,
        deleting: false,
        // What its threads are at counts with the lead
        runningCount: 2,
        approvalCount: 1,
      },
    ]);
    const listed = repositories.flatMap(({ worktrees }) => worktrees);
    const ofProject = listed.filter(({ projectStatus }) => projectStatus !== null);
    expect(ofProject.map(({ path, projectStatus }) => [path, projectStatus])).toEqual([
      ["/wt/t-notify", "working"],
      ["/wt/t-agents", "working"],
      ["/wt/t-keys", "needsYou"],
      ["/wt/t-general", "review"],
      ["/wt/t-base", "completed"],
      ["/wt/t-inventory", "completed"],
    ]);
    // Beside the user's own
    expect(listed.length).toBeGreaterThan(ofProject.length);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App shows a project's lead beside its threads, memos and settings, and closes everything but the lead", () => {
  Effect.gen(function* () {
    const s = yield* projectApp;
    expect(childProps(s, SidebarNoDeps).activePath).toBe(PROJECT_FOLDER);
    expect(shownPaneIds(s)).toEqual(["pane-0", "pane-project"]);
    expect(paneState(s, PROJECT_FOLDER)).toMatchObject({
      activeKey: "lead",
      project: true,
      tabs: [{ key: "lead", title: "Lead" }],
    });
    expect(tabKeys(s, PROJECT_FOLDER, "pane-project")).toEqual(["projectThreads", "projectMemos", "projectSettings"]);
    expect(childProps(s, ThreadPanel, "lead").project).toMatchObject({ role: "lead", awaited: 3 });
    // There is no folder of the user's to do anything in
    expect(hasChild(s, GitButtonNoDeps)).toBe(false);
    expect(hasChild(s, ToolbarButtonsNoDeps)).toBe(false);

    s.childEmit(PaneViewNoDeps, paneKey(PROJECT_FOLDER), PaneAction.ClosedTab({ key: "lead" })).expectNone();
    expect(tabKeys(s, PROJECT_FOLDER)).toEqual(["lead"]);
    s.childEmit(PaneViewNoDeps, paneKey(PROJECT_FOLDER), PaneAction.ClickedNewThread()).expectNone();
    expect(tabKeys(s, PROJECT_FOLDER)).toEqual(["lead"]);

    // A tab that was closed comes back from the "+"
    s.childEmit(
      PaneViewNoDeps,
      paneKey(PROJECT_FOLDER, "pane-project"),
      PaneAction.ClosedTab({ key: "projectMemos" }),
    ).resolve(SaveOpenTabs, Component.noop);
    expect(tabKeys(s, PROJECT_FOLDER, "pane-project")).toEqual(["projectThreads", "projectSettings"]);
    s.childEmit(PaneViewNoDeps, paneKey(PROJECT_FOLDER, "pane-project"), pickTool("projectMemos")).resolve(
      SaveOpenTabs,
      Component.noop,
    );
    expect(paneState(s, PROJECT_FOLDER, "pane-project").activeKey).toBe("projectMemos");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App opens a project's thread in its worktree, which says that it is the project's", () => {
  Effect.gen(function* () {
    const s = yield* projectApp;
    s.childEmit(ProjectThreadsNoDeps, "p1", ProjectThreadsEvents.OpenedThread({ threadId: "t-general" })).resolve(
      SaveOpenTabs,
      Component.noop,
    );
    expect(childProps(s, SidebarNoDeps).activePath).toBe("/wt/t-general");
    expect(paneState(s, "/wt/t-general")).toMatchObject({ activeKey: "t-general", project: false });
    expect(childProps(s, ThreadPanel, "t-general").project).toMatchObject({ role: "member" });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App starts in the project of the newest thread, not in the worktree of that thread", () => {
  Effect.gen(function* () {
    const s = yield* app;
    expect(childProps(s, SidebarNoDeps).activePath).toBe(PROJECT_FOLDER);
    // From the sidebar, a worktree of the project opens with its thread
    s.childEmit(SidebarNoDeps, SidebarAction.SelectedWorktree({ path: "/wt/t-general" })).resolve(
      SaveOpenTabs,
      Component.noop,
    );
    expect(tabKeys(s, "/wt/t-general")).toEqual(["t-general"]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App makes a project from a form over the panes, and shows it once it is there", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", sampleWorkspace()).loaded("providerModels", { providers: sampleProviderCatalog });
    const before = childProps(s, SidebarNoDeps).activePath;
    const panes = shownPaneIds(s);
    expect(hasChild(s, ProjectFormNoDeps)).toBe(false);
    s.childEmit(SidebarNoDeps, SidebarAction.ClickedCreateProject());
    expect(childProps(s, SidebarNoDeps).activePath).toBe(before);
    expect(shownPaneIds(s)).toEqual(panes);
    // It begins with the repository of the worktree that is shown
    const repository = sampleWorkspace().repositories.get(
      findWorktree(sampleWorkspace(), before!)!.repositoryId,
    )!;
    expect(childProps(s, ProjectFormNoDeps, "0")).toMatchObject({ current: [repository.repositoryId], added: null });

    // A repository that is added from the form leaves the user there, and is told to the form once it is on the list
    s.childEmit(ProjectFormNoDeps, "0", ProjectFormEvents.ClickedAddRepository())
      .resolve(PickDirectory, "/Users/me/more")
      .resolve(AddRepository, AddRepositoryResult.Added({ cwd: "/Users/me/more", seq: 90 }))
      .resolve(SaveLayout, Component.noop);
    expect(childProps(s, SidebarNoDeps).activePath).toBe(before);
    expect(childProps(s, ProjectFormNoDeps, "0").added).toBeNull();
    const more = { ...repository, repositoryId: "r-more", cwd: "/Users/me/more" };
    const repositories = new Map([...sampleWorkspace().repositories, [more.repositoryId, more]]);
    s.loaded("workspace", sampleWorkspace({ repositories, lastSeq: 90 }));
    expect(childProps(s, ProjectFormNoDeps, "0").added).toBe("r-more");

    // Closed, it is the same form the next time
    s.childEmit(ProjectFormNoDeps, "0", ProjectFormEvents.Closed());
    expect(hasChild(s, ProjectFormNoDeps)).toBe(false);
    s.childEmit(SidebarNoDeps, SidebarAction.ClickedCreateProject()).childEmit(
      ProjectFormNoDeps,
      "0",
      ProjectFormEvents.Created({ folder: PROJECT_FOLDER, seq: 100 }),
    );
    expect(hasChild(s, ProjectFormNoDeps)).toBe(false);
    s.expect(HtmlLocator.role("status")).toHaveText(/Loading/);

    // The server tells of the project first, and then of the thread of its lead
    const threads = new Map(Array.from(workspace.threads).filter(([threadId]) => threadId !== "lead"));
    s.loaded("workspace", { ...workspace, threads, lastSeq: 100 });
    s.expect(HtmlLocator.role("status")).toHaveText(/Starting thread/);
    expect(paneState(s, PROJECT_FOLDER).activeKey).toBe("lead");
    s.loaded("workspace", { ...workspace, lastSeq: 101 });
    expect(childProps(s, ThreadPanel, "lead").project).toMatchObject({ role: "lead" });
    expect(childProps(s, SidebarNoDeps).activePath).toBe(PROJECT_FOLDER);

    // The next one has a form of its own, which begins with the repositories of the project that is shown
    s.childEmit(SidebarNoDeps, SidebarAction.ClickedCreateProject());
    expect(childProps(s, ProjectFormNoDeps, "1").current).toEqual(project.repositoryIds);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App renames, pauses and resumes a project, and says what went wrong", () => {
  Effect.gen(function* () {
    const s = yield* app;
    s.childEmit(SidebarNoDeps, SidebarAction.RenamedProject({ projectId: "p1", name: " " })).expectNone();
    s.childEmit(SidebarNoDeps, SidebarAction.RenamedProject({ projectId: "p1", name: " 設定 " })).expectExact(
      UpdateProject,
    );
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", patch: { name: "設定" } });
    s.resolve(UpdateProject, Component.noop)
      .childEmit(SidebarNoDeps, SidebarAction.ClickedPauseProject({ projectId: "p1" }))
      .resolve(PauseProject, Component.noop)
      .childEmit(SidebarNoDeps, SidebarAction.ClickedResumeProject({ projectId: "p1" }))
      .fail(ResumeProject, new CommandError({ message: "再開できません" }));
    expect(childProps(s, SidebarNoDeps).error).toBe("再開できません");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App deletes a project once the user agrees, and its worktrees are with their repositories again", () => {
  Effect.gen(function* () {
    const s = yield* projectApp;
    s.childEmit(ProjectSettingsNoDeps, "p1", ProjectSettingsEvents.ClickedDelete())
      .expectExact(ConfirmDeleteProject)
      .resolve(ConfirmDeleteProject, false)
      .expectNone()
      .childEmit(SidebarNoDeps, SidebarAction.ClickedDeleteProject({ projectId: "p1" }))
      .resolve(ConfirmDeleteProject, true)
      .expectExact(DeleteProject);
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1" });
    expect(childProps(s, SidebarNoDeps).projects[0]).toMatchObject({ deleting: true });

    const threads = new Map([...workspace.threads].filter(([threadId]) => threadId !== "lead"));
    s.loaded("workspace", { ...workspace, projects: new Map(), threads })
      .resolve(DeleteProject, Component.noop)
      .resolve(SaveOpenTabs, Component.noop);
    const sidebar = childProps(s, SidebarNoDeps);
    expect(sidebar.projects).toEqual([]);
    expect(sidebar.activePath).not.toBe(PROJECT_FOLDER);
    const repository = sidebar.repositories.find(({ cwd }) => cwd === FIXTURE_CWD)!;
    expect(repository.worktrees.map(({ path }) => path)).toContain("/wt/t-general");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("App has the sidebar offer no project while there is no repository to make one for", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, {});
    s.loaded("workspace", emptyWorkspace).loaded("providerModels", { providers: sampleProviderCatalog });
    expect(childProps(s, SidebarNoDeps)).toMatchObject({ projects: [], repositories: [] });
  }).pipe(Effect.scoped, Effect.runSync);
});
