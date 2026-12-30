import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { projectMemosProps } from "../../src/components/project/lib/projectPanels";
import { ProjectMemosNoDeps } from "../../src/components/project/ProjectMemos";
import { SelectMenu } from "../../src/components/kit/SelectMenu";
import { sampleProject, sampleProjectWorkspace } from "../../src/fixtures/projects";
import { at } from "../../src/fixtures/workspace";
import { CommandError } from "../../src/services/Commands";
import { ConfirmDeleteMemo, DeleteProjectMemo, SavedMemo, SaveProjectMemo } from "../../src/services/ProjectCommands";
import { pick } from "./lib/scene";

const button = (name: string | RegExp) => HtmlLocator.role("button", { name });
const title = HtmlLocator.label("Title");
const text = HtmlLocator.label("Text");
const form = HtmlLocator.role("form", { name: "Edit shared note" });
const project = sampleProject();
const props = projectMemosProps(sampleProjectWorkspace(project), project, { connected: true, active: true });
const newest = { version: 38, title: "決めたこと", text: "- 見た目は変えない", at: at(1800), by: null };
const earlier = { version: 12, title: "決めたこと", text: "- まだ何も", at: at(600), by: "lead" };

test("ProjectMemos lists the memos with who wrote them last, and adds one", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ProjectMemosNoDeps, props);
    s.expect(button(/部品の対応表.*使っている部品の洗い出し/))
      .toExist()
      .expect(button(/決めたこと.*You/))
      .toExist();

    s.click(button("New note")).expect(button("Save")).toBeDisabled(true);
    s.type(title, "調べたこと").type(text, "- 3 つある").submit(form).expectExact(SaveProjectMemo);
    expect(s.pending[0]?.command.args).toEqual({
      projectId: "p1",
      memoId: null,
      title: "調べたこと",
      text: "- 3 つある",
      base: null,
    });
    // It is not sent twice
    s.keepPending(SaveProjectMemo).submit(form).expectExact(SaveProjectMemo);
    s.fail(SaveProjectMemo, new CommandError({ message: "保存できません" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/保存できません/)
      .expect(title)
      .toHaveValue("調べたこと")
      .click(button("Cancel"))
      .expect(button("New note"))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectMemos tells when someone else saved the memo meanwhile, and replaces that only when saved again", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ProjectMemosNoDeps, props);
    s.click(button(/決めたこと/))
      .loaded("versions", [newest])
      .click(button("Edit"))
      .type(text, "- 見た目は変えない\n- 色も変えない")
      .submit(form);
    expect(s.pending[0]?.command.args).toMatchObject({ memoId: "m2", base: 38 });

    // The agent's change is there by the time the server refuses
    const memos = props.memos.map((memo) => (memo.memoId === "m2" ? { ...memo, version: 50 } : memo));
    s.props({ ...props, memos })
      .resolve(SaveProjectMemo, SavedMemo.Outdated())
      .loaded("versions", [{ ...newest, version: 50 }, newest])
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/updated while you were editing/)
      .submit(form)
      .expectExact(SaveProjectMemo);
    expect(s.pending[0]?.command.args).toMatchObject({ text: "- 見た目は変えない\n- 色も変えない", base: 50 });
    s.resolve(SaveProjectMemo, SavedMemo.Saved({ memoId: "m2" }))
      .expect(form)
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectMemos goes back to an earlier version by saving it as the newest", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ProjectMemosNoDeps, props);
    s.click(button(/決めたこと/))
      .loaded("versions", [newest, earlier])
      .expect(button("Restore this version"))
      .toBeAbsent()
      .childEmit(SelectMenu, "version", pick("12"))
      .expect(Locator.text("まだ何も"))
      .toExist()
      .click(button("Restore this version"))
      .expectExact(SaveProjectMemo);
    expect(s.pending[0]?.command.args).toEqual({
      projectId: "p1",
      memoId: "m2",
      title: "決めたこと",
      text: "- まだ何も",
      base: 38,
    });
    s.resolve(SaveProjectMemo, SavedMemo.Saved({ memoId: "m2" }))
      .expect(button("Restore this version"))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectMemos deletes a memo only once the user agrees", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ProjectMemosNoDeps, props);
    s.click(button(/決めたこと/))
      .loaded("versions", [newest])
      .click(button("Delete"))
      .expectExact(ConfirmDeleteMemo)
      .resolve(ConfirmDeleteMemo, false)
      .expectNone()
      .click(button("Delete"))
      .resolve(ConfirmDeleteMemo, true)
      .expectExact(DeleteProjectMemo);
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", memoId: "m2" });
    s.resolve(DeleteProjectMemo, Component.noop).expect(button("New note")).toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});
