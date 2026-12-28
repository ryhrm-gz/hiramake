import type { Language, ServerTranslator } from "@hiramake/i18n";
import { type GitAction, type GitStatus, hasConflicts, type PullRequest, type Settings } from "@hiramake/protocol";
import { serverMessages } from "../host/ServerLanguage";

/**
 * What an agent is asked to do for each git action, in Markdown. The prompt is a message in a thread the user sees; a
 * thread that begins with it has its heading as the title. What isn't in it, the agent finds out with git: the status
 * may have moved on, all the more while the prompt waits for a turn to be over.
 */
export const gitActionPrompt = (
  action: GitAction,
  status: GitStatus,
  pullRequest: PullRequest | null,
  { coAuthor }: Pick<Settings, "coAuthor">,
  lang?: Language,
): string => {
  const t = serverMessages(lang);
  const { title, goal, rules, steps, done, report } = PROMPTS[action](t, status, pullRequest);
  return [
    `# ${title}`,
    `## ${t("gitPrompt.headingGoal")}\n${goal}`,
    `## ${t("gitPrompt.headingRules")}\n${bullets([
      ...rules,
      ...(coAuthor ? [] : [t("gitPrompt.noCoAuthorRule")]),
      ...t.list("gitPrompt.commonRules"),
    ])}`,
    `## ${t("gitPrompt.headingSteps")}\n${steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}`,
    `## ${t("gitPrompt.headingDone")}\n${bullets(done)}`,
    `## ${t("gitPrompt.headingReport")}\n${report}`,
  ].join("\n\n");
};

interface Prompt {
  readonly title: string;
  readonly goal: string;
  readonly rules: ReadonlyArray<string>;
  readonly steps: ReadonlyArray<string>;
  readonly done: ReadonlyArray<string>;
  readonly report: string;
}

const bullets = (items: ReadonlyArray<string>) => items.map((item) => `- ${item}`).join("\n");

/** Where the branch goes. An upstream of another name, such as the base branch, is never pushed to. */
const pushOf = (t: ServerTranslator, { branch, push }: GitStatus) => {
  const remote = push?.remote ?? "origin";
  const branchName = branch ?? "";
  return {
    remote,
    step: t("gitPrompt.pushStep", { remote, branch: branchName }),
    done: t("gitPrompt.pushDone", { remote, branch: branchName }),
  };
};

const commit = (t: ServerTranslator): Prompt => ({
  title: t("gitPrompt.commitTitle"),
  goal: t("gitPrompt.commitGoal"),
  rules: [t("gitPrompt.commitLocalOnlyRule"), ...t.list("gitPrompt.commitRules"), t("gitPrompt.retryRule")],
  steps: [t("gitPrompt.inspectStep"), t("gitPrompt.commitStep")],
  done: [t("gitPrompt.cleanTree"), t("gitPrompt.commitNotPushed")],
  report: t("gitPrompt.commitReport"),
});

const commitAndPush = (t: ServerTranslator, status: GitStatus): Prompt => {
  const push = pushOf(t, status);
  return {
    title: t("gitPrompt.commitAndPushTitle"),
    goal: t("gitPrompt.commitAndPushGoal"),
    rules: [...t.list("gitPrompt.commitRules"), t("gitPrompt.retryRule"), t("gitPrompt.rejectedPushRule")],
    steps: [t("gitPrompt.inspectStep"), t("gitPrompt.commitStep"), push.step],
    done: [t("gitPrompt.cleanTree"), push.done],
    report: t("gitPrompt.commitAndPushReport"),
  };
};

const createPullRequest = (t: ServerTranslator, status: GitStatus): Prompt => {
  const push = pushOf(t, status);
  const base = status.baseBranch ?? "";
  return {
    title: t("gitPrompt.createPrTitle"),
    goal: t("gitPrompt.createPrGoal", { branch: status.branch ?? "", base }),
    rules: [
      ...t.list("gitPrompt.createPrRules"),
      ...t.list("gitPrompt.commitRules"),
      t("gitPrompt.retryRule"),
      t("gitPrompt.rejectedPushRule"),
      ...t.list("gitPrompt.createPrBodyRules"),
    ],
    steps: [
      t("gitPrompt.createPrInspectStep"),
      t("gitPrompt.createPrCommitStep"),
      push.step,
      t("gitPrompt.createPrExistingStep"),
      t("gitPrompt.createPrFetchStep", { remote: push.remote, base }),
      t("gitPrompt.createPrTemplateStep"),
      t("gitPrompt.createPrCreateStep", { base }),
    ],
    done: [push.done, t("gitPrompt.createPrDoneExists", { base }), t("gitPrompt.createPrDoneTemplate")],
    report: t("gitPrompt.createPrReport"),
  };
};

