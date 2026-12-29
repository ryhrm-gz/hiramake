import { expect, test } from "bun:test";
import { defaultSettings } from "@hiramake/protocol";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Checkbox } from "effect/ui/kit";
import { Locator } from "effect/ui/testing";
import { pickableRepositories } from "../../src/components/project/lib/repositories";
import { ProjectFormEvents, ProjectFormNoDeps } from "../../src/components/project/ProjectForm";
import { PROJECT_FOLDER } from "../../src/fixtures/projects";
import { sampleProviderCatalog, sampleWorkspace } from "../../src/fixtures/workspace";
import { CommandError } from "../../src/services/Commands";
import { CreateProject } from "../../src/services/ProjectCommands";
import { toggled } from "./lib/scene";

const create = HtmlLocator.role("button", { name: "Create" });
const name = HtmlLocator.label("Name");
const goal = HtmlLocator.label("Goal");
const form = Locator.tag("form");
const repositories = pickableRepositories(sampleWorkspace(), "/Users/me");
const [first] = repositories;
const props = {
  repositories: repositories.slice(0, 1),
  agentsSettings: defaultSettings.agents,
  providerCatalog: sampleProviderCatalog,
  connected: true,
};

test("ProjectForm needs only a name while there is but one repository, and goes to the project once it is made", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ProjectFormNoDeps, props);
    s.expect(create).toBeDisabled(true).submit(form).expectNone();
    s.type(name, "  設定画面  ").expect(create).toBeDisabled(false);
    s.type(goal, "新しい部品だけで書く").submit(form).expectExact(CreateProject);
    expect(s.pending[0]?.command.args).toMatchObject({
      name: "設定画面",
      goal: "新しい部品だけで書く",
      repositoryIds: [first!.repositoryId],
    });

    // A second press makes no second project
    s.expect(HtmlLocator.role("button", { name: "Creating…" })).toBeDisabled(true);
    s.keepPending(CreateProject).submit(form).expectExact(CreateProject);
    s.resolve(CreateProject, { projectId: "p1", folder: PROJECT_FOLDER, seq: 12 }).emitted(
      ProjectFormEvents.Created({ folder: PROJECT_FOLDER, seq: 12 }),
    );
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectForm has the user pick among several repositories", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ProjectFormNoDeps, { ...props, repositories });
    expect(repositories.length).toBeGreaterThan(1);
    s.type(name, "設定画面").expect(create).toBeDisabled(true);
    s.childEmit(Checkbox, first!.repositoryId, toggled(true))
      .expect(create)
      .toBeDisabled(false);
    // One that is taken off the list meanwhile is not picked any more
    s.props({ ...props, repositories: repositories.slice(1) }).expect(create).toBeDisabled(true);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectForm keeps what was filled in when the project can't be made", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ProjectFormNoDeps, props);
    s.type(name, "設定画面")
      .submit(form)
      .fail(CreateProject, new CommandError({ message: "Claude Code が見つかりません" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/Claude Code が見つかりません/)
      .expect(name)
      .toHaveValue("設定画面")
      .expect(create)
      .toBeDisabled(false)
      .click(HtmlLocator.role("button", { name: "Add…" }))
      .emitted(ProjectFormEvents.ClickedAddRepository())
      .click(HtmlLocator.role("button", { name: "Cancel" }))
      .emitted(ProjectFormEvents.Cancelled());
  }).pipe(Effect.scoped, Effect.runSync);
});
