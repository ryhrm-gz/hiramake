import { expect, test } from "bun:test";
import type { PullRequest } from "@hiramake/protocol";
import { intervalOf, isDue, isStale, type Reading, retryAfter } from "../src/git/pullRequestPace";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const now = 1_000 * 5 * MINUTE;

const pullRequest = (status: "pending" | "passed", state: PullRequest["state"] = "open"): PullRequest => ({
  number: 12,
  title: "Add a thing",
  url: "https://github.com/acme/app/pull/12",
  state,
  mergedAt: state === "merged" ? "2026-12-27T00:00:00Z" : null,
  isDraft: false,
  branch: "feat",
  baseBranch: "main",
  headOid: "abc",
  localOid: "abc",
  ofWorktree: true,
  additions: 0,
  deletions: 0,
  changedFiles: 0,
  checks: [{ name: "test", workflow: "CI", status, url: null, seconds: null }],
  review: null,
  reviews: [],
  mergeState: "ready",
  mergeMethods: [],
  canAutoMerge: false,
  autoMerge: false,
});
const reading = (known: PullRequest | null, rest: Partial<Reading> = {}): Reading => ({
  known: { pullRequest: known, problem: null },
  at: now,
  changedAt: now,
  hasNews: false,
  failures: 0,
  retryAt: null,
  ...rest,
});

test("reads a pull request the less often the longer nothing has changed", () => {
  const after = (minutes: number, known: PullRequest | null, hasNews = false) =>
    intervalOf(reading(known, { changedAt: now - minutes * MINUTE, hasNews }), now) / SECOND;
  const minutes = [0, 9, 10, 20, 99, 100, 10_000];
  expect(minutes.map((quiet) => after(quiet, pullRequest("passed")))).toEqual([15, 15, 30, 60, 60, 300, 300]);
  // The user waits for them.
  expect(minutes.map((quiet) => after(quiet, pullRequest("pending")))).toEqual([15, 15, 30, 60, 60, 60, 60]);
  expect(after(100, pullRequest("passed"), true)).toBe(60);
  expect([after(0, null), after(0, pullRequest("pending", "merged"))]).toEqual([300, 300]);
});

test("has all worktrees come due together", () => {
  // Whenever they were read before.
  for (const at of [now - 5 * MINUTE, now - 2 * MINUTE, now - 1]) expect(isDue(reading(null, { at }), now)).toBe(true);
  expect(isDue(reading(null), now + 5 * MINUTE - 1)).toBe(false);
  expect(isDue(reading(pullRequest("pending")), now + 15 * SECOND)).toBe(true);
  expect(isDue(reading(pullRequest("pending")), now + 15 * SECOND - 1)).toBe(false);
  expect(isDue(undefined, now)).toBe(true);
});

test("waits the longer the more often GitHub has not answered, unless the user looks", () => {
  const waits = [1, 2, 4, 5, 50].map((failures) => ((retryAfter("unreachable", failures, now) ?? 0) - now) / MINUTE);
  expect(waits).toEqual([1, 2, 8, 15, 15]);
  expect(retryAfter("loggedOut", 0, now)).toBeNull();
  const failed = reading(pullRequest("pending"), { failures: 4, retryAt: now + 8 * MINUTE });
  expect([1, 7, 8].map((minutes) => isDue(failed, now + minutes * MINUTE))).toEqual([false, false, true]);
  expect([29, 30].map((seconds) => isStale(failed, now + seconds * SECOND))).toEqual([false, true]);
});
