import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { View } from "effect/ui";
import { Html } from "effect/ui/html";
import gitBranchSvg from "@tabler/icons/outline/git-branch.svg" with { type: "text" };
import { WorktreeGitStatus } from "../../services/GitQueries";
import { tildePath } from "../../state/WorkspaceState";
import { defineIcon } from "../icon/Icon";
import { headLabel } from "./lib/headLabel";

const BranchIcon = defineIcon(gitBranchSvg, { size: 12 });

/** `span`: what a worktree has checked out, with its folder in the tip. Nothing for a folder without a branch. */
export const WorktreeBranchNoDeps = Html.component({
  name: "WorktreeBranch",
  props: Schema.Struct({
    path: Schema.String,
    /** The branch the server last reported, shown until git's status is read. */
    branch: Schema.NullOr(Schema.String),
    /** The user's home folder, shown as `~`. */
    homeDir: Schema.NullOr(Schema.String),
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
    const { status } = h.queries;
    const label = AsyncResult.isSuccess(status) ? headLabel(status.value) : h.props.branch;
    if (label === null) return View.text("");
    return h.span
      .attr("title", `${label}\n${tildePath(h.props.path, h.props.homeDir)}`)
      .class("min-w-0 flex items-center gap-1.5")
      .children(BranchIcon(h, { label: "ブランチ" }).class("shrink-0"), h.span.class("truncate").children(label));
  },
});
