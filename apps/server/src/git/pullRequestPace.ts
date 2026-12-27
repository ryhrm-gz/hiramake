import { checksState, type PullRequestProblem, type WorktreePullRequest } from "@hiramake/protocol";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** How often a pull request may be read. Each is a multiple of those before it, for `isDue`. */
const STEPS = [15 * SECOND, 30 * SECOND, MINUTE, 5 * MINUTE] as const;
const [SHORTEST, , , LONGEST] = STEPS;
/** The longest while the user waits for its checks. */
const LONGEST_AWAITED = MINUTE;
/** What has not changed for this many times as long is read again. A change is so seen late by 5% at most. */
const PATIENCE = 20;
/** What is this old is read again when the user looks at it. */
const STALE = 30 * SECOND;
const LONGEST_RETRY = 15 * MINUTE;

/** What is known of the pull request of one worktree. */
export interface Reading {
  readonly known: WorktreePullRequest;
  readonly at: number;
  /** When the pull request was last seen to change, or something was done to it. */
  readonly changedAt: number;
  /** Whether checks have run that the user has not been told the outcome of. */
  readonly hasNews: boolean;
  /** How many reads in a row GitHub did not answer. */
  readonly failures: number;
  /** When to ask again after one that it did not answer, or was not asked for. */
  readonly retryAt: number | null;
}

/** When to ask again after `failures` reads in a row that GitHub did not answer. */
export const retryAfter = (problem: PullRequestProblem | null, failures: number, at: number): number | null =>
  problem === "unreachable" || problem === "rateLimited"
    ? at + Math.min(MINUTE * 2 ** (failures - 1), LONGEST_RETRY)
    : null;

/** How long to wait between two reads: the longer nothing has changed, the longer. */
export const intervalOf = (
  { known: { pullRequest }, changedAt, hasNews }: Pick<Reading, "known" | "changedAt" | "hasNews">,
  now: number,
): number => {
  if (pullRequest?.state !== "open") return LONGEST;
  const longest = hasNews || checksState(pullRequest) === "pending" ? LONGEST_AWAITED : LONGEST;
  const wait = Math.min((now - changedAt) / PATIENCE, longest);
  return STEPS.findLast((step) => step <= wait) ?? SHORTEST;
};

/**
 * Whether to read it again without being asked to. The time is cut into pieces as long as the interval, and one read
 * is due in each, so that all worktrees come due together and GitHub is asked for them at once.
 */
export const isDue = (reading: Reading | undefined, now: number): boolean => {
  if (reading === undefined) return true;
  if (reading.retryAt !== null) return now >= reading.retryAt;
  const interval = intervalOf(reading, now);
  return Math.floor(now / interval) > Math.floor(reading.at / interval);
};

/** Whether what is known is too old to be looked at. */
export const isStale = (reading: Reading | undefined, now: number): boolean =>
  reading === undefined || now - reading.at >= STALE;
