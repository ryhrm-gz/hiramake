import type { GitStatus, WorktreePullRequest } from "@hiramake/protocol";
import { Case } from "effect/ui/testing";
import { gitLayer, makeGitStatus } from "../../fixtures/git";
import { makeCheck, makePullRequest, makeReview } from "../../fixtures/pullRequest";
import { FIXTURE_CWD } from "../../fixtures/workspace";
import { PullRequestPanelMessage } from "./lib/PullRequestPanelModel";
import { PullRequestPanelNoDeps } from "./PullRequestPanel";

const props = { path: FIXTURE_CWD, connected: true, running: null };

const layerOf = (pullRequest: WorktreePullRequest | null, status: Partial<GitStatus> = {}) =>
  gitLayer({
    pullRequest,
    status: makeGitStatus(FIXTURE_CWD, {
      branch: "feat",
      headOid: "abc",
      baseBranch: "main",
      commitsAheadOfBase: 3,
      push: { remote: "origin", ahead: 0, behind: 0 },
      ...status,
    }),
  });
const known = (...args: Parameters<typeof makePullRequest>) => ({
  pullRequest: makePullRequest(...args),
  problem: null,
});

const passed = [
  makeCheck("typecheck", "passed", { seconds: 48 }),
  makeCheck("test", "passed", { seconds: 212 }),
  makeCheck("Vercel", "passed", { workflow: null, seconds: null }),
];
const reviews = [
  makeReview(
    "alice",
    "changesRequested",
    "長い名前を切り詰めるときは、全体をツールチップで読めるようにしてください。今のままだと、似た名前のブランチを区別できません。",
  ),
  makeReview("bob", "approved", ""),
];

export const PullRequestPanelCases = Case.make(PullRequestPanelNoDeps, {
  ready: {
    props,
    layer: layerOf(
      known({ checks: [...passed, makeCheck("deploy", "skipped")], review: "approved", reviews: [reviews[1]!] }),
    ),
  },
  running: {
    props,
    layer: layerOf(
      known({
        checks: [makeCheck("e2e", "pending"), makeCheck("build", "pending"), ...passed],
        mergeState: "blocked",
        review: "required",
      }),
    ),
  },
  failed: {
    props,
    layer: layerOf(
      known({
        checks: [makeCheck("lint", "failed", { run: 7 }), ...passed],
        mergeState: "blocked",
        review: "changesRequested",
        reviews,
      }),
    ),
  },
  rerunRefused: {
    props,
    layer: layerOf(known({ checks: [makeCheck("lint", "failed")], mergeState: "blocked" })),
    messages: [
      PullRequestPanelMessage.FailedRequest({ message: "GitHub の操作に失敗しました: run 1 cannot be rerun" }),
    ],
  },
  conflicts: { props, layer: layerOf(known({ checks: passed, mergeState: "conflicts" })) },
  behind: { props, layer: layerOf(known({ checks: passed, mergeState: "behind" }), { commitsBehindBase: 2 }) },
  draft: { props, layer: layerOf(known({ isDraft: true, mergeState: "blocked" })) },
  autoMerge: {
    props,
    layer: layerOf(known({ checks: [makeCheck("e2e", "pending")], mergeState: "blocked", autoMerge: true })),
  },
  unpushed: { props, layer: layerOf(known({ checks: passed }), { push: { remote: "origin", ahead: 2, behind: 0 } }) },
  merged: { props, layer: layerOf(known({ state: "merged", checks: passed })) },
  offline: { props, layer: layerOf({ pullRequest: makePullRequest({ checks: passed }), problem: "unreachable" }) },
  rateLimited: {
    props,
    layer: layerOf({
      pullRequest: makePullRequest({ checks: passed }),
      problem: "rateLimited",
      retryAt: new Date(2026, 11, 27, 21, 30).getTime(),
    }),
  },
  none: { props, layer: layerOf({ pullRequest: null, problem: null }) },
  noCli: { props, layer: layerOf({ pullRequest: null, problem: "notInstalled" }) },
  loading: { props, layer: layerOf(null) },
});
