import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { View } from "effect/ui";
import { Html } from "effect/ui/html";
import starFilledSvg from "@tabler/icons/filled/star.svg" with { type: "text" };
import { WorktreeGitStatus } from "../../services/GitQueries";
import { defineIcon } from "../icon/Icon";

const PrimaryIcon = defineIcon(starFilledSvg, { size: 12 });

/** `span`: a star after the name of the project's primary branch. Nothing after any other branch. */
export const PrimaryBranchMarkNoDeps = Html.component({
  name: "PrimaryBranchMark",
  props: Schema.Struct({
    path: Schema.String,
    /** The branch whose name the mark follows. */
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
    const { status } = h.queries;
    const { branch } = h.props;
    if (branch === null || !AsyncResult.isSuccess(status) || status.value.primaryBranch !== branch)
      return View.text("");
    return h.span
      .attr("title", "プライマリブランチ")
      .class("shrink-0 inline-flex text-tx-2")
      .children(PrimaryIcon(h, { label: "プライマリブランチ" }));
  },
});
