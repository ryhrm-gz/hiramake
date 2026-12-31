import type {
  PullRequest,
  PullRequestCheck,
  PullRequestCheckStatus,
  PullRequestReview,
  WorktreePullRequest,
} from "@hiramake/protocol";
import { Effect, Layer } from "effect";
import { CommandError } from "../services/Commands";
import {
  CancelAutoMerge,
  ConfirmMergePullRequest,
  LivePullRequest,
  MarkPullRequestReady,
  MergePullRequest,
  RefreshAllPullRequests,
  RefreshPullRequest,
  RerunFailedChecks,
} from "../services/PullRequestQueries";

/** A job of GitHub Actions. `run` is the run it is a job of. */
export const makeCheck = (
  name: string,
  status: PullRequestCheckStatus,
  { run = 1, ...rest }: Partial<PullRequestCheck> & { readonly run?: number } = {},
): PullRequestCheck => ({
  name,
  workflow: "CI",
  status,
  url: `https://github.com/acme/app/actions/runs/${run}/job/2`,
  seconds: status === "passed" || status === "failed" ? 65 : null,
  ...rest,
});

export const makeReview = (author: string, verdict: PullRequestReview["verdict"], text: string): PullRequestReview => ({
  author,
  verdict,
  text,
});

/** An open pull request of the branch `feat`, which can be merged. */
export const makePullRequest = (overrides: Partial<PullRequest> = {}): PullRequest => ({
  number: 12,
  title: "サイドバーの長い名前を省略する",
  url: "https://github.com/acme/app/pull/12",
  state: "open",
  mergedAt: null,
  isDraft: false,
  branch: "feat",
  baseBranch: "main",
  headOid: "abc",
  localOid: "abc",
  ofWorktree: true,
  additions: 184,
  deletions: 32,
  changedFiles: 6,
  checks: [],
  review: null,
  reviews: [],
  mergeState: "ready",
  mergeMethods: ["squash", "merge", "rebase"],
  canAutoMerge: true,
  autoMerge: false,
  ...overrides,
});

/** Query and Command Layers that answer with `known`, and do what is asked after a short delay. */
export const pullRequestLayer = (known: WorktreePullRequest | null) =>
  Layer.mergeAll(
    LivePullRequest.toLayer(() => Effect.succeed(known)),
    RefreshPullRequest.toLayer(() => Effect.sleep("600 millis")),
    RefreshAllPullRequests.toLayer(() => Effect.void),
    ConfirmMergePullRequest.toLayer(() => Effect.succeed(true)),
    MergePullRequest.toLayer(({ merge }) => Effect.succeed({ merged: !merge.auto }).pipe(Effect.delay("1500 millis"))),
    CancelAutoMerge.toLayer(() => Effect.sleep("800 millis")),
    MarkPullRequestReady.toLayer(() => Effect.sleep("800 millis")),
    RerunFailedChecks.toLayer(() =>
      Effect.fail(new CommandError({ message: "GitHub の操作に失敗しました: run 1 cannot be rerun" })).pipe(
        Effect.delay("800 millis"),
      ),
    ),
  );
