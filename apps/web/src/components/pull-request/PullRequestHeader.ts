import type { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import type { PullRequest } from "@hiramake/protocol";
import { t } from "../../services/AppLanguage";
import gitMergeSvg from "@hiramake/design/icons/git-merge.svg" with { type: "text" };
import gitPullRequestSvg from "@hiramake/design/icons/git-pull-request.svg" with { type: "text" };
import gitPullRequestDraftSvg from "@hiramake/design/icons/git-pull-request-draft.svg" with { type: "text" };
import worldSvg from "@hiramake/design/icons/world.svg" with { type: "text" };
import { paneHeaderClass } from "../files/lib/styles";
import { RefreshButton } from "../files/PaneActions";
import { LineStats } from "../git/ChangeMark";
import { defineIcon } from "../icon/Icon";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { PullRequestPanelMessage } from "./lib/PullRequestPanelModel";

const PullRequestIcon = defineIcon(gitPullRequestSvg, { size: 14 });
const DraftIcon = defineIcon(gitPullRequestDraftSvg, { size: 14 });
const MergedIcon = defineIcon(gitMergeSvg, { size: 14 });
const WorldIcon = defineIcon(worldSvg, { size: 14 });

type H = Html.H<PullRequestPanelMessage>;

/**
 * ```
 * header
 * ├─ h2  the number and StateBadge
 * └─ div actions  OpenOnGitHub, RefreshButton
 * ```
 */
export const PullRequestHeader = (
  h: H,
  options: {
    readonly pullRequest: PullRequest | null;
    readonly connected: boolean;
    readonly refreshing: boolean;
    readonly language?: Language | undefined;
  },
) => {
  const { pullRequest, connected, refreshing, language } = options;
  const tr = t(language);
  return h.header.class(paneHeaderClass).children(
    h.h2
      .class("min-w-0 flex items-center gap-2 text-xs")
      .children(
        pullRequest === null ? tr("common.toolPullRequest") : tr("pr.headerNumber", { number: pullRequest.number }),
        pullRequest !== null && StateBadge(h, pullRequest, language),
      ),
    h.div.class("shrink-0 flex items-center gap-0.5").children(
      pullRequest !== null && OpenOnGitHub(h, pullRequest, language),
      RefreshButton(h, {
        disabled: !connected || refreshing,
        refreshing,
        onPress: PullRequestPanelMessage.ClickedRefresh(),
        language,
      }),
    ),
  );
};

const STATES = {
  open: { labelKey: "pr.stateOpen" as const, icon: PullRequestIcon, iconClass: "text-gr", className: "text-gr-tx" },
  draft: { labelKey: "pr.stateDraft" as const, icon: DraftIcon, iconClass: undefined, className: "text-tx-2" },
  merged: { labelKey: "pr.stateMerged" as const, icon: MergedIcon, iconClass: "text-pu", className: "text-pu-tx" },
} as const;

/** `span`: whether it is open, still a draft, or merged, in GitHub's colors. */
const StateBadge = (h: H, { state, isDraft }: PullRequest, language?: Language) => {
  const { labelKey, icon, iconClass, className } = STATES[state === "open" && isDraft ? "draft" : state];
  return h.span
    .class("inline-flex items-center gap-1 text-2xs", className)
    .children(icon(h).class(iconClass), t(language)(labelKey));
};

/** `a`: the pull request's page, in the user's browser. */
const OpenOnGitHub = (h: H, { url }: PullRequest, language?: Language) => {
  const label = t(language)("pr.openOnGitHub");
  return withTip(h, {
    key: "open-on-github",
    label,
    trigger: h.a
      .attrs({ href: url, target: "_blank", rel: "noopener noreferrer", "aria-label": label })
      // A link is never `enabled`, which the hover of a button asks for.
      .class(iconButtonClass(), "shrink-0 hover:bg-ui hover:text-tx")
      .children(WorldIcon(h)),
  });
};

/** `div`: the title, then which branch goes into which and how much that changes. */
export const PullRequestSummary = (h: H, pullRequest: PullRequest, language?: Language) => {
  const { title, branch, baseBranch, changedFiles } = pullRequest;
  return h.div
    .key("summary")
    .class("flex flex-col gap-1.5")
    .children(
      h.h3.class("text-md font-semibold text-tx leading-[1.4] wrap-anywhere").children(title),
      h.div
        .class("flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-tx-2")
        .children(
          h.span.class("min-w-0 wrap-anywhere").children(`${branch} → ${baseBranch}`),
          h.span.class("shrink-0 tabular-nums").children(t(language)("pr.changedFiles", { count: changedFiles })),
          LineStats(h, pullRequest),
        ),
    );
};
