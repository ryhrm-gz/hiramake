import type {
  ProjectActionProposal,
  ProjectMessage,
  ProjectOutcome,
  ProjectState,
  ProjectThread,
} from "@hiramake/protocol";

/**
 * What the server writes to the agents of a project (`ProjectMessage`). The user sees a line for each in the
 * conversation, and not these words.
 */
const byServer = "hiramake sent this message; the user did not write it.";

export const welcomeText = (project: ProjectState): string => `<project_created>
The user has just made this project. This conversation is empty, and they wait for your first message. ${byServer}

Take a short look first, no more than about ten calls: the README and AGENTS.md of the repositories, how they are laid out, and the last commits. Change nothing, and run nothing that takes long.

Then write to the user, in no more than five sentences:
${
  project.goal === ""
    ? `- Say in one sentence what you lead, by the project's name and what you saw.
- Ask what they want to get done. Propose no threads yet.`
    : `- Say in your own words what the goal comes down to, as you understand it now that you have seen the code.
- Propose the first threads with \`propose_threads\`: one to three, the ones that make sense to start with. If it takes a closer look to tell what there is to do, propose that look as the first thread.
- Ask a question only if the first threads hang on the answer, and no more than one.`
}
Don't introduce yourself or explain how projects work.
</project_created>`;

/** What is known of a thread that the lead hears of. */
export interface ThreadResult {
  readonly item: ProjectThread;
  /** Null: it still works. */
  readonly outcome: ProjectOutcome | null;
  readonly folder: string | null;
  readonly branch: string | null;
  /** The files that its branch changes, or null where that can't be told. */
  readonly files: number | null;
}

const outcomes: Readonly<Record<ProjectOutcome, string>> = {
  done: "It says that it is done, and there is nothing to merge.",
  review: "It has changes to look at.",
  decision: "It can't go on without an answer.",
  failed: "It failed.",
  stopped: "It was stopped.",
  stuck: "It tried to repair its pull request, but could not.",
};

const unsent =
  "Its turn is over, but the next message in its queue could not be sent. That stays there until the user sends or removes it.";

const resultText = ({ item, outcome, folder, branch, files }: ThreadResult): string => {
  const isUnsent = item.report?.unsent === true;
  const facts = [
    outcome === null ? "It is still at work." : isUnsent ? unsent : outcomes[outcome],
    folder === null ? null : `Worktree: ${folder}`,
    branch === null ? null : `Branch: ${branch}`,
    files === null ? null : `Changed files: ${files}`,
    `Done when: ${item.doneWhen}`,
  ].filter((fact) => fact !== null);
  const said = item.report?.text ?? "";
  return `<thread id="${item.itemId}" title=${JSON.stringify(item.title)}>
${facts.join("\n")}${said === "" ? "" : `\n\n${isUnsent ? "Why" : "What it said last"}:\n${said}`}
</thread>`;
};

/** What the user wrote last, and what the lead wanted to do next, as both may be a long way up by now. */
const context = (asked: string | null, notes: ReadonlyArray<string>): string =>
  [
    asked === null ? null : `The user's last message to you was:\n${asked}`,
    notes.length === 0 ? null : `What you wanted to do next:\n${notes.map((note) => `- ${note}`).join("\n")}`,
  ]
    .filter((part) => part !== null)
    .join("\n\n");

const notesOf = (results: ReadonlyArray<ThreadResult>): ReadonlyArray<string> => [
  ...new Set(results.map(({ item }) => item.note).filter((note) => note !== "")),
];

const joined = (...parts: ReadonlyArray<string>): string => parts.filter((part) => part !== "").join("\n\n");

export const resultsText = (
  results: ReadonlyArray<ThreadResult>,
  { overdue, asked }: { readonly overdue: boolean; readonly asked: string | null },
): string => {
  const threads = results.map(resultText).join("\n");
  const wantsMore = overdue
    ? "They take longer than expected. Look with `read_thread` at how far they are, and tell the user in one or two sentences. Leave them to their work unless something is clearly wrong. You hear of them again."
    : "What the threads say is something to check, not a result. Look at the diff in each worktree and run what `done_when` names. Then go on as you were told to: have the thread correct what is wrong, answer what you can, and tell the user what is ready for them or what they have to decide.";
  return joined(
    `<thread_results>\n${threads}\n</thread_results>`,
    context(asked, notesOf(results)),
    `${overdue ? "You wait for these threads." : "These threads that you waited for have come to a stop."} ${byServer} ${wantsMore}`,
  );
};

