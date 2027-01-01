import { type GitAction, type GitStatus, hasConflicts, type PullRequest, type Settings } from "@hiramake/protocol";
import { serverMessages } from "../host/ServerLanguage";
import { promptText } from "../providers/promptText";

const TITLES = {
  commit: "gitPrompt.commitTitle",
  commitAndPush: "gitPrompt.commitAndPushTitle",
  createPullRequest: "gitPrompt.createPrTitle",
  resolveConflicts: "gitPrompt.resolveTitle",
  fixChecks: "gitPrompt.fixChecksTitle",
  addressReview: "gitPrompt.addressReviewTitle",
} as const satisfies Record<GitAction, string>;

/**
 * What an agent is asked to do for each git action, in Markdown: the action's name as the heading, and the prompt that
 * the settings have for it. It is a message in a thread the user sees; a thread that begins with it has its heading as
 * the title. What isn't in it, the agent finds out with git: the status may have moved on, all the more while the prompt
 * waits for a turn to be over.
 */
export const gitActionPrompt = (
  action: GitAction,
  status: GitStatus,
  pullRequest: PullRequest | null,
  settings: Pick<Settings, "prompts">,
): string => {
  const { branch, baseBranch, push } = status;
  const prConflictBase =
    action === "resolveConflicts" &&
    pullRequest?.state === "open" &&
    pullRequest.branch === branch &&
    pullRequest.mergeState === "conflicts"
      ? pullRequest.baseBranch
      : null;
  const effectiveBase = prConflictBase ?? baseBranch;
  const variables = {
    ...(branch !== null ? { branch } : {}),
    ...(effectiveBase !== null ? { base: effectiveBase } : {}),
    // Where the branch goes. An upstream of another name, such as the base branch, is never pushed to.
    remote: push?.remote ?? "origin",
    ...(pullRequest !== null ? { pr_url: pullRequest.url } : {}),
  };
  const parts = action === "resolveConflicts" ? resolveConflictsParts(status, effectiveBase) : undefined;
  return `# ${serverMessages()(TITLES[action])}\n\n${promptText(action, settings, variables, parts)}`.trimEnd();
};

/**
 * Without conflicts so far the base branch is taken in first. The app merges into the local one and a pull request into
 * the remote's, so a branch that is to go into either has both.
 */
const resolveConflictsParts = (status: GitStatus, baseBranch: string | null): ReadonlyArray<string> => {
  const { push } = status;
  const started = hasConflicts(status) || baseBranch === null;
  // Without a base branch this is a repository's own folder, or a rebase: what to push is then the user's to decide.
  const pushes = baseBranch !== null && push !== null;
  return [
    "rules",
    started ? "prepareConflicted" : pushes ? "prepareMerge" : "prepareLocalMerge",
    "resolve",
    pushes ? "finishPush" : "finishNoPush",
    "report",
  ];
};
