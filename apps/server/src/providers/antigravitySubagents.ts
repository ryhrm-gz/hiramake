import { homedir } from "node:os";
import { join } from "node:path";
import { Effect, type FileSystem, Option, Schema, Semaphore, Stream } from "effect";
import type { AppEvent } from "@hiramake/protocol";

/** The tool that starts a subagent. Its call is answered as soon as the subagent is there, not when it is done. */
export const INVOKE_SUBAGENT = "invoke_subagent";

/** Where Antigravity CLI keeps a folder for each conversation, also for those of subagents. */
export const antigravityConversations = join(homedir(), ".gemini", "antigravity-cli", "brain");

/** How often the transcripts are read while subagents are at work. */
const READ_EVERY = "250 millis";

const NEWLINE = 10;

/** A line of a transcript. The results of a step's tool calls are the steps after it, in the order of the calls. */
const Step = Schema.fromJsonString(
  Schema.Struct({
    step_index: Schema.Int,
    source: Schema.String,
    type: Schema.String,
    status: Schema.String,
    created_at: Schema.String,
    content: Schema.optional(Schema.String),
    error: Schema.optional(Schema.Unknown),
    thinking: Schema.optional(Schema.String),
    tool_calls: Schema.optional(
      Schema.Array(Schema.Struct({ name: Schema.String, args: Schema.Record(Schema.String, Schema.Unknown) })),
    ),
  }),
);
type Step = typeof Step.Type;

const decodeStep = Schema.decodeUnknownOption(Step);

interface Conversation {
  readonly id: string;
  /** How much of its transcript was read, in bytes. */
  offset: number;
}

/** The thread's own conversation. ACP tells the rest of it. */
interface OwnConversation extends Conversation {
  /** The subagents it asked for (`requestKey`), by the step that will name their conversation. */
  readonly requests: Map<number, string>;
}

interface Subagent extends Conversation {
  /** The calls that have no result yet, by the step it will be. */
  readonly calls: Map<number, { readonly toolUseId: string; readonly name: string }>;
  /** The call that started it, and the subagent that made that call, if it was one. */
  readonly toolUseId: string;
  readonly parentToolUseId: string | undefined;
  /** The conversation it reports to. */
  readonly reportsTo: string;
  running: boolean;
  report: string | undefined;
}

interface Turn {
  readonly threadId: string;
  readonly turnId: string;
  readonly startedAt: number;
}

/** What a call was made with, to find it again in the transcript, which has no ids of calls. */
const requestKey = (args: unknown): string => {
  const { Prompt, Role, TypeName } = (args ?? {}) as Record<string, unknown>;
  return JSON.stringify([Prompt, Role, TypeName]);
};

const startedConversation = (step: Step): string | undefined =>
  /"conversationId":\s*"([0-9a-f-]{36})"/.exec(step.content ?? "")?.[1];

/** What a tool gave back, without the times that come before it. */
const outputOf = ({ content = "", error }: Step): string => {
  const output = content.replace(/^Created At: .*\n(?:Completed At: .*(?:\n|$))?/, "");
  return output === "" && typeof error === "string" ? error : output;
};

/**
 * Follows the subagents of an Antigravity thread. Over ACP the agent tells only that it started one, and of the
 * subagent's tools only those that need an approval. What a subagent does and when it is done is in the transcripts
 * that Antigravity CLI writes as it goes. That is not a documented format, so without them, or with a line that can't
 * be read, a subagent is taken to be at work until its turn is over.
 */
