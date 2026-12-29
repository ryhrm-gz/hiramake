import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { checksState } from "@hiramake/protocol";
import { WorktreeGitStatus } from "../../services/GitQueries";
import { LivePullRequest } from "../../services/PullRequestQueries";
import { pullRequestOf, standingOf } from "../git/lib/gitOperations";
import { ShowWorktreeGit } from "./lib/windowParts";

/** Tells the window's sidebar what git says of a worktree, once it is read, and how its pull request is. */
export const WorktreeGitNoDeps = Html.component({
  name: "WorktreeGit",
  props: Schema.Struct({
    path: Schema.String,
    connected: Schema.Boolean,
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    status: {
      query: WorktreeGitStatus,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
    pullRequest: {
      query: LivePullRequest,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { path } = h.props;
    const result = h.queries.status;
    if (!AsyncResult.isSuccess(result)) return View.text("");
    const { totalFiles, ahead, behind } = result.value;
    const known = AsyncResult.isSuccess(h.queries.pullRequest) ? h.queries.pullRequest.value : null;
    const pullRequest = pullRequestOf(result.value, known);
    return h.div.onMount(
      ShowWorktreeGit({
        state: {
          path,
          changedFiles: totalFiles,
          ahead,
          behind,
          standing: standingOf(result.value, pullRequest),
          pullRequest:
            pullRequest === null
              ? null
              : {
                  number: pullRequest.number,
                  state: pullRequest.state === "open" && pullRequest.isDraft ? "draft" : pullRequest.state,
                  checksFailed: pullRequest.state === "open" && checksState(pullRequest) === "failed",
                },
        },
      }),
    );
  },
});
