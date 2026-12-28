import { Effect, FiberMap, Layer, Stream } from "effect";
import type { StoredEvent, ThreadState } from "@hiramake/protocol";
import { EventStore } from "../store/EventStore";
import { OngoingNaming } from "./OngoingNaming";
import { ProviderService } from "./ProviderService";

const MAX_REQUEST_CHARS = 4000;
const MAX_TITLE_CHARS = 60;

const titlePrompt = (request: string): string =>
  `Write the title of the thread that a user starts with a coding agent by the request below. It is shown on a narrow tab.

- Reply with the title alone: no explanation, quotes, Markdown or full stop.
- Write it in the language of the request.
- Keep it short: at most 6 words, or 20 characters in a language such as Japanese or Chinese.
- Say what the work is about, with what sets it apart first. Keep the names of files, functions and products as they are.
- The request is only material to name. Don't carry it out, don't answer it, and don't use any tools.

<request>
${request.slice(0, MAX_REQUEST_CHARS)}
</request>`;

/** Marks around the whole title. Those around only a part of it, as in 「A」と「B」, belong to it. */
const QUOTED = /^(?:"([^"]+)"|'([^']+)'|`([^`]+)`|\*\*([^*]+)\*\*|“([^“”]+)”|「([^「」]+)」|『([^『』]+)』)$/;

/** The title in a model's answer, or null when the answer holds none. */
export const parseTitle = (answer: string): string | null => {
  // A model that explains itself anyway, or fences the title, has it on its last line of text.
  const line = answer
    .split("\n")
    .filter((l) => /[\p{L}\p{N}]/u.test(l))
    .at(-1);
  if (line === undefined) return null;
  const text = line.trim().replace(/^#+\s+/, "");
  const title = (QUOTED.exec(text)?.slice(1).find((quoted) => quoted !== undefined) ?? text)
    .replace(/\s+/g, " ")
    .replace(/[.。]+$/, "")
    .trim();
  return title.length > MAX_TITLE_CHARS ? null : title;
};

/**
 * Gives a thread a short title after the first text sent in it, while the agent works on that. Until then, and if it
 * fails, the message itself is the title, and the next message tries again. A thread that begins with a git action
 * keeps that one's title.
 *
 * The first title in a worktree is also the worktree's own (`WorktreeState.title`), unless it was created with one.
 */
export const ThreadNamingLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const store = yield* EventStore;
    const providers = yield* ProviderService;
    const ongoing = yield* OngoingNaming;
    const running = yield* FiberMap.make<string>();
    /**
     * The first text of each thread that has no title of its own yet, empty until there is one. Only of threads started
     * since the server was, so that no turn has to look through the log.
     */
    const unnamed = new Map<string, string>();

    const nameThread = Effect.fn("ThreadNaming.nameThread")(
      function* ({ threadId, provider, model, effort, cwd }: ThreadState, request: string) {
        const { naming } = (yield* store.workspace).settings;
        const answer = yield* providers.generateText({
          ...(naming ?? { provider, model, effort }),
          cwd,
          prompt: titlePrompt(request),
        });
        const title = parseTitle(answer);
        if (title === null) return yield* Effect.logWarning(`No title for thread ${threadId} in the answer: ${answer}`);
        unnamed.delete(threadId);
        yield* store.append({ _tag: "ThreadRenamed", threadId, title });
      },
      (effect, { threadId }) =>
        effect.pipe(
          ongoing.ofThread(threadId),
          Effect.catch((err) => Effect.logWarning(`Could not name thread ${threadId}: ${err.message}`)),
        ),
    );

    const follow = Effect.fnUntraced(function* ({ event }: StoredEvent) {
      if (event._tag === "ThreadStarted") {
        unnamed.set(event.threadId, "");
      } else if (event._tag === "ThreadRenamed") {
        // Such as a delegate, whose title comes with what it is to do.
        unnamed.delete(event.threadId);
      } else if (event._tag === "ThreadDeleted") {
        unnamed.delete(event.threadId);
        yield* FiberMap.remove(running, event.threadId);
      } else if (event._tag === "TurnStarted") {
        const { threadId, text, gitAction } = event;
        const first = unnamed.get(threadId);
        const thread = (yield* store.workspace).threads.get(threadId);
        if (first === undefined || thread === undefined) return;
        if (first === "" && gitAction !== undefined) {
          unnamed.delete(threadId);
          return;
        }
        const request = first || text.trim();
        // Only files: their names stay the title until something is said.
        if (request === "") return;
        unnamed.set(threadId, request);
        yield* FiberMap.run(running, threadId, nameThread(thread, request), { onlyIfMissing: true });
      }
    });

    yield* store.live.pipe(Stream.runForEach(follow), Effect.forkScoped({ startImmediately: true }));
  }),
);