export const makeAntigravitySubagents = (options: {
  readonly fs: FileSystem.FileSystem;
  /** The folder with those of the conversations. */
  readonly conversations: string;
  readonly emit: (event: AppEvent) => Effect.Effect<void>;
}) => {
  const { fs, emit } = options;
  const lock = Semaphore.makeUnsafe(1);
  const subagents = new Map<string, Subagent>();
  /** Those the thread's own agent started, whose conversations are yet to be found. */
  let launched: ReadonlyArray<{ readonly toolUseId: string; readonly key: string }> = [];
  /** The conversations it started, whose calls are yet to be found. */
  let created: ReadonlyArray<{ readonly id: string; readonly key: string }> = [];
  let own: OwnConversation | undefined;
  let turn: Turn | undefined;
  let following = false;

  /** The steps that were written since the last time, up to the last whole line. */
  const newSteps = Effect.fnUntraced(function* (conversation: Conversation) {
    const path = join(options.conversations, conversation.id, ".system_generated", "logs", "transcript_full.jsonl");
    const chunks = yield* fs.stream(path, { offset: conversation.offset }).pipe(
      Stream.runCollect,
      Effect.orElseSucceed((): ReadonlyArray<Uint8Array> => []),
    );
    const bytes = Buffer.concat([...chunks]);
    const end = bytes.lastIndexOf(NEWLINE) + 1;
    conversation.offset += end;
    return bytes
      .toString("utf8", 0, end)
      .split("\n")
      .flatMap((line) => Option.toArray(decodeStep(line)));
  });

  const follow = (id: string, subagent: Pick<Subagent, "toolUseId" | "parentToolUseId" | "reportsTo">) => {
    subagents.set(id, { ...subagent, id, offset: 0, calls: new Map(), running: true, report: undefined });
  };

  const complete = Effect.fnUntraced(function* (at: Turn, subagent: Subagent) {
    subagent.running = false;
    yield* emit({
      _tag: "ToolCompleted",
      threadId: at.threadId,
      turnId: at.turnId,
      toolUseId: subagent.toolUseId,
      isError: false,
      output: subagent.report ?? "",
      parentToolUseId: subagent.parentToolUseId,
    });
  });

  /** Finds which conversation belongs to which call of the thread's own agent. */
  const pair = (reportsTo: string) => {
    created = created.filter(({ id, key }) => {
      const call = launched.find((call) => call.key === key);
      if (call === undefined) return true;
      launched = launched.filter((other) => other !== call);
      follow(id, { toolUseId: call.toolUseId, parentToolUseId: undefined, reportsTo });
      return false;
    });
  };

  const readOwn = Effect.fnUntraced(function* (conversation: OwnConversation, since: number) {
    for (const step of yield* newSteps(conversation)) {
      if (Date.parse(step.created_at) < since) continue;
      step.tool_calls?.forEach(({ name, args }, i) => {
        if (name === INVOKE_SUBAGENT) conversation.requests.set(step.step_index + 1 + i, requestKey(args));
      });
      const key = conversation.requests.get(step.step_index);
      if (key === undefined) continue;
      conversation.requests.delete(step.step_index);
      const id = startedConversation(step);
      if (id !== undefined) created = [...created, { id, key }];
    }
    pair(conversation.id);
  });

  const readSubagent = Effect.fnUntraced(function* (at: Turn, subagent: Subagent, since: number) {
    const from = { threadId: at.threadId, turnId: at.turnId, parentToolUseId: subagent.toolUseId };
    for (const step of yield* newSteps(subagent)) {
      if (Date.parse(step.created_at) < since) continue;
      if (!subagent.running && (step.type === "SYSTEM_MESSAGE" || step.type === "PLANNER_RESPONSE")) {
        // It was written to, or something it had left running is over.
        subagent.running = true;
        subagent.report = undefined;
        yield* emit({
          _tag: "SubagentResumed",
          threadId: at.threadId,
          turnId: at.turnId,
          toolUseId: subagent.toolUseId,
        });
      }

      if (step.type === "PLANNER_RESPONSE") {
        if (step.thinking) yield* emit({ _tag: "ThinkingCompleted", ...from, text: step.thinking });
        if (step.content) yield* emit({ _tag: "MessageCompleted", ...from, text: step.content });
        const calls = step.tool_calls ?? [];
        for (const [i, { name, args }] of calls.entries()) {
          if (name === "send_message" && args.Recipient === subagent.reportsTo && typeof args.Message === "string") {
            subagent.report = args.Message;
            yield* emit({ _tag: "MessageCompleted", ...from, text: args.Message });
            continue;
          }
          const index = step.step_index + 1 + i;
          const toolUseId = `${subagent.id}:${index}`;
          subagent.calls.set(index, { toolUseId, name });
          yield* emit({ _tag: "ToolStarted", ...from, toolUseId, name, input: args });
        }
        // With nothing more to do, it is done.
        if (calls.length === 0) {
          subagent.report ??= step.content;
          yield* complete(at, subagent);
        }
        continue;
      }

      const call = subagent.calls.get(step.step_index);
      if (call === undefined) continue;
      subagent.calls.delete(step.step_index);
      const id = call.name === INVOKE_SUBAGENT ? startedConversation(step) : undefined;
      if (id !== undefined) {
        follow(id, { toolUseId: call.toolUseId, parentToolUseId: subagent.toolUseId, reportsTo: subagent.id });
        continue;
      }
      yield* emit({
        _tag: "ToolCompleted",
        ...from,
        toolUseId: call.toolUseId,
        isError: step.status === "ERROR",
        output: outputOf(step),
      });
    }
  });

  const read = Effect.fnUntraced(function* () {
    if (turn === undefined) return;
    // The transcripts have the time in seconds. What is from before the turn was not part of it.
    const since = Math.floor(turn.startedAt / 1000) * 1000;
    if (own !== undefined) yield* readOwn(own, since);
    // Those that are found on the way are read, too.
    for (const subagent of subagents.values()) yield* readSubagent(turn, subagent, since);
  });

  return {
    /** A turn of the conversation `id` starts. */
    begin: (id: string | undefined, next: Turn) => {
      turn = next;
      following = false;
      if (id !== undefined && own?.id !== id) own = undefined;
    },
    /** The thread's own agent started a subagent with a call, in the conversation `id`. */
    launch: (id: string, toolUseId: string, input: unknown) => {
      if (own?.id !== id) own = { id, offset: 0, requests: new Map() };
      launched = [...launched, { toolUseId, key: requestKey(input) }];
    },
    /** Such a call failed, so that there is no subagent. */
    drop: (toolUseId: string) => {
      launched = launched.filter((call) => call.toolUseId !== toolUseId);
    },
    /** Whether ACP tells of a tool with an id that the transcript of a subagent tells of, too. */
    isTold: (toolCallId: string) => subagents.has(toolCallId.slice(0, Math.max(0, toolCallId.indexOf(":")))),
    /** Reads the transcripts for as long as the turn runs, once there are subagents. */
    follow: Effect.gen(function* () {
      if (following || (launched.length === 0 && subagents.size === 0)) return;
      following = true;
      const during = turn;
      while (turn !== undefined && turn === during) {
        yield* read().pipe(Semaphore.withPermits(lock, 1));
        yield* Effect.sleep(READ_EVERY);
      }
    }),
    /** The turn is over, and with it what its subagents do. */
    finish: (completed: boolean) =>
      Effect.gen(function* () {
        const over = turn;
        if (over === undefined) return;
        yield* read();
        turn = undefined;
        for (const subagent of subagents.values()) {
          if (!subagent.running) continue;
          // One that has reported is done, though it may not have said its last word.
          if (completed || subagent.report !== undefined) yield* complete(over, subagent);
          subagent.running = false;
          subagent.calls.clear();
        }
        for (const { toolUseId } of completed ? launched : []) {
          yield* emit({
            _tag: "ToolCompleted",
            threadId: over.threadId,
            turnId: over.turnId,
            toolUseId,
            isError: false,
            output: "",
          });
        }
        launched = [];
        created = [];
      }).pipe(Semaphore.withPermits(lock, 1)),
  };
};

export type AntigravitySubagents = ReturnType<typeof makeAntigravitySubagents>;
