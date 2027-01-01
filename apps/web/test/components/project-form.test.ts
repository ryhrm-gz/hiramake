import { expect, test } from "bun:test";
import { defaultSettings } from "@hiramake/protocol";
import { ProjectFormAction, type ProjectFormState } from "@hiramake/protocol/window";
import { Effect } from "effect";
import type { Component } from "effect/ui";
import { HtmlScene } from "effect/ui/html/testing";
import { ShowProjectForm } from "../../src/components/app/lib/windowParts";
import { pickableRepositories } from "../../src/components/project/lib/repositories";
import { ProjectFormEvents, ProjectFormNoDeps } from "../../src/components/project/ProjectForm";
import { PROJECT_FOLDER } from "../../src/fixtures/projects";
import { sampleProviderCatalog, sampleWorkspace } from "../../src/fixtures/workspace";
import { CommandError } from "../../src/services/Commands";
import { CreateProject } from "../../src/services/ProjectCommands";
import { mountArgs } from "./lib/scene";

const repositories = pickableRepositories(sampleWorkspace(), "/Users/me");
const [first, second] = repositories.map(({ repositoryId }) => repositoryId) as [string, string];
const props: Component.Props<typeof ProjectFormNoDeps> = {
  repositories,
  current: [first],
  added: null,
  agentsSettings: defaultSettings.agents,
  providerCatalog: sampleProviderCatalog,
  connected: true,
};

/** The form, what the user does in its dialog, and what that shows. */
const makeScene = (given: Partial<typeof props> = {}) =>
  Effect.map(HtmlScene.make(ProjectFormNoDeps, { ...props, ...given }), (s) => {
    const shown = (): ProjectFormState => {
      const hit = mountArgs(s.view, ShowProjectForm);
      if (hit === undefined) throw new Error("Expected a form in the view");
      s.expectMount(ShowProjectForm(hit));
      return hit.state;
    };
    return {
      s,
      shown,
      act: (action: ProjectFormAction) => s.mounted(ShowProjectForm, action),
      picked: () => shown().repositories.flatMap(({ repositoryId, picked }) => (picked ? [repositoryId] : [])),
    };
  });

const named = ProjectFormAction.Edited({ name: "  設定画面  ", goal: "新しい部品だけで書く\n" });

test("ProjectForm needs only a name, and tells of the project once it is made", () => {
  Effect.gen(function* () {
    const { s, shown, act } = yield* makeScene();
    act(ProjectFormAction.Submitted()).expectNone();
    act(named);
    act(ProjectFormAction.Submitted()).expectExact(CreateProject);
    expect(s.pending[0]?.command.args).toEqual({
      name: "設定画面",
      goal: "新しい部品だけで書く",
      repositoryIds: [first],
      lead: { provider: "claude", model: null, effort: null },
    });
    expect(shown().creating).toBe(true);

    // Until then it can be neither made twice nor closed
    s.keepPending(CreateProject);
    act(ProjectFormAction.Submitted()).expectExact(CreateProject);
    act(ProjectFormAction.Closed());
    s.resolve(CreateProject, { projectId: "p1", folder: PROJECT_FOLDER, seq: 12 }).emitted(
      ProjectFormEvents.Created({ folder: PROJECT_FOLDER, seq: 12 }),
    );
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectForm begins with the repositories the user is in, or the only one, until they pick", () => {
  Effect.gen(function* () {
    expect(repositories.length).toBeGreaterThan(1);
    const { s, act, picked } = yield* makeScene();
    expect(picked()).toEqual([first]);
    s.props({ ...props, current: [second, first] });
    expect(picked()).toEqual([first, second]);
    s.props({ ...props, current: [] });
    expect(picked()).toEqual([]);
    s.props({ ...props, current: [], repositories: repositories.slice(1, 2) });
    expect(picked()).toEqual([second]);

    // What is picked goes along with it, in the order of the list
    s.props({ ...props, current: [second] });
    act(ProjectFormAction.ToggledRepository({ repositoryId: first, picked: true }));
    expect(picked()).toEqual([first, second]);
    act(ProjectFormAction.ToggledRepository({ repositoryId: second, picked: false }));
    s.props(props);
    expect(picked()).toEqual([first]);
    act(ProjectFormAction.ToggledRepository({ repositoryId: first, picked: false }));
    expect(picked()).toEqual([]);
    act(named);
    act(ProjectFormAction.Submitted()).expectNone();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectForm picks a repository that is added for it, and drops one that is gone from the list", () => {
  Effect.gen(function* () {
    const { s, act, picked } = yield* makeScene();
    act(ProjectFormAction.ClickedAddRepository()).emitted(ProjectFormEvents.ClickedAddRepository());
    s.props({ ...props, added: second });
    expect(picked()).toEqual([first, second]);
    s.props({ ...props, added: second, repositories: repositories.slice(1) });
    expect(picked()).toEqual([second]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectForm keeps what was filled in when the project can't be made, and once it is closed", () => {
  Effect.gen(function* () {
    const { s, shown, act } = yield* makeScene();
    act(named);
    act(ProjectFormAction.Submitted());
    // Typed as it was on its way
    act(ProjectFormAction.Edited({ name: "設定", goal: "" }));
    s.fail(CreateProject, new CommandError({ message: "Claude Code が見つかりません" }));
    expect(shown()).toMatchObject({ name: "設定", goal: "", creating: false, error: "Claude Code が見つかりません" });
    act(ProjectFormAction.Closed()).emitted(ProjectFormEvents.Closed());
    expect(shown()).toMatchObject({ name: "設定", error: null });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectForm offers the models that a thread can start with, and leaves the defaults to the settings", () => {
  Effect.gen(function* () {
    const settings = defaultSettings.agents;
    const claude = { ...settings.claude, defaultModel: "opus", defaultEffort: "high" as const };
    const { s, shown, act } = yield* makeScene({ agentsSettings: { ...settings, claude } });
    expect(shown()).toMatchObject({ provider: "claude", model: "opus", effort: { value: "high" } });
    expect(shown().agents.map(({ provider }) => provider)).toEqual(["claude", "antigravity", "grok"]);

    act(ProjectFormAction.PickedEffort({ value: "xhigh" }));
    expect(shown().effort?.value).toBe("xhigh");
    // Sonnet has no xhigh
    act(ProjectFormAction.PickedModel({ provider: "claude", value: "sonnet" }));
    expect(shown()).toMatchObject({ model: "sonnet", effort: { value: "high" } });
    act(ProjectFormAction.PickedModel({ provider: "antigravity", value: "gemini-4-carbon" }));
    act(ProjectFormAction.PickedEffort({ value: "low" }));
    expect(shown()).toMatchObject({ provider: "antigravity", model: "gemini-4-carbon", effort: { value: "low" } });
    act(named);
    act(ProjectFormAction.Submitted()).expectExact(CreateProject);
    expect(s.pending[0]?.command.args).toMatchObject({
      lead: { provider: "antigravity", model: "gemini-4-carbon", effort: "low" },
    });
    s.fail(CreateProject, new CommandError({ message: "down" }));
  }).pipe(Effect.scoped, Effect.runSync);
});
