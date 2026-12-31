import { expect, test } from "bun:test";
import type { ProjectState, ProjectThread, PullRequest, ThreadState } from "@hiramake/protocol";
import { patrolReport } from "../src/projects/patrol";
import {
  answerTo,
  MAX_FIXES,
  nextToWork,
  resultsDue,
  roomIn,
  settledFixes,
  troubleOf,
} from "../src/projects/projectRules";

const AT = "2026-12-30T00:00:00.000Z";
const NOW = Date.parse(AT);
const LATER = "2026-12-30T02:00:00.000Z";

const item = (itemId: string, rest: Partial<ProjectThread> = {}): ProjectThread => ({
  itemId,
  repositoryId: "r",
  title: itemId,
  text: "",
  doneWhen: "",
  stage: "started",
  threadId: `thread-${itemId}`,
  held: null,
  batch: "turn",
  note: "",
  awaitedUntil: LATER,
  declared: null,
  report: null,
  fixes: [],
  completed: null,
  createdAt: AT,
  ...rest,
});

type Outcome = NonNullable<ProjectThread["report"]>["outcome"];
const over = (outcome: Outcome): Partial<ProjectThread> => ({ report: { outcome, text: "", at: AT } });

const project = (threads: ReadonlyArray<ProjectThread>, rest: Partial<ProjectState> = {}): ProjectState => ({
  projectId: "p",
  name: "P",
  goal: "",
  instructions: "",
  briefVersion: 1,
  repositoryIds: ["r"],
  folder: "/p",
  leadId: "lead",
  settings: {
    newThreads: "propose",
    maxRunning: 2,
    autoFix: true,
    patrol: "off",
    threadModel: { provider: "claude", model: null, effort: null },
    usageLine: null,
    memberApprovals: "user",
  },
  paused: null,
  usageResume: null,
  threads,
  timers: [],
  actions: [],
  notifiedApprovals: [],
  memos: [],
  patrol: { at: null, seen: "", report: null },
  createdSeq: 1,
  ...rest,
});

const dueOf = (...threads: ReadonlyArray<ProjectThread>) => {
  const { ended, overdue } = resultsDue(project(threads), NOW);
  return [ended.map(({ itemId }) => itemId), overdue.map(({ itemId }) => itemId)];
};

test("the lead hears of what it asked for in one turn once all of it is done", () => {
  const done = over("review");
  expect(dueOf(item("a", done), item("b"))).toEqual([[], []]);
  expect(dueOf(item("a", done), item("b", over("done")))).toEqual([["a", "b"], []]);
  expect(dueOf(item("a", done), item("b", { stage: "waiting", threadId: null }))).toEqual([[], []]);
  // Those of another turn have nothing to do with it.
  expect(dueOf(item("a", done), item("b", { batch: "other" }))).toEqual([["a"], []]);
  // Nor those that nobody waits for.
  expect(dueOf(item("a", { ...done, awaitedUntil: null }), item("b", { awaitedUntil: null }))).toEqual([[], []]);
});

test("the lead hears at once of a thread that needs it to go on", () => {
  for (const outcome of ["decision", "failed", "stuck"] as const) {
    expect(dueOf(item("a", over(outcome)), item("b"))).toEqual([["a"], []]);
  }
  // This one waits for the user, and holds up nobody else.
  expect(dueOf(item("a", over("stopped")), item("b"))).toEqual([[], []]);
  expect(dueOf(item("a", over("stopped")), item("b", over("review")))).toEqual([["b"], []]);
  // It has an answer that it is yet to get.
  expect(dueOf(item("a", { ...over("decision"), held: { _tag: "Message", text: "Yes" } }), item("b"))).toEqual([
    [],
    [],
  ]);
});

test("the lead hears of a thread that takes too long", () => {
  expect(dueOf(item("a", { awaitedUntil: AT }), item("b"))).toEqual([[], ["a"]]);
  expect(dueOf(item("a", { awaitedUntil: AT, stage: "waiting", threadId: null }))).toEqual([[], []]);
});

const threads = (...atWork: ReadonlyArray<string>) => ({
  threads: new Map(
    ["a", "b", "c", "d"].map((id) => [
      `thread-${id}`,
      { status: atWork.includes(id) ? "running" : "idle", delegates: [] } as unknown as ThreadState,
    ]),
  ),
});

