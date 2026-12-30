import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import type { GitStatus, PullRequest, PullRequestCheck } from "@hiramake/protocol";
import { t } from "../../services/AppLanguage";
import checkSvg from "@hiramake/design/icons/check.svg" with { type: "text" };
import closeSvg from "@hiramake/design/icons/close.svg" with { type: "text" };
import { canRunGitOperation } from "../git/lib/gitOperations";
import { defineIcon } from "../icon/Icon";
import { LoadingIcon } from "../icon/LoadingIcon";
import { durationLabel } from "../kit/lib/durationLabel";
import { buttonClass, insetFocusRingClass } from "../kit/lib/styles";
import { PullRequestPanelMessage } from "./lib/PullRequestPanelModel";
import { canRerun, checksSummary, countChecks, listedChecks } from "./lib/pullRequestState";
import { PanelSection } from "./PanelSection";

const FailedIcon = defineIcon(closeSvg, { size: 14 });
const PassedIcon = defineIcon(checkSvg, { size: 14 });

type H = Html.H<PullRequestPanelMessage>;

interface Options {
  readonly status: GitStatus;
  readonly pullRequest: PullRequest;
  readonly busy: boolean;
  readonly language?: Language | undefined;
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
  const { pullRequest, language } = options;
  const tr = t(language);
  const checks = listedChecks(pullRequest);
  const skipped = countChecks(pullRequest, "skipped");
  return PanelSection(h, {
    key: "checks",
    heading: tr("pr.checksHeading"),
    summary: checksSummary(pullRequest, language),
  }).children(
    checks.length > 0 &&
      h.ul.class("flex flex-col").children(checks.map((check, index) => CheckRow(h, check, index, language))),
    skipped > 0 &&
      h.p
        .class("text-2xs text-tx-2")
        .children(
          checks.length > 0
            ? tr("pr.checksSkippedMore", { count: skipped })
            : tr("pr.checksSkippedOnly", { count: skipped }),
        ),
    countChecks(pullRequest, "failed") > 0 && FailedActions(h, options),
  );
};

/** `li`: how the check went, its name and how long it took. It leads to its log. */
const CheckRow = (h: H, check: PullRequestCheck, index: number, language?: Language) => {
  const { name, workflow, url, seconds } = check;
  const content = [
    CheckMark(h, check, language),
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
            .class(rowClass, "hover:bg-bg-2", insetFocusRingClass)
            .children(...content),
    );
};

const CheckMark = (h: H, { status }: PullRequestCheck, language?: Language) => {
  const tr = t(language);
  switch (status) {
    case "failed":
      return FailedIcon(h, { label: tr("pr.checkFailed") }).class("text-re");
    case "passed":
      return PassedIcon(h, { label: tr("pr.checkPassed") }).class("text-gr");
    default:
      return h.span
        .attrs({ role: "img", "aria-label": tr("common.running") })
        .class("shrink-0 inline-flex text-cy")
        .children(LoadingIcon(h, { size: 14 }));
  }
};

/** `div`: has an agent look into it, or runs it again. */
const FailedActions = (h: H, { status, pullRequest, busy, language }: Options) => {
  const tr = t(language);
  return h.div.class("flex flex-wrap gap-2").children(
    canRunGitOperation(status, pullRequest, "fixChecks") &&
      Button(h, {
        props: { disabled: busy },
        onPress: PullRequestPanelMessage.ClickedOperation({ operation: "fixChecks" }),
      })
        .class(buttonClass("secondary", "xs"))
        .children(tr("pr.askAgentFixChecks")),
    canRerun(pullRequest) &&
      Button(h, {
        props: { disabled: busy },
        onPress: PullRequestPanelMessage.ClickedRerun({ number: pullRequest.number }),
      })
        .class(buttonClass("secondary", "xs"))
        .children(tr("pr.rerunFailedJobs")),
  );
};
