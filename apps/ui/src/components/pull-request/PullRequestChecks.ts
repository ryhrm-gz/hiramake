import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import type { GitStatus, PullRequest, PullRequestCheck } from "@hiramake/protocol";
import checkSvg from "../icon/svg/check.svg" with { type: "text" };
import closeSvg from "../icon/svg/close.svg" with { type: "text" };
import { canRunGitOperation } from "../git/lib/gitOperations";
import { defineIcon } from "../icon/Icon";
import { LoadingIcon } from "../icon/LoadingIcon";
import { durationLabel } from "../kit/lib/durationLabel";
import { buttonClass } from "../kit/lib/styles";
import { PullRequestPanelMessage } from "./lib/PullRequestPanelModel";
import { canRerun, checksSummary, countChecks, listedChecks } from "./lib/pullRequestState";
import { PanelSection } from "./PanelSection";

const FailedIcon = defineIcon(closeSvg, { size: 14, label: "失敗" });
const PassedIcon = defineIcon(checkSvg, { size: 14, label: "成功" });

type H = Html.H<PullRequestPanelMessage>;

interface Options {
  readonly status: GitStatus;
  readonly pullRequest: PullRequest;
  readonly busy: boolean;
}

/**
 * What CI says of the last commit, and what to do about what failed.
 *
 * ```
 * PanelSection
 * ├─ ul
 * │  └─ CheckRow (one per check)
 * ├─ p (how many were skipped)
 * └─ FailedActions (while one has failed)
 * ```
 */
export const PullRequestChecks = (h: H, options: Options) => {
  const { pullRequest } = options;
  const checks = listedChecks(pullRequest);
  const skipped = countChecks(pullRequest, "skipped");
  return PanelSection(h, { key: "checks", heading: "チェック", summary: checksSummary(pullRequest) }).children(
    checks.length > 0 && h.ul.class("flex flex-col").children(checks.map((check, index) => CheckRow(h, check, index))),
    skipped > 0 &&
      h.p
        .class("text-2xs text-tx-2")
        .children(checks.length > 0 ? `ほかに ${skipped} 件がスキップされました` : `${skipped} 件がスキップされました`),
    countChecks(pullRequest, "failed") > 0 && FailedActions(h, options),
  );
};

/** `li`: how the check went, its name and how long it took. It leads to its log. */
const CheckRow = (h: H, check: PullRequestCheck, index: number) => {
  const { name, workflow, url, seconds } = check;
  const content = [
    CheckMark(h, check),
    h.span
      .class("flex-1 min-w-0 truncate text-tx")
      .children(name, workflow !== null && h.span.class("text-tx-2").children(` · ${workflow}`)),
    seconds !== null && h.span.class("shrink-0 text-2xs tabular-nums text-tx-2").children(durationLabel(seconds)),
  ];
  const rowClass = "h-7.5 -mx-2 px-2 flex items-center gap-2 rounded-lg text-xs";
  return h.li
    .key(`${workflow}:${name}:${index}`)
    .attr("title", workflow === null ? name : `${workflow} / ${name}`)
    .children(
      url === null
        ? h.div.class(rowClass).children(...content)
        : h.a
            .attrs({ href: url, target: "_blank", rel: "noopener noreferrer" })
            .class(rowClass, "hover:bg-bg-2 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-bl")
            .children(...content),
    );
};

const CheckMark = (h: H, { status }: PullRequestCheck) => {
  switch (status) {
    case "failed":
      return FailedIcon(h).class("text-re");
    case "passed":
      return PassedIcon(h).class("text-gr");
    default:
      return h.span
        .attrs({ role: "img", "aria-label": "実行中" })
        .class("shrink-0 inline-flex text-bl")
        .children(LoadingIcon(h, { size: 14 }));
  }
};

/** `div`: has an agent look into it, or runs it again. */
const FailedActions = (h: H, { status, pullRequest, busy }: Options) =>
  h.div.class("flex flex-wrap gap-2").children(
    canRunGitOperation(status, pullRequest, "fixChecks") &&
      Button(h, {
        props: { disabled: busy },
        onPress: PullRequestPanelMessage.ClickedOperation({ operation: "fixChecks" }),
      })
        .class(buttonClass("secondary", "xs"))
        .children("エージェントに修正を依頼"),
    canRerun(pullRequest) &&
      Button(h, {
        props: { disabled: busy },
        onPress: PullRequestPanelMessage.ClickedRerun({ number: pullRequest.number }),
      })
        .class(buttonClass("secondary", "xs"))
        .children("失敗したジョブを再実行"),
  );
