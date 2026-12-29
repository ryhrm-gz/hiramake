import {
  type PatrolInterval,
  type ProjectThread,
  type ProjectThreadStatus,
  type PullRequest,
  checksState,
} from "@hiramake/protocol";
import { getServerLanguage } from "../host/ServerLanguage";

/**
 * A look at the project while nobody asks for anything (`ProjectSettings.patrol`). It only tells the user what it finds.
 * It is no turn of the lead's, whose conversation it would fill up.
 */
export const PATROL_MILLIS: Readonly<Record<Exclude<PatrolInterval, "off">, number>> = {
  fourHours: 4 * 60 * 60 * 1000,
  daily: 24 * 60 * 60 * 1000,
};

/** Nobody is interested any more in a project in which nothing was done for this long. */
export const PATROL_ENDS_MILLIS = 5 * 24 * 60 * 60 * 1000;

export interface PatrolledThread {
  readonly item: ProjectThread;
  readonly status: ProjectThreadStatus;
  readonly pullRequest: PullRequest | null;
}

const states: Readonly<Record<ProjectThreadStatus, string>> = {
  needsYou: "waits for the user",
  review: "ready for the user to look at",
  working: "at work",
  waiting: "waits for its turn",
  proposed: "proposed, and not started by the user",
  completed: "completed",
};

const pullRequestFacts = (pullRequest: PullRequest): string => {
  const { number, isDraft, mergeState, review, reviews } = pullRequest;
  const facts = [
    isDraft ? "draft" : "open",
    `checks: ${checksState(pullRequest)}`,
    `merge: ${mergeState}`,
    ...(review === null ? [] : [`review: ${review}`]),
    ...reviews.map(({ author, verdict }) => `${author}: ${verdict}`),
  ];
  return `pull request #${number} (${facts.join(", ")})`;
};

/** How the open threads stand. It is the same as long as nothing new has come up. */
export const patrolFacts = (threads: ReadonlyArray<PatrolledThread>): string =>
  threads
    .map(({ item, status, pullRequest }) => {
      const outcome = item.report === null ? null : `its last turn: ${item.report.outcome}`;
      const facts = [states[status], outcome, pullRequest === null ? null : pullRequestFacts(pullRequest)];
      return `- "${item.title}": ${facts.filter((fact) => fact !== null).join("; ")}`;
    })
    .join("\n");

const NOTHING = "NOTHING";

export const patrolPrompt = (input: {
  readonly name: string;
  readonly goal: string;
  readonly facts: string;
  /** What the facts were the last time; empty if there was none. */
  readonly before: string;
}): string => `You keep an eye on a software project for its user while they do something else. You can change nothing and need no tools: all there is to know is below.

Project: ${input.name}
Goal: ${input.goal || "(none written)"}

How its threads stand now:
${input.facts}

How they stood the last time you looked:
${input.before || "(this is the first time)"}

Tell the user what has come up since then that they have to do something about, such as a pull request that can be merged or work that waits for them. Name the threads by their titles. Write at most three sentences in ${new Intl.DisplayNames("en", { type: "language" }).of(getServerLanguage())}, with no greeting and no heading.

If nothing needs them, answer only with ${NOTHING}.`;

/** The words for the user in a model's answer, or null if there is nothing to tell. */
export const patrolReport = (answer: string): string | null => {
  const text = answer.trim();
  return text === "" || text.replace(/[^\p{L}]/gu, "").toUpperCase() === NOTHING ? null : text;
};
