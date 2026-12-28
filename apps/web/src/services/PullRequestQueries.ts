import { Effect, Schema } from "effect";
import { Command, Query } from "effect/ui";
import { type Language } from "@hiramake/i18n";
import { MergeMethod, WorktreePullRequest } from "@hiramake/protocol";
import { currentLanguage, t } from "./AppLanguage";
import { CommandError, ConfirmDialog, orCommandError } from "./Commands";
import { HiramakeClient } from "./HiramakeClient";

/**
 * What is known of the pull request of a worktree's branch, or null while the server has yet to hear from GitHub. The
 * server follows it, asks for it anew if what is read is old, and tells of what changes with a `PullRequestUpdated`, on which `LiveWorkspace` reads it again.
 */
export class LivePullRequest extends Query.Service<LivePullRequest>()("hiramake/web/LivePullRequest", {
  args: { path: Schema.String },
  success: Schema.NullOr(WorktreePullRequest),
  error: CommandError,
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) => client.getPullRequest({ query: { path } }).pipe(orCommandError);
    }),
  );
}

/** Has the server ask GitHub now. That GitHub can't be reached is part of what is then known. */
export class RefreshPullRequest extends Command.Service<RefreshPullRequest>()("hiramake/web/RefreshPullRequest", {
  args: { path: Schema.String },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path }) => client.refreshPullRequest({ payload: { path } }).pipe(Effect.ignore);
    }),
  );
}

/** Reads what is known of every pull request again, which has the server ask GitHub for what is old. */
export class RefreshAllPullRequests extends Command.Service<RefreshAllPullRequests>()(
  "hiramake/web/RefreshAllPullRequests",
  { invalidates: () => [LivePullRequest] },
) {
  static readonly layer = this.toLayer(() => Effect.void);
}

/** How a pull request is to be merged, as it was when the user asked for it. */
export const PullRequestMerge = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  baseBranch: Schema.String,
  headOid: Schema.String,
  method: MergeMethod,
  /** Has GitHub merge it once nothing blocks it. */
  auto: Schema.Boolean,
});
export type PullRequestMerge = typeof PullRequestMerge.Type;

export const mergeMethodLabel = (method: MergeMethod, language: Language = currentLanguage()): string => {
  const tr = t(language);
  switch (method) {
    case "squash":
      return tr("pr.mergeSquash");
    case "merge":
      return tr("pr.mergeCommit");
    case "rebase":
      return tr("pr.mergeRebase");
  }
};

export class ConfirmMergePullRequest extends Command.Service<ConfirmMergePullRequest>()(
  "hiramake/web/ConfirmMergePullRequest",
  { args: PullRequestMerge.fields, success: Schema.Boolean },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const dialog = yield* ConfirmDialog;
      return ({ number, title, baseBranch, method, auto }) => {
        const tr = t();
        const methodLabel = mergeMethodLabel(method);
        return dialog.ask({
          message: auto ? tr("confirm.autoMergePrTitle", { number }) : tr("confirm.mergePrTitle", { number }),
          detail: auto
            ? tr("confirm.autoMergePrDetail", { title, baseBranch, method: methodLabel })
            : tr("confirm.mergePrDetail", { title, baseBranch, method: methodLabel }),
        });
      };
    }),
  );
}

export class MergePullRequest extends Command.Service<MergePullRequest>()("hiramake/web/MergePullRequest", {
  args: { path: Schema.String, merge: PullRequestMerge },
  success: Schema.Struct({ merged: Schema.Boolean }),
  error: CommandError,
  invalidates: ({ path }) => [LivePullRequest.entry({ path })],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ path, merge: { number, headOid, method, auto } }) =>
        client.mergePullRequest({ payload: { path, number, headOid, method, auto } }).pipe(orCommandError);
    }),
  );
}

const target = { path: Schema.String, number: Schema.Int };

export class CancelAutoMerge extends Command.Service<CancelAutoMerge>()("hiramake/web/CancelAutoMerge", {
  args: target,
  error: CommandError,
  invalidates: ({ path }) => [LivePullRequest.entry({ path })],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return (payload) => client.cancelAutoMerge({ payload }).pipe(orCommandError);
    }),
  );
}

/** Takes a draft for ready to be reviewed. */
export class MarkPullRequestReady extends Command.Service<MarkPullRequestReady>()("hiramake/web/MarkPullRequestReady", {
  args: target,
  error: CommandError,
  invalidates: ({ path }) => [LivePullRequest.entry({ path })],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return (payload) => client.markPullRequestReady({ payload }).pipe(orCommandError);
    }),
  );
}

/** Runs the failed jobs of GitHub Actions again. */
export class RerunFailedChecks extends Command.Service<RerunFailedChecks>()("hiramake/web/RerunFailedChecks", {
  args: target,
  error: CommandError,
  invalidates: ({ path }) => [LivePullRequest.entry({ path })],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return (payload) => client.rerunFailedChecks({ payload }).pipe(orCommandError);
    }),
  );
}
