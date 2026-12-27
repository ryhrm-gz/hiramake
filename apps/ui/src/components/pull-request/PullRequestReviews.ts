import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import type { GitStatus, PullRequest, PullRequestReview } from "@hiramake/protocol";
import alertCircleSvg from "../icon/svg/alert-circle.svg" with { type: "text" };
import checkSvg from "../icon/svg/check.svg" with { type: "text" };
import messageSvg from "../icon/svg/message.svg" with { type: "text" };
import { canRunGitOperation } from "../git/lib/gitOperations";
import { defineIcon } from "../icon/Icon";
import { buttonClass } from "../kit/lib/styles";
import { PullRequestPanelMessage } from "./lib/PullRequestPanelModel";
import { PanelSection } from "./PanelSection";

const VERDICTS = {
  approved: { label: "承認", icon: defineIcon(checkSvg, { size: 14 }), className: "text-gr" },
  changesRequested: { label: "変更を依頼", icon: defineIcon(alertCircleSvg, { size: 14 }), className: "text-re" },
  commented: { label: "コメント", icon: defineIcon(messageSvg, { size: 14 }), className: "text-tx-2" },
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
  }: { readonly status: GitStatus; readonly pullRequest: PullRequest; readonly busy: boolean },
) => {
  const { reviews, review } = pullRequest;
  if (reviews.length === 0 && review !== "required") return null;
  const summary = review === "required" ? "承認が必要です" : null;
  return PanelSection(h, { key: "reviews", heading: "レビュー", summary }).children(
    reviews.length > 0 &&
      h.ul.class("flex flex-col gap-2.5").children(reviews.map((item) => ReviewRow(h, item))),
    canRunGitOperation(status, pullRequest, "addressReview") &&
      Button(h, {
        props: { disabled: busy },
        onPress: PullRequestPanelMessage.ClickedOperation({ operation: "addressReview" }),
      })
        .class(buttonClass("secondary", "xs"), "self-start")
        .children("エージェントに対応を依頼"),
  );
};

/** `li`: who said what, and the start of it. */
const ReviewRow = (h: H, { author, verdict, text }: PullRequestReview) => {
  const { label, icon, className } = VERDICTS[verdict];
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
