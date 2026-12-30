import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { InstructionsSuggestionNoDeps } from "../../src/components/project/InstructionsSuggestion";
import { projectPartOf, threadProjectOf } from "../../src/components/project/lib/threadProject";
import { ThreadProposalEvents, ThreadProposalNoDeps } from "../../src/components/project/ThreadProposal";
import { leadTimeline, makeProjectThread, sampleProject, sampleProjectWorkspace } from "../../src/fixtures/projects";
import { CommandError } from "../../src/services/Commands";
import { DeclineProjectThread, SettleSuggestion, StartProjectThreads } from "../../src/services/ProjectCommands";
import type { ThreadsProposedItem } from "../../src/state/Timeline";

const button = (name: string | RegExp) => HtmlLocator.role("button", { name });
const proposal = leadTimeline().find((item): item is ThreadsProposedItem => item._tag === "ThreadsProposed")!;

/** What the lead's timeline shows of the project. */
const viewOf = (project = sampleProject()) => {
  const workspace = sampleProjectWorkspace(project);
  return threadProjectOf(workspace, workspace.threads.get("lead")!, true)!.timeline;
};
const propsOf = (project = sampleProject()) => ({
  note: proposal.note,
  threads: proposal.threads,
  project: projectPartOf(viewOf(project), proposal),
});

test("ThreadProposal starts or skips what waits for the user, and opens what was started", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadProposalNoDeps, propsOf());
    // Only one is left to start, so there is no button for all of them
    s.expect(button("Start all")).toBeAbsent();
    s.click(button('Open "一般のページ" (To review)')).emitted(
      ThreadProposalEvents.OpenedThread({ threadId: "t-general" }),
    );
    s.click(button('Start "README の画面の説明を直す"')).expectExact(StartProjectThreads);
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", itemIds: ["i-docs"] });
    s.fail(StartProjectThreads, new CommandError({ message: "開始できません" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/開始できません/)
      .click(button('Skip "README の画面の説明を直す"'))
      .expectExact(DeclineProjectThread);
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", itemId: "i-docs" });
    s.resolve(DeclineProjectThread, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ThreadProposal starts all that are proposed with one button", () => {
  const threads = [
    makeProjectThread({ itemId: "i-general" }),
    makeProjectThread({ itemId: "i-docs", title: "README" }),
  ];
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadProposalNoDeps, propsOf(sampleProject({ threads })));
    s.click(button("Start all")).expectExact(StartProjectThreads);
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", itemIds: ["i-general", "i-docs"] });
    s.resolve(StartProjectThreads, Component.noop);
    // One that was declined says so
    const declined = threads.map((thread) => ({ ...thread, stage: "declined" as const }));
    s.props(propsOf(sampleProject({ threads: declined })))
      .expect(button(/^Start/))
      .toBeAbsent()
      .expect(HtmlLocator.role("region", { name: "Proposed threads" }))
      .toHaveText(/Skipped/);
    // Nothing is left to do once the project is deleted
    s.props({ note: "", threads: proposal.threads })
      .expect(button(/^(Start|Skip|Open)/))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("InstructionsSuggestion asks the user, and then only says what they decided", () => {
  const suggestion = { suggestionId: "s1", text: "設定の行は、必ず共通の部品で書く。" };
  const withAnswer = (added: boolean | null) => ({
    ...suggestion,
    project: viewOf(sampleProject({ suggestions: [{ ...suggestion, added }] })),
  });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(InstructionsSuggestionNoDeps, withAnswer(null));
    s.click(button("Add")).expectExact(SettleSuggestion);
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", suggestionId: "s1", add: true });
    const card = HtmlLocator.role("region", { name: "Suggested instruction" });
    s.resolve(SettleSuggestion, Component.noop)
      .props(withAnswer(true))
      .expect(button("Add"))
      .toBeAbsent()
      .expect(card)
      .toHaveText(/Added to instructions/)
      .props(withAnswer(false))
      .expect(card)
      .toHaveText(/Skipped/);
  }).pipe(Effect.scoped, Effect.runSync);
});
