import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import type { GitStatus, PullRequest, PullRequestReview } from "@hiramake/protocol";
import { t } from "../../services/AppLanguage";
import alertCircleSvg from "@hiramake/design/icons/alert-circle.svg" with { type: "text" };
import checkSvg from "@hiramake/design/icons/check.svg" with { type: "text" };
import messageSvg from "@hiramake/design/icons/message.svg" with { type: "text" };
import { canRunGitOperation } from "../git/lib/gitOperations";
import { defineIcon } from "../icon/Icon";
import { buttonClass } from "../kit/lib/styles";
import { PullRequestPanelMessage } from "./lib/PullRequestPanelModel";
import { PanelSection } from "./PanelSection";

const VERDICTS = {
  approved: { labelKey: "pr.reviewApproved" as const, icon: defineIcon(checkSvg, { size: 14 }), className: "text-gr" },
  changesRequested: {
    labelKey: "pr.reviewChangesRequested" as const,
    icon: defineIcon(alertCircleSvg, { size: 14 }),
    className: "text-re",
  },
  commented: {
    labelKey: "pr.reviewCommented" as const,
    icon: defineIcon(messageSvg, { size: 14 }),
    className: "text-tx-2",
  },
} as const satisfies Record<PullRequestReview["verdict"], unknown>;

type H = Html.H<PullRequestPanelMessage>;

/**
 * What the reviewers said last. Nothing while there is no review, nor one to wait for.
 *
 * ```
 * PanelSection
 * ├─ ul
 * │  └─ ReviewRow (one per reviewer)
 * └─ button  has an agent see to them
 * ```
 */
export const PullRequestReviews = (
  h: H,
  {
    status,
    pullRequest,
    busy,
    language,
  }: {
    readonly status: GitStatus;
    readonly pullRequest: PullRequest;
    readonly busy: boolean;
    readonly language?: Language | undefined;
  },
) => {
  const tr = t(language);
  const { reviews, review } = pullRequest;
  if (reviews.length === 0 && review !== "required") return null;
  const summary = review === "required" ? tr("pr.reviewRequiredSummary") : null;
  return PanelSection(h, { key: "reviews", heading: tr("pr.reviewsHeading"), summary }).children(
    reviews.length > 0 &&
      h.ul.class("flex flex-col gap-2.5").children(reviews.map((item) => ReviewRow(h, item, language))),
    canRunGitOperation(status, pullRequest, "addressReview") &&
      Button(h, {
        props: { disabled: busy },
        onPress: PullRequestPanelMessage.ClickedOperation({ operation: "addressReview" }),
      })
        .class(buttonClass("secondary", "xs"), "self-start")
        .children(tr("pr.askAgentReview")),
  );
};

/** `li`: who said what, and the start of it. */
const ReviewRow = (h: H, { author, verdict, text }: PullRequestReview, language?: Language) => {
  const { labelKey, icon, className } = VERDICTS[verdict];
  const label = t(language)(labelKey);
  return h.li
    .key(author)
    .class("flex gap-2 text-xs")
    .children(
      icon(h).class("mt-0.5", className),
      h.div
        .class("min-w-0 flex flex-col gap-0.5")
        .children(
          h.div.children(h.span.class("text-tx").children(author), h.span.class("text-tx-2").children(` · ${label}`)),
          text !== "" && h.p.class("line-clamp-3 leading-normal text-tx-2 wrap-anywhere").children(text),
        ),
    );
};