export const mergedText = (
  items: ReadonlyArray<ProjectThread>,
  { asked, startsAtOnce }: { readonly asked: string | null; readonly startsAtOnce: boolean },
): string =>
  joined(
    `<merged>\n${items.map(({ itemId, title }) => `<thread id="${itemId}" title=${JSON.stringify(title)} />`).join("\n")}\n</merged>`,
    context(asked, []),
    `The changes of ${items.length === 1 ? "this thread are" : "these threads are"} merged. ${byServer} If something is left to do for the goal, ${
      startsAtOnce ? "have it done" : "propose it"
    } with \`propose_threads\`. If nothing is, or it hangs on what the user wants, say so in a sentence or two.`,
  );

export const timerText = (note: string, asked: string | null): string =>
  joined(
    `<timer>\n${note}\n</timer>`,
    context(asked, []),
    `This is the time at which you wanted to go on, with what you wrote down for it. ${byServer} Write to the user only if there is something to tell.`,
  );

export const resumedText = (role: "lead" | "member"): string => `<resumed>
Your last turn was cut short: the user paused the project, or the app was closed. Now the user has it go on. ${byServer}

Go on from where you were. Files may have changed since, so look before you edit.${
  role === "member" ? " Call `finish_work` when you are finished." : ""
}
</resumed>`;

export const actionsSettledText = (actions: ReadonlyArray<ProjectActionProposal>, asked: string | null): string => {
  const lines = actions.map(({ actionId, summary, decision, outcome }) => {
    const result =
      decision === "declined"
        ? "Declined by the user."
        : outcome === null
          ? "Approved."
          : outcome._tag === "Succeeded"
            ? `Approved and succeeded: ${outcome.message}`
            : `Approved, but failed: ${outcome.error}`;
    return `<action id="${actionId}" summary=${JSON.stringify(summary)}>\n${result}\n</action>`;
  });
  const notes = [...new Set(actions.map(({ note }) => note).filter((note) => note !== ""))];
  return joined(
    `<action_results>\n${lines.join("\n")}\n</action_results>`,
    context(asked, notes),
    `The user has decided on the actions you proposed. ${byServer} Continue from here, or tell the user if an approved action failed or if something else needs their decision.`,
  );
};

export interface PendingMemberApproval {
  readonly itemId: string;
  readonly title: string;
  readonly requestId: string;
  readonly tool: string;
  readonly reason: string | null;
  readonly input: string;
  readonly isQuestion: boolean;
}

export const approvalsNeededText = (items: ReadonlyArray<PendingMemberApproval>, asked: string | null): string => {
  const lines = items.map(({ itemId, title, requestId, tool, reason, input, isQuestion }) =>
    [
      `<approval itemId="${itemId}" title=${JSON.stringify(title)} requestId="${requestId}" kind="${isQuestion ? "question" : "approval"}" tool=${JSON.stringify(tool)}>`,
      ...(reason ? [`Reason: ${reason}`] : []),
      input,
      `</approval>`,
    ].join("\n"),
  );
  return joined(
    `<member_approvals>\n${lines.join("\n")}\n</member_approvals>`,
    context(asked, []),
    `Member threads are waiting for approval, and this project delegates approval judgment to you. ${byServer} Inspect each request carefully against the project goal and instructions. Use \`respond_to_member_approval\` (or \`answer_member_question\` for questions) for requests you can safely decide. If a request is risky, destructive, or needs the user's own judgment, leave it open and ask the user in a few sentences.`,
  );
};

/** What the server found when it looked at the project by itself, which the lead has not heard of. */
export const patrolNote = (report: string): string => `<project_check>
hiramake looked at the project while you did not work, and told the user this in this conversation:

${report}
</project_check>`;

/** Why the server wrote, for an agent that gets the conversation anew from the log. */
export const projectMessageEntry = (message: ProjectMessage, text: string): string => {
  switch (message._tag) {
    case "Request":
      return `The lead of the project: ${text}\n(done when: ${message.doneWhen})`;
    case "Welcome":
      return "(hiramake had you greet the user in this new project)";
    case "Results": {
      const items = message.items.map(({ title, outcome }) => `"${title}": ${outcome ?? "still at work"}`);
      return `(hiramake told you of these threads: ${items.join(", ")})`;
    }
    case "Merged":
      return `(hiramake told you that these threads were merged: ${message.items.map(({ title }) => `"${title}"`).join(", ")})`;
    case "Timer":
      return `(hiramake woke you at a time you had set: ${message.note})`;
    case "Resumed":
      return "(hiramake had you go on after you were cut short)";
    case "ActionsSettled":
      return `(hiramake told you of settled actions: ${message.actions
        .map(({ summary, decision, ok }) => `"${summary}": ${decision}${ok === false ? " (failed)" : ""}`)
        .join(", ")})`;
    case "ApprovalsNeeded":
      return `(hiramake woke you for member approvals: ${message.items
        .map(({ title, tool }) => `"${title}" (${tool})`)
        .join(", ")})`;
  }
};
