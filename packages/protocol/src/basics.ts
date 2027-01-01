/** What the parts of the protocol have in common. All of it is exported by `index.ts`. */
import { Schema } from "effect";

export const ProviderKinds = ["claude", "antigravity", "grok"] as const;
export const ProviderKind = Schema.Literals(ProviderKinds);
export type ProviderKind = typeof ProviderKind.Type;

export const EffortLevels = ["low", "medium", "high", "xhigh", "max"] as const;
export const EffortLevel = Schema.Literals(EffortLevels);
export type EffortLevel = typeof EffortLevel.Type;
export const isEffortLevel = Schema.is(EffortLevel);

/**
 * The model that does a job the app has for one, such as naming a branch. `model` and `effort` are null for the
 * provider's defaults, as for a new thread.
 */
export const ModelChoice = Schema.Struct({
  provider: ProviderKind,
  model: Schema.NullOr(Schema.String),
  effort: Schema.NullOr(EffortLevel),
});
export type ModelChoice = typeof ModelChoice.Type;

export const UsageWindowKinds = ["fiveHour", "weekly"] as const;
export const UsageWindowKind = Schema.Literals(UsageWindowKinds);
export type UsageWindowKind = typeof UsageWindowKind.Type;

/** The point at which a thread is to stop: once only `remaining` percent of what the window allows are left. */
export const UsageLine = Schema.Struct({
  window: UsageWindowKind,
  remaining: Schema.Int.check(
    Schema.makeFilter((percent) => (percent >= 1 && percent <= 99) || "Expected a percentage from 1 to 99"),
  ),
});
export type UsageLine = typeof UsageLine.Type;

/**
 * What the app has an agent do with git in a worktree: each is a message in one of its threads, a prompt the server has.
 * A push and a merge take no judgement, so the server runs git for them itself (`pushBranch`,
 * `mergeFromBase`, `mergeIntoBase`).
 */
export const GitActions = [
  "commit",
  "commitAndPush",
  "createPullRequest",
  "resolveConflicts",
  "fixChecks",
  "addressReview",
] as const;
export const GitAction = Schema.Literals(GitActions);
export type GitAction = typeof GitAction.Type;

export const MergeMethod = Schema.Literals(["merge", "squash", "rebase"]);
export type MergeMethod = typeof MergeMethod.Type;