const resolveConflicts = (t: ServerTranslator, status: GitStatus): Prompt => {
  const { baseBranch: base } = status;
  // Without a base branch this is a project's own folder, or a rebase: what to push is then the user's to decide.
  const push = base !== null && status.push !== null ? pushOf(t, status) : null;
  const started = hasConflicts(status);
  return {
    title: t("gitPrompt.resolveTitle"),
    goal:
      started || base === null
        ? t("gitPrompt.resolveGoalExisting")
        : t("gitPrompt.resolveGoalMerge", { branch: status.branch ?? "", base }),
    rules: [
      ...t.list("gitPrompt.resolveRules"),
      push === null ? t("gitPrompt.resolveNoPushRule") : t("gitPrompt.rejectedPushRule"),
      t("gitPrompt.resolveNoMergePrRule"),
    ],
    steps: [
      ...(started || base === null ? [t("gitPrompt.resolveStatusStep")] : takeInSteps(t, base, push?.remote ?? null)),
      ...t.list("gitPrompt.resolveSteps"),
      ...(push === null ? [] : [push.step]),
    ],
    done: [
      t("gitPrompt.resolveDoneClean"),
      t("gitPrompt.resolveDoneNoOp"),
      ...(push === null ? [] : [push.done]),
    ],
    report: `${t("gitPrompt.resolveReport")}${push === null ? "" : t("gitPrompt.resolveReportPush")}`,
  };
};

/**
 * Takes the base branch in. The app merges into the local one and a pull request into the remote's, so a branch that is
 * to go into either has both.
 */
const takeInSteps = (t: ServerTranslator, base: string, remote: string | null): ReadonlyArray<string> => [
  t("gitPrompt.takeInStatusStep"),
  ...(remote === null
    ? [t("gitPrompt.takeInLocalOnlyStep", { base })]
    : [t("gitPrompt.takeInFetchStep", { remote, base }), t("gitPrompt.takeInMergeStep", { remote, base })]),
];

/** Both work on what is already on GitHub: what else is in the worktree is the user's. */
const pullRequestRules = (t: ServerTranslator): ReadonlyArray<string> => [
  ...t.list("gitPrompt.prRules"),
  ...t.list("gitPrompt.commitRules"),
  t("gitPrompt.retryRule"),
  t("gitPrompt.rejectedPushRule"),
];

const fixChecks = (t: ServerTranslator, status: GitStatus, pullRequest: PullRequest | null): Prompt => {
  const push = pushOf(t, status);
  const url = pullRequest?.url ?? "";
  return {
    title: t("gitPrompt.fixChecksTitle"),
    goal: t("gitPrompt.fixChecksGoal", { url }),
    rules: [...t.list("gitPrompt.fixChecksRules"), ...pullRequestRules(t)],
    steps: [t("gitPrompt.fixChecksInspectStep", { url }), ...t.list("gitPrompt.fixChecksSteps"), push.step],
    done: [t("gitPrompt.fixChecksDoneRoot"), t("gitPrompt.fixChecksDonePush", { pushDone: push.done })],
    report: t("gitPrompt.fixChecksReport"),
  };
};

const addressReview = (t: ServerTranslator, status: GitStatus, pullRequest: PullRequest | null): Prompt => {
  const push = pushOf(t, status);
  const url = pullRequest?.url ?? "";
  return {
    title: t("gitPrompt.addressReviewTitle"),
    goal: t("gitPrompt.addressReviewGoal", { url }),
    rules: [...t.list("gitPrompt.addressReviewRules"), ...pullRequestRules(t)],
    steps: [
      t("gitPrompt.addressReviewStatusStep"),
      t("gitPrompt.addressReviewFetchStep", { url }),
      ...t.list("gitPrompt.addressReviewSteps"),
      push.step,
    ],
    done: [t("gitPrompt.addressReviewDoneAll"), t("gitPrompt.fixChecksDonePush", { pushDone: push.done })],
    report: t("gitPrompt.addressReviewReport"),
  };
};

const PROMPTS: Record<GitAction, (t: ServerTranslator, status: GitStatus, pullRequest: PullRequest | null) => Prompt> = {
  commit,
  commitAndPush,
  createPullRequest,
  resolveConflicts,
  fixChecks,
  addressReview,
};
