import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { projectSettingsProps } from "../../src/components/project/lib/projectPanels";
import { ProjectSettingsEvents, ProjectSettingsNoDeps } from "../../src/components/project/ProjectSettings";
import { SelectMenu } from "../../src/components/kit/SelectMenu";
import { sampleProject, sampleProjectWorkspace } from "../../src/fixtures/projects";
import { sampleProviderCatalog } from "../../src/fixtures/workspace";
import { CommandError, SetEffort, SetModel } from "../../src/services/Commands";
import { UpdateProject } from "../../src/services/ProjectCommands";
import { childProps, nth, pick } from "./lib/scene";

const button = (name: string | RegExp) => HtmlLocator.role("button", { name });
const goal = HtmlLocator.label("Goal");
const project = sampleProject();
const props = projectSettingsProps(sampleProjectWorkspace(project), project, {
  connected: true,
  active: true,
  deleting: false,
  homeDir: "/Users/me",
  providerCatalog: sampleProviderCatalog,
});
const usage = HtmlLocator.role("list", { name: "Usage by thread" });
const open = Effect.map(HtmlScene.make(ProjectSettingsNoDeps, props), (s) => s.loaded("usage", []));

test("ProjectSettings saves a text with its button, and keeps what is written meanwhile", () => {
  Effect.gen(function* () {
    const s = yield* open;
    s.expect(button("Save")).toBeAbsent();
    s.type(goal, "設定画面を軽くする ").click(button("Cancel")).expect(goal).toHaveValue(project.goal);

    s.type(goal, "設定画面を軽くする ")
      .submit(nth(Locator.tag("form"), 0))
      .expectExact(UpdateProject);
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", patch: { goal: "設定画面を軽くする" } });
    s.type(goal, "設定画面を軽くして、速くする")
      .resolve(UpdateProject, Component.noop)
      .expect(goal)
      .toHaveValue("設定画面を軽くして、速くする")
      .expect(button("Save"))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectSettings saves what is picked at once, and says what went wrong", () => {
  Effect.gen(function* () {
    const s = yield* open;
    const picks = [
      ["newThreads", "start", { newThreads: "start" }],
      ["maxRunning", "5", { maxRunning: 5 }],
      ["autoFix", "manual", { autoFix: false }],
      ["memberApprovals", "lead", { memberApprovals: "lead" }],
      ["patrol", "daily", { patrol: "daily" }],
    ] as const;
    for (const [key, value, settings] of picks) {
      s.childEmit(SelectMenu, key, pick(value)).expectExact(UpdateProject);
      expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", patch: { settings } });
      s.resolve(UpdateProject, Component.noop);
    }
    s.childEmit(SelectMenu, "maxRunning", pick("2"))
      .fail(UpdateProject, new CommandError({ message: "接続できません" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/接続できません/)
      .click(button("Delete project…"))
      .emitted(ProjectSettingsEvents.ClickedDelete());
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectSettings changes the model of the lead's own thread", () => {
  Effect.gen(function* () {
    const s = yield* open;
    // It has begun, so it can't change its provider
    const options = childProps(s, SelectMenu, "lead:model").groups.flat();
    expect(options.every(({ value }) => value.startsWith("claude/"))).toBe(true);
    s.childEmit(SelectMenu, "lead:model", pick("claude/sonnet")).expectExact(SetModel);
    expect(s.pending[0]?.command.args).toEqual({ threadId: "lead", model: "sonnet" });
    s.resolve(SetModel, Component.noop)
      .props({ ...props, lead: { ...props.lead, choice: { provider: "claude", model: "sonnet", effort: null } } })
      .childEmit(SelectMenu, "lead:effort", pick("low"))
      .expectExact(SetEffort);
    expect(s.pending[0]?.command.args).toEqual({ threadId: "lead", effort: "low" });
    s.resolve(SetEffort, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectSettings names the lead's model, also by the id that its agent tells", () => {
  Effect.gen(function* () {
    const choice = { provider: "claude", model: "claude-sonnet-5-5", effort: null } as const;
    const s = yield* HtmlScene.make(ProjectSettingsNoDeps, { ...props, lead: { ...props.lead, choice } });
    s.loaded("usage", []);
    const { value, groups } = childProps(s, SelectMenu, "lead:model");
    expect(value).toBe("claude/sonnet");
    expect(groups.flat().some((option) => option.label.includes("claude-sonnet-5-5"))).toBe(false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectSettings lists what each thread took, once it is read", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ProjectSettingsNoDeps, props);
    s.expect(usage)
      .toBeAbsent()
      .loaded("usage", [
        { threadId: "lead", turns: 6, durationMs: 410_000, costUsd: 1.284 },
        { threadId: "t-general", turns: 2, durationMs: 1_260_000, costUsd: 3.91 },
      ])
      .expect(usage)
      .toHaveText(/Lead.*\$1\.28.*一般のページ.*\$3\.91/);
  }).pipe(Effect.scoped, Effect.runSync);
});
