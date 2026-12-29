import { Effect, FiberMap, Layer, Stream } from "effect";
import { hasInitialBranch, type StoredEvent, type ThreadState, type WorktreeState } from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { OngoingNaming } from "../providers/OngoingNaming";
import { ProviderService } from "../providers/ProviderService";
import { promptText } from "../providers/promptText";
import { WorktreeService } from "./WorktreeService";

const MAX_REQUEST_CHARS = 4000;
const MAX_NAME_CHARS = 60;

/**
 * The first prompt sent in a thread, or the names of the files sent in place of one. Null before there is any. That of
 * a git action is none: it says nothing about the work in the worktree.
 */
export const firstPrompt = (events: ReadonlyArray<StoredEvent>): string | null => {
  for (const { event } of events) {
    if (event._tag !== "TurnStarted" || event.gitAction !== undefined) continue;
    return event.text.trim() || (event.attachments ?? []).map(({ name }) => name).join(", ");
  }
  return null;
};

/** The branch name in a model's answer, made safe for git, or null when the answer holds none. */
export const parseBranchName = (answer: string): string | null => {
  // A model that explains itself anyway, or fences the name, has it on its last line of text.
  const line = answer
    .split("\n")
    .filter((l) => /[a-z0-9]/i.test(l))
    .at(-1);
  if (line === undefined) return null;
  const [type, ...description] = line
    .toLowerCase()
    .split("/")
    .map((part) => part.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""))
    .filter((part) => part !== "");
  if (type === undefined) return null;
  const name = description.length === 0 ? type : `${type}/${description.join("-")}`;
  return name.length > MAX_NAME_CHARS ? null : name;
};

/**
 * Names a worktree's branch after the first prompt sent in it, while the agent works on that prompt. If
 * that fails, the worktree keeps its initial branch, and the next prompt tries again.
 */
export const BranchNamingLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const store = yield* EventStore;
    const providers = yield* ProviderService;
    const worktrees = yield* WorktreeService;
    const ongoing = yield* OngoingNaming;
    const running = yield* FiberMap.make<string>();

    const nameBranch = Effect.fn("BranchNaming.nameBranch")(
      function* (thread: ThreadState, request: string, { path }: WorktreeState) {
        const { settings } = yield* store.workspace;
        const { naming, branchPrefix } = settings;
        const answer = yield* providers.generateText({
          ...(naming ?? {
            provider: thread.provider,
            model: thread.model,
            effort: thread.effort,
          }),
          cwd: path,
          prompt: promptText("branchName", settings, { request: request.slice(0, MAX_REQUEST_CHARS) }),
        });
        const name = parseBranchName(answer);
        if (name === null) return yield* Effect.logWarning(`No branch name for ${path} in the answer: ${answer}`);
        yield* worktrees.nameBranch(path, `${branchPrefix}${name}`);
      },
      (effect, _thread, _request, { worktreeId, path }) =>
        effect.pipe(
          ongoing.ofBranch(worktreeId),
          Effect.catch((err) => Effect.logWarning(`Could not name the branch of ${path}: ${err.message}`)),
        ),
    );

    const onTurnStarted = Effect.fnUntraced(function* (threadId: string) {
      const { threads, worktrees } = yield* store.workspace;
      const thread = threads.get(threadId);
      if (thread === undefined) return;
      const worktree = thread.worktreeId === null ? undefined : worktrees.get(thread.worktreeId);
      if (worktree === undefined || worktree.removed || !hasInitialBranch(worktree)) return;
      const request = firstPrompt(yield* store.threadEvents(threadId, 0));
      if (request === null) return;
      yield* FiberMap.run(running, worktree.path, nameBranch(thread, request, worktree), { onlyIfMissing: true });
    });

    yield* store.live.pipe(
      Stream.runForEach(({ event }) => (event._tag === "TurnStarted" ? onTurnStarted(event.threadId) : Effect.void)),
      Effect.forkScoped({ startImmediately: true }),
    );
  }),
);
