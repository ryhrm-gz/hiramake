import { expect, test } from "bun:test";
import type { GitStatus, PullRequest, WorktreePullRequest } from "@hiramake/protocol";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { SelectMenu } from "../../src/components/kit/SelectMenu";
import { clockTime } from "../../src/components/kit/lib/clockTime";
import { PullRequestPanelEvents } from "../../src/components/pull-request/lib/PullRequestPanelModel";
import { mergeOf } from "../../src/components/pull-request/lib/pullRequestState";
import { PullRequestPanelNoDeps } from "../../src/components/pull-request/PullRequestPanel";
import { makeGitStatus } from "../../src/fixtures/git";
import { makeCheck, makePullRequest, makeReview } from "../../src/fixtures/pullRequest";
import { CommandError } from "../../src/services/Commands";
import {
  CancelAutoMerge,
  MarkPullRequestReady,
  RefreshPullRequest,
  RerunFailedChecks,
} from "../../src/services/PullRequestQueries";
import { pick } from "./lib/scene";

const path = "/Users/me/wt/feat";
const button = (name: string) => HtmlLocator.role("button", { name });

const openPanel = Effect.fnUntraced(function* (known: WorktreePullRequest | null, status: Partial<GitStatus> = {}) {
  const s = yield* HtmlScene.make(PullRequestPanelNoDeps, { path, connected: true, running: null });
  return s
    .loaded(
      "status",
      makeGitStatus(path, {
        branch: "feat",
        baseBranch: "main",
        commitsAheadOfBase: 2,
        push: { remote: "origin", ahead: 0, behind: 0 },
        ...status,
      }),
    )
    .loaded("pullRequest", known);
});
const openWith = (pullRequest: Partial<PullRequest>, status?: Partial<GitStatus>) =>
  openPanel({ pullRequest: makePullRequest(pullRequest), problem: null }, status);

const run = <E>(effect: Effect.Effect<void, E, never>) => Effect.runSync(effect);

test("offers to create a pull request, and says why nothing is known of one", () =>
  run(
    Effect.gen(function* () {
      const none = yield* openPanel({ pullRequest: null, problem: null });
      none
        .click(button("Create PR"))
        .emitted(PullRequestPanelEvents.PickedOperation({ operation: "createPullRequest" }));

      // Not of the branch that is checked out now.
      const other = yield* openWith({ branch: "old" });
      other.expect(button("Create PR")).toExist();
      const unchanged = yield* openPanel({ pullRequest: null, problem: null }, { commitsAheadOfBase: 0 });
      unchanged.expect(button("Create PR")).toBeAbsent();

      const loggedOut = yield* openPanel({ pullRequest: null, problem: "loggedOut" });
      loggedOut.expect(Locator.text("Not signed in to GitHub")).toExist();
      loggedOut.click(button("Retry")).expectExact(RefreshPullRequest).resolve(RefreshPullRequest, Component.noop);

      const retryAt = new Date(2026, 11, 27, 21, 30).getTime();
      const limited = yield* openPanel({ pullRequest: null, problem: "rateLimited", retryAt });
      limited
        .expect(Locator.text(`Paused auto-refresh until ${clockTime(retryAt)} to stay within the GitHub API rate limit`))
        .toExist();
      limited.expect(button("Retry")).toExist();

      const loading = yield* openPanel(null);
      loading.expect(Locator.text("Loading pull request…")).toExist();
    }).pipe(Effect.scoped),
  ));