test("no more threads go to work than there is room for, and those that are to go on are first", () => {
  const waiting = { stage: "waiting", threadId: null } as const;
  const held = { held: { _tag: "Resume" } } as const;
  const next = (atWork: ReadonlyArray<string>, items: ReadonlyArray<ProjectThread>, rest: Partial<ProjectState> = {}) =>
    nextToWork(threads(...atWork), project(items, rest)).map(({ itemId }) => itemId);
  expect(next([], [item("x", waiting), item("y", waiting), item("z", waiting)])).toEqual(["x", "y"]);
  expect(next(["a"], [item("a"), item("x", waiting), item("c", held)])).toEqual(["c"]);
  expect(next(["a", "b"], [item("a"), item("b"), item("x", waiting)])).toEqual([]);
  // It gets its message once its turn is over.
  expect(next(["a"], [item("a", held), item("x", waiting)])).toEqual(["x"]);
  expect(next([], [item("x", waiting)], { paused: "user" })).toEqual([]);
  // The user can have more of them at work than that.
  expect(roomIn(threads("a", "b", "c"), project([item("a"), item("b"), item("c")]))).toBe(0);
});

const check = (name: string, status: PullRequest["checks"][number]["status"]) => ({
  name,
  workflow: null,
  status,
  url: null,
  seconds: null,
});
const pullRequest = (rest: Partial<PullRequest> = {}): PullRequest => ({
  number: 1,
  title: "T",
  url: "https://github.com/acme/app/pull/1",
  state: "open",
  mergedAt: null,
  isDraft: false,
  branch: "feat",
  baseBranch: "main",
  headOid: "one",
  localOid: "one",
  ofWorktree: true,
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  checks: [],
  review: null,
  reviews: [],
  mergeState: "ready",
  mergeMethods: ["merge"],
  canAutoMerge: false,
  autoMerge: false,
  ...rest,
});

test("finds what a thread can repair in its pull request, once that can be told", () => {
  const remark = { author: "alice", verdict: "changesRequested", text: "Rename it" } as const;
  expect(troubleOf(pullRequest())).toBe("none");
  expect(troubleOf(pullRequest({ mergeState: "conflicts" }))).toEqual({ action: "resolveConflicts", key: "one" });
  expect(troubleOf(pullRequest({ checks: [check("test", "failed"), check("lint", "passed")] }))).toMatchObject({
    action: "fixChecks",
  });
  expect(troubleOf(pullRequest({ reviews: [remark] }))).toMatchObject({ action: "addressReview" });
  expect(troubleOf(pullRequest({ reviews: [{ ...remark, verdict: "approved" }] }))).toBe("none");
  // The checks still run, or are those of an older commit.
  expect(troubleOf(pullRequest({ checks: [check("test", "failed"), check("lint", "pending")] }))).toBeUndefined();
  expect(troubleOf(pullRequest({ mergeState: "conflicts", localOid: "two" }))).toBeUndefined();
  expect(troubleOf(pullRequest({ mergeState: "conflicts", state: "merged" }))).toBeUndefined();
});

test("a thread is not told twice of the same, and gives up after some tries", () => {
  const trouble = { action: "fixChecks", key: "one" } as const;
  expect(answerTo([], trouble)).toEqual({ _tag: "Fix", fix: { ...trouble, count: 1 } });
  expect(answerTo([{ ...trouble, count: 1 }], trouble)).toEqual({ _tag: "GiveUp" });
  expect(answerTo([{ ...trouble, count: 1 }], { ...trouble, key: "two" })).toEqual({
    _tag: "Fix",
    fix: { action: "fixChecks", key: "two", count: 2 },
  });
  expect(answerTo([{ ...trouble, count: MAX_FIXES }], { ...trouble, key: "two" })).toEqual({ _tag: "GiveUp" });
  // The reviewer has not looked again yet, and that is for the user to see.
  const review = { action: "addressReview", key: "remark" } as const;
  expect(answerTo([{ ...review, count: 1 }], review)).toEqual({ _tag: "Leave" });
  expect(
    settledFixes([
      { ...trouble, count: 2 },
      { ...review, count: 1 },
    ]),
  ).toEqual([{ ...review, count: 1 }]);
});

test("a look at the project has nothing to report if the model says so", () => {
  expect(patrolReport(" The pull request can be merged. ")).toBe("The pull request can be merged.");
  for (const nothing of ["", "NOTHING", "**Nothing.**\n"]) expect(patrolReport(nothing)).toBeNull();
});
