import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { WorktreeGitStatus } from "../../services/GitQueries";
import { ShowWorktreeGit } from "./lib/windowParts";

/** Tells the window's sidebar what git says of a worktree, once it is read. */
export const WorktreeGitNoDeps = Html.component({
  name: "WorktreeGit",
  props: Schema.Struct({
    path: Schema.String,
    /** The branch that the sidebar names, which may be the project's primary one. */
    branch: Schema.NullOr(Schema.String),
    connected: Schema.Boolean,
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    status: {
      query: WorktreeGitStatus,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { path, branch } = h.props;
    const result = h.queries.status;
    if (!AsyncResult.isSuccess(result)) return View.text("");
    const { totalFiles, ahead, behind, primaryBranch } = result.value;
    const isPrimary = branch !== null && primaryBranch === branch;
    return h.div.onMount(ShowWorktreeGit({ state: { path, changedFiles: totalFiles, ahead, behind, isPrimary } }));
  },
});