test("lists the checks with what failed first, and has that seen to or run again", () =>
  run(
    Effect.gen(function* () {
      const checks = [
        makeCheck("test", "passed"),
        makeCheck("deploy", "skipped"),
        makeCheck("lint", "failed", { run: 7 }),
      ];
      const s = yield* openWith({ checks });
      s.expect(Locator.text("1 failed · 1 passed")).toExist();
      s.expect(Locator.text("1 other check skipped")).toExist();
      expect(s.all(HtmlLocator.role("link")).map((node) => node.attrs?.href)).toEqual([
        "https://github.com/acme/app/pull/12",
        "https://github.com/acme/app/actions/runs/7/job/2",
        "https://github.com/acme/app/actions/runs/1/job/2",
      ]);
      s.click(button("Ask Agent to Fix")).emitted(
        PullRequestPanelEvents.PickedOperation({ operation: "fixChecks" }),
      );
      s.click(button("Re-run Failed Jobs")).expectExact(RerunFailedChecks);
      expect(s.pending[0]?.command.args).toEqual({ path, number: 12 });
      s.fail(RerunFailedChecks, new CommandError({ message: "too old" })).expectNone();
      s.expect(HtmlLocator.role("alert")).toHaveText("too old");

      // GitHub does not run a job again while others of its run go on.
      const running = yield* openWith({ checks: [...checks, makeCheck("e2e", "pending", { run: 7 })] });
      running.expect(button("Re-run Failed Jobs")).toBeAbsent();
    }).pipe(Effect.scoped),
  ));

test("merges by the method that is picked, once GitHub lets it", () =>
  run(
    Effect.gen(function* () {
      const pullRequest = makePullRequest();
      const s = yield* openWith({});
      const picked = (method: "squash" | "merge", auto = false) =>
        PullRequestPanelEvents.PickedMerge({ merge: mergeOf(pullRequest, { method, auto })! });
      s.expect(Locator.text("Ready to merge")).toExist();
      s.click(button("Merge")).emitted(picked("squash"));
      s.childEmit(SelectMenu, "method", pick("merge")).click(button("Merge")).emitted(picked("merge"));

      const blocked = yield* openWith({ mergeState: "blocked", review: "required" });
      blocked.expect(Locator.text("Waiting for review approval")).toExist();
      blocked.expect(button("Merge")).toBeAbsent();
      blocked.click(button("Enable Auto-Merge")).emitted(picked("squash", true));

      const unpushed = yield* openWith({}, { push: { remote: "origin", ahead: 2, behind: 0 } });
      unpushed.expect(button("Merge")).toBeAbsent();
      unpushed.click(button("Push")).emitted(PullRequestPanelEvents.PickedOperation({ operation: "push" }));

      const noAuto = yield* openWith({ mergeState: "blocked", canAutoMerge: false });
      noAuto.expect(button("Merge")).toBeDisabled();
    }).pipe(Effect.scoped),
  ));

test("takes a draft for ready, calls the automatic merge off, and removes the worktree once merged", () =>
  run(
    Effect.gen(function* () {
      const draft = yield* openWith({ isDraft: true, mergeState: "blocked" });
      draft.click(button("Ready for Review")).expectExact(MarkPullRequestReady);
      draft.expect(button("Ready for Review")).toBeDisabled();
      draft
        .resolve(MarkPullRequestReady, Component.noop)
        .loaded("pullRequest", { pullRequest: makePullRequest(), problem: null });

      const auto = yield* openWith({ autoMerge: true, mergeState: "blocked" });
      auto.click(button("Cancel Auto-Merge")).expectExact(CancelAutoMerge).resolve(CancelAutoMerge, Component.noop);
      auto.loaded("pullRequest", { pullRequest: makePullRequest(), problem: null });
      auto
        .click(button("Merge"))
        .emitted(PullRequestPanelEvents.PickedMerge({ merge: mergeOf(makePullRequest())! }));

      const headOid = "abc";
      const merged = yield* openWith({ state: "merged", localOid: headOid }, { headOid });
      merged
        .click(button("Delete Worktree"))
        .emitted(PullRequestPanelEvents.PickedOperation({ operation: "removeWorktree" }));
    }).pipe(Effect.scoped),
  ));

test("shows the reviews and has an agent see to them, and what was known last while GitHub is out of reach", () =>
  run(
    Effect.gen(function* () {
      const s = yield* openPanel({
        pullRequest: makePullRequest({
          review: "changesRequested",
          reviews: [makeReview("alice", "changesRequested", "Rename it")],
        }),
        problem: "unreachable",
      });
      s.expect(Locator.text("Rename it")).toExist();
      s.expect(
        Locator.text("Could not reach GitHub. Showing the last fetched data."),
      ).toExist();
      s.click(button("Ask Agent to Address")).emitted(
        PullRequestPanelEvents.PickedOperation({ operation: "addressReview" }),
      );
    }).pipe(Effect.scoped),
  ));
