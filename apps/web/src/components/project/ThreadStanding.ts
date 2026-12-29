import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import type { WorktreeStanding } from "@hiramake/protocol/window";
import { AppLocale, t } from "../../services/AppLanguage";
import { WorktreeGitStatus } from "../../services/GitQueries";
import { LivePullRequest } from "../../services/PullRequestQueries";
import { pullRequestOf, standingOf } from "../git/lib/gitOperations";

const standingLabel = (standing: WorktreeStanding | null, language?: Language): string | null => {
  const tr = t(language);
  switch (standing) {
    case "conflicts":
      return tr("project.standingConflicts");
    case "changesRequested":
      return tr("project.standingChangesRequested");
    case "mergeable":
      return tr("project.standingMergeable");
    case "removable":
    case null:
      return null;
  }
};

/** `span`: the pull request of a worktree whose changes wait for the user, and how far it is, such as `#41 マージ可`. */
export const ThreadStandingNoDeps = Html.component({
  name: "ThreadStanding",
  props: Schema.Struct({ path: Schema.String }),
  model: Schema.Struct({}),
  message: Schema.Never,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    status: { query: WorktreeGitStatus, args: ({ props }) => ({ path: props.path }) },
    pullRequest: { query: LivePullRequest, args: ({ props }) => ({ path: props.path }) },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    if (!AsyncResult.isSuccess(h.queries.status)) return View.text("");
    const known = AsyncResult.isSuccess(h.queries.pullRequest) ? h.queries.pullRequest.value : null;
    const pullRequest = pullRequestOf(h.queries.status.value, known);
    const parts = [
      pullRequest === null ? null : `#${pullRequest.number}`,
      standingLabel(standingOf(h.queries.status.value, pullRequest), h.reads.lang),
    ].filter((part) => part !== null);
    return parts.length === 0
      ? View.text("")
      : h.span.class("shrink-0 tabular-nums before:content-['·'] before:mr-1.5").children(parts.join(" "));
  },
});
