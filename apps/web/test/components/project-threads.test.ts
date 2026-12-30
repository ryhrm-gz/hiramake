import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { projectThreadsProps } from "../../src/components/project/lib/projectPanels";
import { ProjectThreadsEvents, ProjectThreadsNoDeps } from "../../src/components/project/ProjectThreads";
import { ThreadStandingNoDeps } from "../../src/components/project/ThreadStanding";
import { makeProject, sampleProject, sampleProjectWorkspace } from "../../src/fixtures/projects";
import { CommandError } from "../../src/services/Commands";
import {
  CompleteProjectThread,
  DeclineProjectThread,
  PauseProject,
  ResumeProject,
  StartProjectThreads,
} from "../../src/services/ProjectCommands";
import { childProps, hasChild } from "./lib/scene";

const button = (name: string | RegExp) => HtmlLocator.role("button", { name });
const project = sampleProject();
const props = projectThreadsProps(sampleProjectWorkspace(project), project, { connected: true, active: true });

test("projectThreadsProps has each thread with how it stands and what there is to say of it, the newest first", () => {
  expect(props.rows.map(({ title, status, note, threadId }) => ({ title, status, note, threadId }))).toEqual([
    { title: "README の画面の説明を直す", status: "proposed", note: null, threadId: null },
    { title: "使用量のページ", status: "waiting", note: null, threadId: null },
    { title: "通知のページ", status: "working", note: "resolveConflicts", threadId: "t-notify" },
    { title: "エージェントのページ", status: "working", note: null, threadId: "t-agents" },
    { title: "ショートカットのページ", status: "needsYou", note: "stuck", threadId: "t-keys" },
    { title: "一般のページ", status: "review", note: null, threadId: "t-general" },
    { title: "部品の土台", status: "completed", note: "merged", threadId: "t-base" },
    { title: "使っている部品の洗い出し", status: "completed", note: "reported", threadId: "t-inventory" },
  ]);
});

test("ProjectThreads lists the threads by how they stand, and opens the one that is pressed", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ProjectThreadsNoDeps, props);
    for (const name of ["Needs you", "To review", "Working", "Queued", "Proposed", "Done"]) {
      s.expect(HtmlLocator.role("region", { name })).toExist();
    }
    s.click(button(/^一般のページ/)).emitted(ProjectThreadsEvents.OpenedThread({ threadId: "t-general" }));
    // What waits for a look says how its pull request is, and only while the tab is shown
    expect(childProps(s, ThreadStandingNoDeps, "i-general")).toEqual({ path: "/wt/t-general" });
    // Another one is done too
    const rows = props.rows.map((row) =>
      row.threadId === "t-agents" ? { ...row, status: "review" as const, reviewPath: "/wt/t-agents" } : row,
    );
    s.props({ ...props, rows });
    expect(childProps(s, ThreadStandingNoDeps, "i-general")).toEqual({ path: "/wt/t-general" });
    expect(childProps(s, ThreadStandingNoDeps, "i-agents")).toEqual({ path: "/wt/t-agents" });
    s.props({ ...props, active: false });
    expect(hasChild(s, ThreadStandingNoDeps)).toBe(false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectThreads starts, declines and completes a thread, and says what went wrong", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ProjectThreadsNoDeps, props);
    s.click(button('Start "README の画面の説明を直す"')).expectExact(StartProjectThreads);
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", itemIds: ["i-docs"] });
    s.expect(button('Skip "README の画面の説明を直す"')).toBeDisabled(true);
    s.fail(StartProjectThreads, new CommandError({ message: "開始できません" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/開始できません/);

    s.click(button('Skip "使用量のページ"')).expectExact(DeclineProjectThread);
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", itemId: "i-usage" });
    s.resolve(DeclineProjectThread, Component.noop).expect(HtmlLocator.role("alert")).toBeAbsent();

    s.click(button('Mark "一般のページ" as done')).expectExact(CompleteProjectThread);
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", itemId: "i-general", completed: true });
    s.resolve(CompleteProjectThread, Component.noop)
      .click(button('Move "部品の土台" back to review'))
      .expectExact(CompleteProjectThread);
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", itemId: "i-base", completed: false });
    s.resolve(CompleteProjectThread, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectThreads pauses the project and has it go on", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ProjectThreadsNoDeps, props);
    s.click(button("Pause")).expectExact(PauseProject).resolve(PauseProject, Component.noop);
    s.props({ ...props, paused: "usage" })
      .expect(Locator.text("Paused because the usage limit was reached"))
      .toExist()
      .click(button("Resume"))
      .expectExact(ResumeProject);
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1" });
    s.resolve(ResumeProject, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectThreads says so while there are no threads", () => {
  const empty = makeProject();
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(
      ProjectThreadsNoDeps,
      projectThreadsProps(sampleProjectWorkspace(empty), empty, { connected: false, active: true }),
    );
    s.expect(Locator.text(/No threads yet/))
      .toExist()
      .expect(button("Pause"))
      .toBeDisabled(true);
  }).pipe(Effect.scoped, Effect.runSync);
});
