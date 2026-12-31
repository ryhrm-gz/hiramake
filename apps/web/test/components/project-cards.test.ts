import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import type { ProjectActionOutcome } from "@hiramake/protocol";
import { ActionProposalNoDeps } from "../../src/components/project/ActionProposal";
import { projectPartOf, threadProjectOf } from "../../src/components/project/lib/threadProject";
import { ThreadProposalEvents, ThreadProposalNoDeps } from "../../src/components/project/ThreadProposal";
import { leadTimeline, makeProjectThread, sampleProject, sampleProjectWorkspace } from "../../src/fixtures/projects";
import { CommandError } from "../../src/services/Commands";
import { DeclineProjectThread, SettleProjectActions, StartProjectThreads } from "../../src/services/ProjectCommands";
import type { ActionsProposedItem, ThreadsProposedItem } from "../../src/state/Timeline";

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

test("ActionProposal asks the user, executes on approve, and shows approved, failed, or declined states", () => {
  const actionItem = leadTimeline().find((item): item is ActionsProposedItem => item._tag === "ActionsProposed")!;
  const proposed = actionItem.actions[0]!;
  const withDecision = (decision: "approved" | "declined" | null, outcome: ProjectActionOutcome | null = null) => ({
    note: actionItem.note,
    actions: actionItem.actions,
    project: viewOf(
      sampleProject({
        actions: [{ ...proposed, batch: "turn-1", note: actionItem.note, decision, outcome, notified: false }],
      }),
    ),
  });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ActionProposalNoDeps, withDecision(null));
    s.click(button("Approve")).expectExact(SettleProjectActions);
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", actionIds: ["a1"], approved: true });
    const card = HtmlLocator.role("region", { name: "Requested action" });
    s.resolve(SettleProjectActions, Component.noop)
      .props(withDecision("approved", { _tag: "Succeeded", message: "Updated project." }))
      .expect(button("Approve"))
      .toBeAbsent()
      .expect(card)
      .toHaveText(/Approved/)
      .props(withDecision("approved", { _tag: "Failed", error: "Merge conflict" }))
      .expect(card)
      .toHaveText(/Failed: Merge conflict/)
      .props(withDecision("declined"))
      .expect(card)
      .toHaveText(/Declined/);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ActionProposal supports approving multiple actions at once", () => {
  const actions: ActionsProposedItem["actions"] = [
    {
      actionId: "a1",
      summary: "Merge branch",
      reason: "Tests pass",
      action: { _tag: "MergeIntoBase", itemId: "i-general" },
    },
    {
      actionId: "a2",
      summary: "Push branch",
      reason: "Ready to share",
      action: { _tag: "PushBranch", itemId: "i-general" },
    },
  ];
  const project = viewOf(
    sampleProject({
      actions: actions.map((item) => ({
        ...item,
        batch: "turn-1",
        note: "Continue",
        decision: null,
        outcome: null,
        notified: false,
      })),
    }),
  );
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ActionProposalNoDeps, { note: "Continue", actions, project });
    s.click(button("Approve all")).expectExact(SettleProjectActions);
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", actionIds: ["a1", "a2"], approved: true });
    s.resolve(SettleProjectActions, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});
