import {
  actionsRunOf,
  type GitStatus,
  type MergeMethod,
  type PullRequest,
  type PullRequestCheck,
  type PullRequestCheckStatus,
  type PullRequestProblem,
  type WorktreePullRequest,
} from "@hiramake/protocol";
import type { PullRequestMerge } from "../../../services/PullRequestQueries";
import { canRunGitOperation } from "../../git/lib/gitOperations";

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
export const checksSummary = (pullRequest: PullRequest): string => {
  const count = (status: PullRequestCheckStatus) => countChecks(pullRequest, status);
  const [failed, pending, passed] = [count("failed"), count("pending"), count("passed")];
  const parts = [
    failed > 0 ? `${failed} 件失敗` : null,
    pending > 0 ? `${pending} 件実行中` : null,
    passed > 0 ? `${passed} 件成功` : null,
  ];
  return parts.filter((part) => part !== null).join(" · ") || "実行されたチェックはありません";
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

export const mergeOutlook = (status: GitStatus, pullRequest: PullRequest): MergeOutlook => {
  const { baseBranch, isDraft, mergeState, autoMerge, review } = pullRequest;
  const unpushed = status.push?.ahead ?? 0;
  if (mergeState === "conflicts") return { tone: "blocked", text: `${baseBranch} と競合しています` };
  if (isDraft) return { tone: "waiting", text: "まだドラフトです" };
  if (autoMerge) return { tone: "waiting", text: "必要な条件がそろうと、GitHub が自動でマージします" };
  if (unpushed > 0) return { tone: "waiting", text: `プッシュしていないコミットが ${unpushed} 件あります` };
  const failed = countChecks(pullRequest, "failed");
  const pending = countChecks(pullRequest, "pending");
  switch (mergeState) {
    case "behind":
      return { tone: "waiting", text: `先に ${baseBranch} の新しい変更を取り込む必要があります` };
    case "blocked":
      if (failed > 0) return { tone: "blocked", text: "必要なチェックが失敗しています" };
      if (pending > 0) return { tone: "waiting", text: "必要なチェックの完了を待っています" };
      if (review === "changesRequested") return { tone: "blocked", text: "レビューで変更を求められています" };
      if (review === "required") return { tone: "waiting", text: "レビューの承認を待っています" };
      return { tone: "blocked", text: "リポジトリのルールにより、まだマージできません" };
    case "unknown":
      return { tone: "waiting", text: "マージできるか GitHub で確認しています…" };
    case "ready":
      if (failed > 0) return { tone: "waiting", text: "失敗したチェックがありますが、マージできます" };
      if (pending > 0) return { tone: "waiting", text: "実行中のチェックがありますが、マージできます" };
      return { tone: "ready", text: "マージできます" };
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

const PROBLEMS = {
  notInstalled: {
    heading: "GitHub CLI がインストールされていません",
    text: "プルリクエストと CI の状態は GitHub CLI（gh）で取得します。ターミナルで「brew install gh」を実行し、「gh auth login」でログインしてください。",
  },
  loggedOut: {
    heading: "GitHub にログインしていません",
    text: "ターミナルで「gh auth login」を実行してください。",
  },
  noRemote: {
    heading: "GitHub のリポジトリではありません",
    text: "このリポジトリには GitHub のリモートがありません。",
  },
  unreachable: {
    heading: "GitHub から取得できませんでした",
    text: "ネットワーク接続とリポジトリへのアクセス権を確認してください。",
  },
} as const satisfies Record<Exclude<PullRequestProblem, "rateLimited">, unknown>;

const clockTime = new Intl.DateTimeFormat("ja-JP", { hour: "numeric", minute: "2-digit" });

/** Why nothing, or nothing new, is known of a pull request, and what the user can do about it. */
export const problemTextOf = ({
  problem,
  retryAt,
}: Pick<WorktreePullRequest, "problem" | "retryAt">): { readonly heading: string; readonly text: string } | null => {
  if (problem === null) return null;
  if (problem !== "rateLimited") return PROBLEMS[problem];
  const until = retryAt === undefined ? "しばらく" : `${clockTime.format(retryAt)} まで`;
  return {
    heading: `GitHub API の利用上限に近いため、${until}自動更新を止めています`,
    text: "利用上限はエージェントやターミナルで使う gh と共通です。",
  };
};
