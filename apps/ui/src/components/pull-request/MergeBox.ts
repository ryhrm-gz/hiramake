import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import type { GitStatus, MergeMethod, PullRequest } from "@hiramake/protocol";
import { MERGE_METHOD_LABELS } from "../../services/PullRequestQueries";
import { canRunGitOperation, type GitOperation } from "../git/lib/gitOperations";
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
  const { status, pullRequest, method, busy } = options;
  const { tone, text } =
    pullRequest.state === "merged"
      ? { tone: "waiting" as const, text: `${pullRequest.baseBranch} にマージ済みです` }
      : mergeOutlook(status, pullRequest);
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
    if (pullRequest.state === "merged") return [operation("removeWorktree", "Worktree を削除")];
    if (mergeState === "conflicts") return [operation("resolveConflicts", "競合を解決")];
    if (pullRequest.isDraft) {
      return [SecondaryButton(h, "レビュー可能にする", PullRequestPanelMessage.ClickedMarkReady({ number }), busy)];
    }
    if (pullRequest.autoMerge) {
      return [
        SecondaryButton(h, "自動マージを解除", PullRequestPanelMessage.ClickedCancelAutoMerge({ number }), busy),
      ];
    }
    if ((status.push?.ahead ?? 0) > 0) return [operation("push", "プッシュ")];
    const auto = canLeaveToGitHub(status, pullRequest);
    const merge = mergeOf(pullRequest, { method, auto });
    if (merge === null) return [];
    return [
      (auto || mergeState === "ready") && MethodPicker(h, pullRequest, merge.method),
      auto
        ? SecondaryButton(h, "自動マージを有効にする", PullRequestPanelMessage.ClickedMerge({ merge }), busy)
        : mergeState !== "behind" &&
          Button(h, {
            props: { disabled: busy || !canRunGitOperation(status, pullRequest, "mergePullRequest") },
            onPress: PullRequestPanelMessage.ClickedMerge({ merge }),
          })
            .key("merge")
            .class(buttonClass("primary"))
            .children("マージ"),
      mergeState === "behind" && operation("mergeFromBase", `${baseBranch} を取り込む`),
    ];
  }
};

const SecondaryButton = (h: H, label: string, onPress: PullRequestPanelMessage, disabled: boolean) =>
  Button(h, { props: { disabled }, onPress }).key(label).class(buttonClass("secondary")).children(label);

/** Picks how to merge, where the repository allows more than one way. */
const MethodPicker = (h: H, { mergeMethods }: PullRequest, method: MergeMethod) =>
  mergeMethods.length > 1 &&
  selectMenu(h, {
    key: "method",
    label: "マージ方法",
    labelClass: "sr-only",
    fieldClass: "flex",
    value: method,
    options: mergeMethods.map((value) => ({ value, label: MERGE_METHOD_LABELS[value] })),
    onPick: (value) => PullRequestPanelMessage.PickedMethod({ method: value }),
  });
