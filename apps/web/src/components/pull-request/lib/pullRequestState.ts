import { type Language } from "@hiramake/i18n";
import {
  actionsRunOf,
  type GitStatus,
  type MergeMethod,
  type PullRequest,
  type PullRequestCheck,
  type PullRequestCheckStatus,
  type WorktreePullRequest,
} from "@hiramake/protocol";
import { currentLanguage, t } from "../../../services/AppLanguage";
import type { PullRequestMerge } from "../../../services/PullRequestQueries";
import { canRunGitOperation } from "../../git/lib/gitOperations";
import { clockTime } from "../../kit/lib/clockTime";

/** How the pull request is merged by the method that was picked, or by the one the user used last. */
export const mergeOf = (
  pullRequest: PullRequest | null,
  { method, auto = false }: { readonly method?: MergeMethod | null; readonly auto?: boolean } = {},
): PullRequestMerge | null => {
  if (pullRequest === null || pullRequest.state !== "open") return null;
  const { number, title, baseBranch, headOid, mergeMethods } = pullRequest;
  const chosen = mergeMethods.find((allowed) => allowed === method) ?? mergeMethods[0];
  return chosen === undefined ? null : { number, title, baseBranch, headOid, method: chosen, auto };
};

const CHECK_ORDER: ReadonlyArray<PullRequestCheckStatus> = ["failed", "pending", "passed"];

/** Those to list: what failed, then what runs, then what passed. Those that were skipped are only counted. */
export const listedChecks = ({ checks }: PullRequest): ReadonlyArray<PullRequestCheck> =>
  CHECK_ORDER.flatMap((status) => checks.filter((check) => check.status === status));

export const countChecks = ({ checks }: PullRequest, status: PullRequestCheckStatus): number =>
  checks.filter((check) => check.status === status).length;

/** How the checks are, in a few words. */
export const checksSummary = (pullRequest: PullRequest, language: Language = currentLanguage()): string => {
  const tr = t(language);
  const count = (status: PullRequestCheckStatus) => countChecks(pullRequest, status);
  const [failed, pending, passed] = [count("failed"), count("pending"), count("passed")];
  const parts = [
    failed > 0 ? tr("pr.summaryFailed", { count: failed }) : null,
    pending > 0 ? tr("pr.summaryPending", { count: pending }) : null,
    passed > 0 ? tr("pr.summaryPassed", { count: passed }) : null,
  ];
  return parts.filter((part) => part !== null).join(" · ") || tr("pr.summaryNone");
};

/** Whether GitHub would run the failed jobs again: not while others of the same run go on. */
export const canRerun = ({ checks }: PullRequest): boolean => {
  const runsOf = (status: PullRequestCheckStatus) =>
    checks.filter((check) => check.status === status).flatMap((check) => actionsRunOf(check) ?? []);
  const failed = runsOf("failed");
  const running = new Set(runsOf("pending"));
  return failed.length > 0 && !failed.some((run) => running.has(run));
};

/** Where the open pull request stands on its way to be merged. */
export interface MergeOutlook {
  readonly tone: "ready" | "waiting" | "blocked";
  readonly text: string;
}

export const mergeOutlook = (
  status: GitStatus,
  pullRequest: PullRequest,
  language: Language = currentLanguage(),
): MergeOutlook => {
  const tr = t(language);
  const { baseBranch, isDraft, mergeState, autoMerge, review } = pullRequest;
  const unpushed = status.push?.ahead ?? 0;
  if (mergeState === "conflicts") return { tone: "blocked", text: tr("pr.outlookConflicts", { baseBranch }) };
  if (isDraft) return { tone: "waiting", text: tr("pr.outlookDraft") };
  if (autoMerge) return { tone: "waiting", text: tr("pr.outlookAutoMerge") };
  if (unpushed > 0) return { tone: "waiting", text: tr("pr.outlookUnpushed", { count: unpushed }) };
  const failed = countChecks(pullRequest, "failed");
  const pending = countChecks(pullRequest, "pending");
  switch (mergeState) {
    case "behind":
      return { tone: "waiting", text: tr("pr.outlookBehind", { baseBranch }) };
    case "blocked":
      if (failed > 0) return { tone: "blocked", text: tr("pr.outlookRequiredChecksFailed") };
      if (pending > 0) return { tone: "waiting", text: tr("pr.outlookRequiredChecksPending") };
      if (review === "changesRequested") return { tone: "blocked", text: tr("pr.outlookChangesRequested") };
      if (review === "required") return { tone: "waiting", text: tr("pr.outlookReviewRequired") };
      return { tone: "blocked", text: tr("pr.outlookBlockedByRules") };
    case "unknown":
      return { tone: "waiting", text: tr("pr.outlookChecking") };
    case "ready":
      if (failed > 0) return { tone: "waiting", text: tr("pr.outlookReadyWithFailed") };
      if (pending > 0) return { tone: "waiting", text: tr("pr.outlookReadyWithPending") };
      return { tone: "ready", text: tr("pr.outlookReady") };
  }
};

/** Whether to leave the merge to GitHub, which it takes on only while something is still missing. */
export const canLeaveToGitHub = (status: GitStatus, pullRequest: PullRequest): boolean =>
  pullRequest.canAutoMerge &&
  !pullRequest.autoMerge &&
  !pullRequest.isDraft &&
  (pullRequest.mergeState === "blocked" || pullRequest.mergeState === "behind") &&
  (status.push?.ahead ?? 0) === 0 &&
  !canRunGitOperation(status, pullRequest, "mergePullRequest");

/** Why nothing, or nothing new, is known of a pull request, and what the user can do about it. */
export const problemTextOf = (
  { problem, retryAt }: Pick<WorktreePullRequest, "problem" | "retryAt">,
  language: Language = currentLanguage(),
): { readonly heading: string; readonly text: string } | null => {
  if (problem === null) return null;
  const tr = t(language);
  switch (problem) {
    case "notInstalled":
      return { heading: tr("pr.problemNotInstalledHeading"), text: tr("pr.problemNotInstalledText") };
    case "loggedOut":
      return { heading: tr("pr.problemNotLoggedInHeading"), text: tr("pr.problemNotLoggedInText") };
    case "noRemote":
      return { heading: tr("pr.problemNotGitHubHeading"), text: tr("pr.problemNotGitHubText") };
    case "unreachable":
      return { heading: tr("pr.problemUnreachableHeading"), text: tr("pr.problemUnreachableText") };
    case "rateLimited": {
      const until =
        retryAt === undefined
          ? tr("pr.problemRateLimitUntilSoon")
          : tr("pr.problemRateLimitUntilTime", { time: clockTime(retryAt, language) });
      return {
        heading: tr("pr.problemRateLimitHeading", { until }),
        text: tr("pr.problemRateLimitText"),
      };
    }
  }
};
