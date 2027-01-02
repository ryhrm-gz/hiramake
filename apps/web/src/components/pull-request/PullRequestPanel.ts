import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { type GitStatus, MergeMethod, type WorktreePullRequest } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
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
import { canRunGitOperation, GitOperation, gitOperationLabel, pullRequestOf } from "../git/lib/gitOperations";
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
    /** Whether the panel is on screen: it watches nothing while hidden. */
    active: Schema.optional(Schema.Boolean),
    /** The git operation on its way in the worktree. */
    running: Schema.NullOr(GitOperation),
  }),
  model: PullRequestPanelModel,
  message: PullRequestPanelMessage,
  events: PullRequestPanelEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    status: {
      query: WorktreeGitStatus,
      args: ({ props }) => (props.connected && props.active !== false ? { path: props.path } : undefined),
    },
    pullRequest: {
      query: LivePullRequest,
      args: ({ props }) => (props.connected && props.active !== false ? { path: props.path } : undefined),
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
    const lang = h.reads.lang;
    const tr = t(lang);
    const { connected, running } = h.props;
    const { status, pullRequest: result } = h.queries;
    const known = AsyncResult.isSuccess(result) ? result.value : null;
    const problem = known === null ? null : problemTextOf(known, lang);
    const pullRequest = AsyncResult.isSuccess(status) ? pullRequestOf(status.value, known) : null;
    const busy =
      !connected ||
      running !== null ||
      h.isRunning(CancelAutoMerge) ||
      h.isRunning(MarkPullRequestReady) ||
      h.isRunning(RerunFailedChecks);
    return h.section
      .attr("aria-label", tr("common.toolPullRequest"))
      .class("flex-1 min-h-0 flex flex-col overflow-hidden")
      .children(
        PullRequestHeader(h, { pullRequest, connected, refreshing: h.isRunning(RefreshPullRequest), language: lang }),
        model.error !== null &&
          h.div.key("error").attr("role", "alert").class(paneErrorClass, "wrap-anywhere").children(model.error),
        pullRequest !== null &&
          problem !== null &&
          h.div
            .key("stale")
            .class(paneNoticeClass)
            .children(tr("pr.staleNotice", { heading: problem.heading })),
        ...body(),
      );

    function body() {
      const failure = AsyncResult.isFailure(status) ? status : AsyncResult.isFailure(result) ? result : null;
      if (failure !== null) {
        return [
          ReadFailure(h, {
            heading: tr("pr.loadFailed"),
            text: failureMessage(failure.cause),
            connected,
            onRetry: PullRequestPanelMessage.ClickedRefresh(),
            language: lang,
          }),
        ];
      }
      if (!AsyncResult.isSuccess(status) || known === null) {
        return [
          connected ? LoadingState(h, tr("pr.loading")) : CenterState(h, { text: tr("common.waitingForServer") }),
        ];
      }
      if (pullRequest === null) {
        return [NoPullRequest(h, { status: status.value, known, busy, language: lang })];
      }
      return [
        h.div
          .key("detail")
          .class("flex-1 min-h-0 overflow-y-auto flex flex-col gap-5 p-4")
          .children(
            PullRequestSummary(h, pullRequest, lang),
            PullRequestChecks(h, { status: status.value, pullRequest, busy, language: lang }),
            PullRequestReviews(h, { status: status.value, pullRequest, busy, language: lang }),
          ),
        MergeBox(h, { status: status.value, pullRequest, method: model.method, busy, language: lang }),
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
    language,
  }: {
    readonly status: GitStatus;
    readonly known: WorktreePullRequest;
    readonly busy: boolean;
    readonly language: Language | undefined;
  },
) => {
  const tr = t(language);
  const { problem } = known;
  const canCreate = canRunGitOperation(status, null, "createPullRequest");
  const { heading, text } = problemTextOf(known, language) ?? {
    heading: tr("pr.emptyHeading"),
    text: canCreate ? tr("pr.emptyCanCreate") : tr("pr.emptyNoChanges"),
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
          .children(gitOperationLabel("createPullRequest", language))
      : problem !== null &&
          problem !== "noRemote" &&
          Button(h, { props: { disabled: busy }, onPress: PullRequestPanelMessage.ClickedRefresh() })
            .class(buttonClass("secondary"))
            .children(tr("common.retry")),
  );
};
