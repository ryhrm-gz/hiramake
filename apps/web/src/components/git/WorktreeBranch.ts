import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { View } from "effect/ui";
import { Html } from "effect/ui/html";
import gitBranchSvg from "@hiramake/design/icons/git-branch.svg" with { type: "text" };
import { AppLocale, t } from "../../services/AppLanguage";
import { WorktreeGitStatus } from "../../services/GitQueries";
import { tildePath } from "../../state/WorkspaceState";
import { defineIcon } from "../icon/Icon";
import { NameText } from "../kit/NameText";
import { LineStats } from "./ChangeMark";
import { lineTotals } from "./lib/lineTotals";
import { headLabel } from "./lib/headLabel";

const BranchIcon = defineIcon(gitBranchSvg, { size: 12 });

/**
 * `span`: what a worktree has checked out, with its folder in the tip, and how many lines are uncommitted in it, if any
 * are. Nothing for a folder without a branch.
 */
export const WorktreeBranchNoDeps = Html.component({
  name: "WorktreeBranch",
  props: Schema.Struct({
    path: Schema.String,
    /** The branch the server last reported, shown until git's status is read. */
    branch: Schema.NullOr(Schema.String),
    /** A model is making another name for it. */
    naming: Schema.Boolean,
    /** The user's home folder, shown as `~`. */
    homeDir: Schema.NullOr(Schema.String),
    connected: Schema.Boolean,
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
  reads: { lang: { provider: AppLocale, optional: true } },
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
    const status = AsyncResult.isSuccess(h.queries.status) ? h.queries.status.value : null;
    const label = status !== null ? headLabel(status) : h.props.branch;
    if (label === null) return View.text("");
    const lines = lineTotals(
      (status?.files ?? []).flatMap((file) => [
        { additions: file.stagedAdditions, deletions: file.stagedDeletions },
        { additions: file.unstagedAdditions, deletions: file.unstagedDeletions },
      ]),
    );
    return h.span
      .attr("title", `${label}\n${tildePath(h.props.path, h.props.homeDir)}`)
      .class("min-w-0 flex items-center gap-1.5")
      .children(
        BranchIcon(h, { label: t(h.reads.lang)("diff.branchIconLabel") }).class("shrink-0"),
        NameText(h, { key: "name", props: { text: label, naming: h.props.naming } }),
        lines.additions + lines.deletions > 0 && LineStats(h, lines),
      );
  },
});
