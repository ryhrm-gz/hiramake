import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import type { GitStatus, MergeMethod, PullRequest } from "@hiramake/protocol";
import { t } from "../../services/AppLanguage";
import { mergeMethodLabel } from "../../services/PullRequestQueries";
import { canRunGitOperation, type GitOperation, gitOperationLabel } from "../git/lib/gitOperations";
import { buttonClass } from "../kit/lib/styles";
import { selectMenu } from "../kit/SelectMenu";
import { PullRequestPanelMessage } from "./lib/PullRequestPanelModel";
import { canLeaveToGitHub, type MergeOutlook, mergeOf, mergeOutlook } from "./lib/pullRequestState";

type H = Html.H<PullRequestPanelMessage>;

interface Options {
  readonly status: GitStatus;
  readonly pullRequest: PullRequest;
  /** The one the user picked. */
  readonly method: MergeMethod | null;
  readonly busy: boolean;
  readonly language?: Language | undefined;
}

const TONE_CLASSES = {
  ready: "text-gr-tx",
  waiting: "text-tx-2",
  blocked: "text-re-tx",
} as const satisfies Record<MergeOutlook["tone"], string>;

/**
 * The end of the panel: whether the pull request can be merged, and the next thing to do about it.
 *
 * ```
 * footer
 * ├─ p  the outlook
 * └─ div  MethodPicker, then MergeButton or what is in its way
 * ```
 */
export const MergeBox = (h: H, options: Options) => {
  const { status, pullRequest, method, busy, language } = options;
  const tr = t(language);
  const { tone, text } =
    pullRequest.state === "merged"
      ? { tone: "waiting" as const, text: tr("pr.mergedIntoBase", { baseBranch: pullRequest.baseBranch }) }
      : mergeOutlook(status, pullRequest, language);
  return h.footer
    .key("merge")
    .class("shrink-0 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3 px-4 border-t border-ui")
    .children(
      h.p.attr("role", "status").class("min-w-40 flex-1 text-xs", TONE_CLASSES[tone]).children(text),
      h.div.class("ml-auto flex flex-wrap items-center justify-end gap-1.5").children(...actions()),
    );

  /** Runs one of the git button's operations, if it can be. */
  function operation(value: GitOperation, label: string) {
    return (
      canRunGitOperation(status, pullRequest, value) &&
      Button(h, { props: { disabled: busy }, onPress: PullRequestPanelMessage.ClickedOperation({ operation: value }) })
        .key(value)
        .class(buttonClass("primary"))
        .children(label)
    );
  }

  function actions() {
    const { number, baseBranch, mergeState } = pullRequest;
    if (pullRequest.state === "merged") return [operation("removeWorktree", tr("pr.deleteWorktree"))];
    if (mergeState === "conflicts")
      return [operation("resolveConflicts", gitOperationLabel("resolveConflicts", language))];
    if (pullRequest.isDraft) {
      return [SecondaryButton(h, tr("pr.markReady"), PullRequestPanelMessage.ClickedMarkReady({ number }), busy)];
    }
    if (pullRequest.autoMerge) {
      return [
        SecondaryButton(h, tr("pr.cancelAutoMerge"), PullRequestPanelMessage.ClickedCancelAutoMerge({ number }), busy),
      ];
    }
    if ((status.push?.ahead ?? 0) > 0) return [operation("push", gitOperationLabel("push", language))];
    const auto = canLeaveToGitHub(status, pullRequest);
    const merge = mergeOf(pullRequest, { method, auto });
    if (merge === null) return [];
    return [
      (auto || mergeState === "ready") && MethodPicker(h, pullRequest, merge.method, language),
      auto
        ? SecondaryButton(h, tr("pr.enableAutoMerge"), PullRequestPanelMessage.ClickedMerge({ merge }), busy)
        : mergeState !== "behind" &&
          Button(h, {
            props: { disabled: busy || !canRunGitOperation(status, pullRequest, "mergePullRequest") },
            onPress: PullRequestPanelMessage.ClickedMerge({ merge }),
          })
            .key("merge")
            .class(buttonClass("primary"))
            .children(tr("pr.merge")),
      mergeState === "behind" && operation("mergeFromBase", tr("gitOp.pullBase", { baseBranch })),
    ];
  }
};

const SecondaryButton = (h: H, label: string, onPress: PullRequestPanelMessage, disabled: boolean) =>
  Button(h, { props: { disabled }, onPress }).key(label).class(buttonClass("secondary")).children(label);

/** Picks how to merge, where the repository allows more than one way. */
const MethodPicker = (h: H, { mergeMethods }: PullRequest, method: MergeMethod, language?: Language) =>
  mergeMethods.length > 1 &&
  selectMenu(h, {
    key: "method",
    label: t(language)("pr.mergeMethodLabel"),
    fieldClass: "flex",
    value: method,
    options: mergeMethods.map((value) => ({ value, label: mergeMethodLabel(value, language) })),
    onPick: (value) => PullRequestPanelMessage.PickedMethod({ method: value }),
  });
