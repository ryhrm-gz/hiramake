import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type GitStatus, MergeMethod, type WorktreePullRequest } from "@hiramake/protocol";
import { failureMessage } from "../../services/Commands";
import { WorktreeGitStatus } from "../../services/GitQueries";
import {
  CancelAutoMerge,
  LivePullRequest,
  MarkPullRequestReady,
  RefreshPullRequest,
  RerunFailedChecks,
} from "../../services/PullRequestQueries";
import { paneErrorClass, paneNoticeClass } from "../files/lib/styles";
import { canRunGitOperation, GIT_OPERATION_LABELS, GitOperation, pullRequestOf } from "../git/lib/gitOperations";
import { CenterState, LoadingState, ReadFailure } from "../kit/CenterState";
import { buttonClass } from "../kit/lib/styles";
import { PullRequestPanelEvents, PullRequestPanelMessage, PullRequestPanelModel } from "./lib/PullRequestPanelModel";
import { problemTextOf } from "./lib/pullRequestState";
import { MergeBox } from "./MergeBox";
import { PullRequestChecks } from "./PullRequestChecks";
import { PullRequestHeader, PullRequestSummary } from "./PullRequestHeader";
import { PullRequestReviews } from "./PullRequestReviews";

type H = Html.H<PullRequestPanelMessage>;

const settled = Command.match({
  onSuccess: () => PullRequestPanelMessage.SucceededRequest(),
  onFailure: (err: { readonly message: string }) => PullRequestPanelMessage.FailedRequest({ message: err.message }),
});

const PullRequestPanelDef = Html.component({
  name: "PullRequestPanel",
  props: Schema.Struct({
    path: Schema.String,
    connected: Schema.Boolean,
    /** The git operation on its way in the worktree. */
    running: Schema.NullOr(GitOperation),
  }),
  model: PullRequestPanelModel,
  message: PullRequestPanelMessage,
  events: PullRequestPanelEvents,
  queries: {
    status: {
      query: WorktreeGitStatus,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
    pullRequest: {
      query: LivePullRequest,
      args: ({ props }) => (props.connected ? { path: props.path } : undefined),
    },
  },
});

/**
 * The pull request of the worktree's branch, in a tab of its own: its checks, its reviews and the way to merge it.
 *
 * ```
 * section panel
 * ├─ PullRequestHeader
 * ├─ div error, notice
 * └─ LoadingState | ReadFailure | NoPullRequest | pullRequestDetail
 * ```
 */
export const PullRequestPanelNoDeps = PullRequestPanelDef.make({
  init: () => ({ method: null, error: null }),
  update: {
    ClickedRefresh: ($) => $.evolve({ error: null }).run(RefreshPullRequest.make({ path: $.props.path })),
    ClickedOperation: ($, { operation }) =>
      $.evolve({ error: null }).emit(PullRequestPanelEvents.PickedOperation({ operation })),
    PickedMethod: ($, { method }) => $.evolve({ method: MergeMethod.literals.find((item) => item === method) ?? null }),
    ClickedMerge: ($, { merge }) => $.evolve({ error: null }).emit(PullRequestPanelEvents.PickedMerge({ merge })),
    ClickedCancelAutoMerge: ($, { number }) =>
      $.evolve({ error: null }).run(
        CancelAutoMerge.make({ path: $.props.path, number }).pipe(settled, Command.afterRefetch("5 seconds")),
      ),
    ClickedMarkReady: ($, { number }) =>
      $.evolve({ error: null }).run(
        MarkPullRequestReady.make({ path: $.props.path, number }).pipe(settled, Command.afterRefetch("5 seconds")),
      ),
    ClickedRerun: ($, { number }) =>
      $.evolve({ error: null }).run(
        RerunFailedChecks.make({ path: $.props.path, number }).pipe(settled, Command.afterRefetch("5 seconds")),
      ),
    SucceededRequest: ($) => $.model,
    FailedRequest: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const { connected, running } = h.props;
    const { status, pullRequest: result } = h.queries;
    const known = AsyncResult.isSuccess(result) ? result.value : null;
    const problem = known === null ? null : problemTextOf(known);
    const pullRequest = AsyncResult.isSuccess(status) ? pullRequestOf(status.value, known) : null;
    const busy =
      !connected ||
      running !== null ||
      h.isRunning(CancelAutoMerge) ||
      h.isRunning(MarkPullRequestReady) ||
      h.isRunning(RerunFailedChecks);
    return h.section
      .attr("aria-label", "プルリクエスト")
      .class("flex-1 min-h-0 flex flex-col overflow-hidden")
      .children(
        PullRequestHeader(h, { pullRequest, connected, refreshing: h.isRunning(RefreshPullRequest) }),
        model.error !== null &&
          h.div.key("error").attr("role", "alert").class(paneErrorClass, "wrap-anywhere").children(model.error),
        pullRequest !== null &&
          problem !== null &&
          h.div
            .key("stale")
            .class(paneNoticeClass)
            .children(`${problem.heading}。最後に取得した内容を表示しています。`),
        ...body(),
      );

    function body() {
      const failure = AsyncResult.isFailure(status) ? status : AsyncResult.isFailure(result) ? result : null;
      if (failure !== null) {
        return [
          ReadFailure(h, {
            heading: "プルリクエストを読み込めませんでした",
            text: failureMessage(failure.cause),
            connected,
            onRetry: PullRequestPanelMessage.ClickedRefresh(),
          }),
        ];
      }
      if (!AsyncResult.isSuccess(status) || known === null) {
        return [
          connected ? LoadingState(h, "プルリクエストを読み込み中…") : CenterState(h, { text: "サーバー接続を待機中…" }),
        ];
      }
      if (pullRequest === null) {
        return [NoPullRequest(h, { status: status.value, known, busy })];
      }
      return [
        h.div
          .key("detail")
          .class("flex-1 min-h-0 overflow-y-auto flex flex-col gap-5 p-4")
          .children(
            PullRequestSummary(h, pullRequest),
            PullRequestChecks(h, { status: status.value, pullRequest, busy }),
            PullRequestReviews(h, { status: status.value, pullRequest, busy }),
          ),
        MergeBox(h, { status: status.value, pullRequest, method: model.method, busy }),
      ];
    }
  },
});

/** There is none, or nothing is known of one: why, and what the user can do about it. */
const NoPullRequest = (
  h: H,
  {
    status,
    known,
    busy,
  }: { readonly status: GitStatus; readonly known: WorktreePullRequest; readonly busy: boolean },
) => {
  const { problem } = known;
  const canCreate = canRunGitOperation(status, null, "createPullRequest");
  const { heading, text } = problemTextOf(known) ?? {
    heading: "プルリクエストはまだありません",
    text: canCreate
      ? "エージェントがプルリクエストを作成します。未コミットの変更があればコミットしてプッシュします。"
      : "このブランチに変更を加えると、ここからプルリクエストを作成できます。",
  };
  // `glab` and the like may do where the remote is not on GitHub.
  const offersCreation = canCreate && (problem === null || problem === "noRemote");
  return CenterState(h, { heading, text }).children(
    offersCreation
      ? Button(h, {
          props: { disabled: busy },
          onPress: PullRequestPanelMessage.ClickedOperation({ operation: "createPullRequest" }),
        })
          .class(buttonClass("primary"))
          .children(GIT_OPERATION_LABELS.createPullRequest)
      : problem !== null &&
          problem !== "noRemote" &&
          Button(h, { props: { disabled: busy }, onPress: PullRequestPanelMessage.ClickedRefresh() })
            .class(buttonClass("secondary"))
            .children("再試行"),
  );
};
