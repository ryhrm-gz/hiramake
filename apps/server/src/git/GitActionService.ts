import { Context, Effect, Layer } from "effect";
import {
  type AttachmentNotFound,
  canRunGitAction,
  type EffortLevel,
  type GitAction,
  GitActionUnavailable,
  type PermissionMode,
  type ProviderKind,
  type ProviderUnavailable,
} from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { gitActionPrompt } from "./gitActionPrompts";
import { GitService, type GitStatusError } from "./GitService";
import { PullRequestService } from "./PullRequestService";
import { findWritable, ProviderService, type SendError } from "../providers/ProviderService";

/** The actions that hang on what is known of the branch's pull request. */
const NEEDS_PULL_REQUEST: ReadonlySet<GitAction> = new Set(["createPullRequest", "fixChecks", "addressReview"]);

/**
 * Has an agent commit, open a pull request and the like in a repository or worktree. The thread's permission mode applies,
 * so the agent may ask before it runs git.
 */
export class GitActionService extends Context.Service<
  GitActionService,
  {
    /** Sends the action's prompt in a thread, where it waits for the running turn to be over if there is one. */
    send(input: {
      readonly threadId: string;
      readonly action: GitAction;
      /** The app whose agent asks for it, for the user. */
      readonly fromApp?: string | undefined;
    }): Effect.Effect<void, GitStatusError | GitActionUnavailable | Exclude<SendError, AttachmentNotFound>>;
    /** Starts a thread with the action's prompt. */
    start(input: {
      readonly path: string;
      readonly action: GitAction;
      readonly provider: ProviderKind;
      readonly model?: string | undefined;
      readonly effort?: EffortLevel | undefined;
      readonly fromApp?: string | undefined;
      /** In place of the one that is set for the provider. */
      readonly permissionMode?: PermissionMode | undefined;
    }): Effect.Effect<{ threadId: string }, GitStatusError | GitActionUnavailable | ProviderUnavailable>;
  }
>()("hiramake/server/GitActionService") {
  static readonly layer = Layer.effect(
    GitActionService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* GitService;
      const providers = yield* ProviderService;
      const pullRequests = yield* PullRequestService;

      /** The folder, and the message that has an agent carry the action out there. */
      const prepare = Effect.fnUntraced(function* (path: string, action: GitAction) {
        const status = yield* git.getStatus(path);
        // Not for the others: GitHub may take its time to answer, or be out of reach.
        // For `resolveConflicts`, only ask GitHub when no local conflict is already known.
        const needsPullRequest =
          NEEDS_PULL_REQUEST.has(action) ||
          (action === "resolveConflicts" && status.branch !== null && !canRunGitAction(status, null, action));
        let { pullRequest } = needsPullRequest
          ? yield* pullRequests.get(path)
          : action === "resolveConflicts"
            ? ((yield* pullRequests.known(path)) ?? { pullRequest: null })
            : { pullRequest: null };
        // What is known may be old, all the more if another app asks and no page shows it.
        if (needsPullRequest && !canRunGitAction(status, pullRequest, action)) {
          ({ pullRequest } = yield* pullRequests.refresh(path));
        }
        if (!canRunGitAction(status, pullRequest, action)) {
          return yield* new GitActionUnavailable({ path: status.path, action });
        }
        const text = gitActionPrompt(action, status, pullRequest, (yield* store.workspace).settings);
        return { cwd: status.path, message: { text, gitAction: action } };
      });

      const send: GitActionService["Service"]["send"] = Effect.fn("GitActionService.send")(
        function* ({ threadId, action, fromApp }) {
          const thread = yield* findWritable(yield* store.workspace, threadId);
          const { message } = yield* prepare(thread.cwd, action);
          yield* providers.queueMessage(threadId, { ...message, fromApp });
        },
        // The message has no files.
        Effect.catchTag("AttachmentNotFound", Effect.die),
      );

      const start: GitActionService["Service"]["start"] = Effect.fn("GitActionService.start")(
        function* ({ path, action, provider, model, effort, fromApp, permissionMode }) {
          const { cwd, message } = yield* prepare(path, action);
          return yield* providers.startThread({
            provider,
            cwd,
            model,
            effort,
            permissionMode,
            initialMessage: { ...message, fromApp },
          });
        },
        Effect.catchTag("AttachmentNotFound", Effect.die),
      );

      return GitActionService.of({ send, start });
    }),
  );
}
