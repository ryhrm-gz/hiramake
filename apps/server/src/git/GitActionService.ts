import { Context, Effect, Layer } from "effect";
import { canRunGitAction, type GitAction, GitActionUnavailable, type ProviderUnavailable } from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { gitActionPrompt } from "./gitActionPrompts";
import { GitService, type GitStatusError } from "./GitService";
import { ProviderService } from "../providers/ProviderService";

/** Has an agent commit, open a pull request and the like in a project or worktree. */
export class GitActionService extends Context.Service<
  GitActionService,
  {
    /**
     * Starts a thread there with the action's prompt, run by the model the settings have for it. Its provider's
     * permission mode applies, so the agent may ask before it runs git.
     */
    start(input: {
      readonly path: string;
      readonly action: GitAction;
    }): Effect.Effect<{ threadId: string }, GitStatusError | GitActionUnavailable | ProviderUnavailable>;
  }
>()("hiramake/server/GitActionService") {
  static readonly layer = Layer.effect(
    GitActionService,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* GitService;
      const providers = yield* ProviderService;

      const start = Effect.fn("GitActionService.start")(function* ({
        path,
        action,
      }: {
        readonly path: string;
        readonly action: GitAction;
      }) {
        const status = yield* git.getStatus(path);
        if (!canRunGitAction(status, action)) return yield* new GitActionUnavailable({ path: status.path, action });
        const { provider, model, effort } = (yield* store.workspace).settings.gitActions[action];
        return yield* providers
          .startThread({
            provider,
            cwd: status.path,
            model: model ?? undefined,
            effort: effort ?? undefined,
            gitAction: action,
            initialMessage: { text: gitActionPrompt(action, status) },
          })
          .pipe(
            // The message has no files.
            Effect.catchTag("AttachmentNotFound", Effect.die),
          );
      });

      return GitActionService.of({ start });
    }),
  );
}
