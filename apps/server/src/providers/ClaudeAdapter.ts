import type { UUID } from "node:crypto";
import {
  getSessionInfo,
  getSessionMessages,
  query as sdkQuery,
  type ModelInfo,
  type Options,
  type PermissionResult,
  type PermissionUpdate,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { Context, Deferred, Effect, FiberMap, Layer, Schema, Stream } from "effect";
import {
  ApprovalNotFound,
  type ApprovalOption,
  ProviderSkillsFailed,
  ThreadNotFound,
  TurnInProgress,
  type AppEvent,
  type Decision,
  type EffortLevel,
  type PermissionMode,
  type ProviderModel,
  type ProviderSkill,
} from "@hiramake/protocol";
import { AsyncQueue } from "./AsyncQueue";
import { EventStore } from "../store/EventStore";
import { type ClaudeCli, makeClaudeCli } from "./ClaudeCli";
import {
  type ApprovalResponseInput,
  type GenerateTextInput,
  type ProviderAdapter,
  type ProviderModelCatalog,
  ProviderModelsFetchError,
  type StartSessionInput,
  TextGenerationFailed,
  textGenerationTimeout,
  type TurnInput,
  messageSent,
  UsageReadFailed,
} from "./ProviderAdapter";
import { claudeUsageWindows } from "./claudeUsage";
import { sessionHistory } from "./sessionHistory";

class ClaudeStreamError extends Schema.TaggedError<ClaudeStreamError>()("ClaudeStreamError", {
  message: Schema.String,
}) {}

interface Answer {
  readonly decision: Decision;
  readonly message?: string | undefined;
  readonly optionId?: string | undefined;
  readonly answers?: Readonly<Record<string, string>> | undefined;
}

interface Session {
  readonly threadId: string;
  readonly input: AsyncQueue<SDKUserMessage>;
  query: Query;
  turnId: string | null;
  /** The messages the turn was steered with that Claude has not taken in, by their uuids. */
  readonly unread: Set<string>;
  /** How long Claude has worked on the turn, but for what it does now. */
  durationMs: number;
  /** What the session has cost up to the last turn, of which the SDK only tells the total. Null when not known. */
  costUsd: number | null;
  interruptRequested: boolean;
  closed: boolean;
  /** What the next message tells a new session of the conversation, when the one to resume was gone. */
  history: string | null;
  readonly approvals: Map<string, Deferred.Deferred<Answer>>;
}

/** Asks the SDK for a change, and fails with the reason it gives. */
const request = (call: () => Promise<unknown>): Effect.Effect<unknown, string> =>
  Effect.tryPromise({
    try: call,
    catch: (err) => (err instanceof Error ? err.message : String(err)),
  });

/**
 * For a Claude process that is no session of the user's: their settings can hold how to sign in, but their hooks and
 * MCP servers are not for it.
 */
const signInOnly = {
  strictMcpConfig: true,
  settingSources: ["user"],
  settings: { disableAllHooks: true },
  // The SDK's default, which it warns of if it is not named.
  settingsDelivery: "argv",
} satisfies Options;

/** A Claude Code for a `queryFn` that runs none. */
const unusedCli: ClaudeCli = { find: Effect.succeed("claude"), explain: Effect.succeed };

/**
 * Wraps the Claude Agent SDK. One long-lived query() per thread, fed through
 * streaming input so follow-up turns, interrupt() and permission prompts work.
 */
export class ClaudeAdapter extends Context.Service<ClaudeAdapter, ProviderAdapter>()(
  "hiramake/server/providers/ClaudeAdapter",
) {
  /**
   * `queryFn` is swappable so tests can run without credentials, `cli` so they need no Claude Code, and
   * `sessionExists` so they need no session files. Claude Code deletes a session `cleanupPeriodDays` (30 by
   * default) after its last use.
   */
  static readonly layerWith = (
    queryFn: typeof sdkQuery,
    sessionExists: (sessionId: string) => Promise<boolean> = () => Promise.resolve(true),
    cli: ClaudeCli = unusedCli,
  ) =>
    Layer.effect(
      ClaudeAdapter,
      Effect.gen(function* () {
        const store = yield* EventStore;
        const fibers = yield* FiberMap.make<string>();
        const sessions = new Map<string, Session>();
        // The SDK calls canUseTool / abort listeners from outside Effect.
        const context = yield* Effect.context<EventStore>();
        const runPromise = Effect.runPromiseWith(context);
        const runFork = Effect.runForkWith(context);

        const emit = (event: AppEvent) => Effect.asVoid(store.append(event));

        const get = (threadId: string) => {
          const s = sessions.get(threadId);
          return s ? Effect.succeed(s) : Effect.fail(new ThreadNotFound({ threadId }));
        };

        // -------------------------------------------------------------------
        // Approvals
        // -------------------------------------------------------------------

        const settle = Effect.fnUntraced(function* (s: Session, requestId: string, answer: Answer) {
          const deferred = s.approvals.get(requestId);
          if (!deferred) return false;
          s.approvals.delete(requestId);
          yield* emit({
            _tag: "ApprovalResolved",
            threadId: s.threadId,
            requestId,
            decision: answer.decision,
            ...(answer.optionId !== undefined ? { optionId: answer.optionId } : {}),
          });
          yield* Deferred.succeed(deferred, answer);
          return true;
        });

        const denyAll = (s: Session, message: string) =>
          Effect.forEach([...s.approvals.keys()], (id) => settle(s, id, { decision: "deny", message }), {
            discard: true,
          });

        /** Called by the SDK only when the permission flow falls through to "ask the user". */
        const requestApproval = Effect.fnUntraced(function* (
          s: Session,
          toolName: string,
          input: Record<string, unknown>,
          signal: AbortSignal,
          reason: string | undefined,
          suggestions: ReadonlyArray<PermissionUpdate> | undefined,
        ) {
          const requestId = crypto.randomUUID();
          const deferred = yield* Deferred.make<Answer>();
          s.approvals.set(requestId, deferred);
          signal.addEventListener(
            "abort",
            () => runFork(settle(s, requestId, { decision: "deny", message: "Aborted" })),
            { once: true },
          );
          const options = buildClaudeApprovalOptions(suggestions, toolName);
          yield* emit({
            _tag: "ApprovalRequested",
            threadId: s.threadId,
            requestId,
            toolName,
            input,
            reason,
            ...(options !== undefined ? { options } : {}),
          });
          const answer = yield* Deferred.await(deferred);
          if (answer.decision === "allow") {
            const result: PermissionResult = {
              behavior: "allow",
              ...(toolName === "AskUserQuestion" && answer.answers !== undefined
                ? { updatedInput: { ...input, answers: answer.answers } }
                : {}),
              ...(answer.optionId === "allow_always" && suggestions && suggestions.length > 0
                ? { updatedPermissions: [...suggestions] }
                : {}),
            };
            return result;
          }
          return {
            behavior: "deny",
            message: answer.message ?? "The user denied this tool call.",
          } satisfies PermissionResult;
        });

        // -------------------------------------------------------------------
        // SDK stream → AppEvents
        // -------------------------------------------------------------------

        const finishTurn = Effect.fnUntraced(function* (
          s: Session,
          status: "completed" | "interrupted" | "error",
          extra: { error?: string | undefined; costUsd?: number | undefined; durationMs?: number } = {},
        ) {
          if (!s.turnId) return;
          const turnId = s.turnId;
          s.turnId = null;
          s.unread.clear();
          s.interruptRequested = false;
          yield* denyAll(s, "Turn ended");
          yield* emit({ _tag: "TurnCompleted", threadId: s.threadId, turnId, status, ...extra });
        });

        /** What a turn has cost, from the session's new total. */
        const turnCost = (s: Session, total: number): number | undefined => {
          // An error at the start or a crash can come without one.
          if (!total) return undefined;
          const before = s.costUsd;
          s.costUsd = total;
          // A resumed session goes on from a total that nothing has told.
          if (before === null) return undefined;
          // `/clear` starts over from zero.
          return total < before ? total : total - before;
        };

        const interruptQuery = (s: Session) => Effect.ignore(Effect.tryPromise(() => s.query.interrupt()));

        /** Everything Claude-specific about the event shapes lives here. */
        const handle = Effect.fnUntraced(function* (s: Session, msg: SDKMessage) {
          const { threadId } = s;
          const parentToolUseId =
            "parent_tool_use_id" in msg && typeof msg.parent_tool_use_id === "string"
              ? msg.parent_tool_use_id
              : undefined;
          const parentField = parentToolUseId !== undefined ? { parentToolUseId } : {};

          switch (msg.type) {
            case "system": {
              if (msg.subtype === "init") {
                const pm = toPermissionMode(msg.permissionMode);
                yield* emit({
                  _tag: "SessionReady",
                  threadId,
                  model: msg.model,
                  providerSessionId: msg.session_id,
                  ...(pm !== undefined ? { permissionMode: pm } : {}),
                });
                // An interrupt leaves what is unread, with which Claude has now gone on.
                if (s.interruptRequested && s.unread.size > 0) runFork(interruptQuery(s));
              }
              return;
            }
            case "stream_event": {
              const ev = msg.event;
              if (!s.turnId || ev.type !== "content_block_delta") return;
              if (ev.delta.type === "text_delta") {
                yield* emit({ _tag: "MessageDelta", threadId, turnId: s.turnId, text: ev.delta.text, ...parentField });
              } else if (ev.delta.type === "thinking_delta") {
                yield* emit({
                  _tag: "ThinkingDelta",
                  threadId,
                  turnId: s.turnId,
                  text: ev.delta.thinking,
                  ...parentField,
                });
              }
              return;
            }
            case "assistant": {
              if (!s.turnId) return;
              for (const block of msg.message.content) {
                if (block.type === "text") {
                  yield* emit({
                    _tag: "MessageCompleted",
                    threadId,
                    turnId: s.turnId,
                    text: block.text,
                    ...parentField,
                  });
                } else if (block.type === "thinking") {
                  yield* emit({
                    _tag: "ThinkingCompleted",
                    threadId,
                    turnId: s.turnId,
                    text: block.thinking,
                    ...parentField,
                  });
                } else if (block.type === "tool_use") {
                  yield* emit({
                    _tag: "ToolStarted",
                    threadId,
                    turnId: s.turnId,
                    toolUseId: block.id,
                    name: block.name,
                    input: block.input,
                    ...parentField,
                  });
                }
              }
              return;
            }
            case "user": {
              const content = msg.message.content;
              if (!s.turnId || typeof content === "string") return;
              for (const block of content) {
                if (block.type !== "tool_result") continue;
                yield* emit({
                  _tag: "ToolCompleted",
                  threadId,
                  turnId: s.turnId,
                  toolUseId: block.tool_use_id,
                  isError: block.is_error ?? false,
                  output: toolResultText(block.content),
                  ...parentField,
                });
              }
              return;
            }
            case "result": {
              const error =
                msg.subtype !== "success"
                  ? msg.errors.join("\n") || msg.subtype
                  : msg.is_error
                    ? msg.result
                    : undefined;
              s.durationMs += msg.duration_ms;
              // An older Claude Code does not say what it has read.
              if (msg.user_message_uuids === undefined) s.unread.clear();
              else msg.user_message_uuids.forEach((uuid) => s.unread.delete(uuid));
              // Claude takes a message in between two tool calls. One that came after the last it goes on with by
              // itself, which to the user is still the turn they steered.
              if (s.unread.size > 0) {
                if (error !== undefined && !s.interruptRequested) {
                  yield* emit({ _tag: "ProviderError", threadId, message: error });
                }
                return;
              }
              const status = s.interruptRequested ? "interrupted" : error === undefined ? "completed" : "error";
              const costUsd = turnCost(s, msg.total_cost_usd);
              yield* finishTurn(s, status, { error, costUsd, durationMs: s.durationMs });
              return;
            }
          }
        });

        const consume = (s: Session, onUnexpectedExit: (() => Effect.Effect<void>) | undefined) =>
          Stream.fromAsyncIterable(s.query, (e) => new ClaudeStreamError({ message: String(e) })).pipe(
            Stream.runForEach((msg) => handle(s, msg)),
            Effect.matchEffect({
              onSuccess: () =>
                s.closed
                  ? Effect.void
                  : Effect.gen(function* () {
                      yield* finishTurn(s, "error", { error: "セッションが予期せず終了しました" });
                      close(s);
                      sessions.delete(s.threadId);
                      if (onUnexpectedExit) yield* onUnexpectedExit();
                    }),
              onFailure: (err) =>
                s.closed
                  ? Effect.void
                  : Effect.gen(function* () {
                      const message = yield* cli.explain(err.message);
                      yield* emit({ _tag: "ProviderError", threadId: s.threadId, message });
                      yield* finishTurn(s, "error", { error: message });
                      close(s);
                      sessions.delete(s.threadId);
                      if (onUnexpectedExit) yield* onUnexpectedExit();
                    }),
            }),
          );

        // -------------------------------------------------------------------
        // ProviderAdapter
        // -------------------------------------------------------------------

        const close = (s: Session) => {
          s.closed = true;
          s.input.end();
          s.query.close();
        };
        // Runs before FiberMap's own finalizer (LIFO): kill the CLI processes first.
        yield* Effect.addFinalizer(() => Effect.sync(() => sessions.forEach(close)));

        const startSession = Effect.fn("ClaudeAdapter.startSession")(function* ({
          threadId,
          cwd,
          model,
          effort,
          permissionMode,
          resumeSessionId,
          attachmentsDirectory,
          onUnexpectedExit,
        }: StartSessionInput) {
          // If that can't be told, resuming it says what is wrong.
          const lost =
            resumeSessionId !== undefined &&
            !(yield* Effect.tryPromise(() => sessionExists(resumeSessionId)).pipe(Effect.orElseSucceed(() => true)));
          const s: Session = {
            threadId,
            input: new AsyncQueue<SDKUserMessage>(),
            query: undefined as unknown as Query,
            turnId: null,
            unread: new Set(),
            durationMs: 0,
            costUsd: resumeSessionId === undefined || lost ? 0 : null,
            interruptRequested: false,
            closed: false,
            history: lost ? sessionHistory(yield* store.threadEvents(threadId, 0)) : null,
            approvals: new Map(),
          };
          // It was there for `checkInstalled`. If it has gone since, the SDK says that there is nothing at this path.
          const executable = yield* cli.find.pipe(Effect.orElseSucceed(() => "claude"));
          s.query = queryFn({
            prompt: s.input,
            options: {
              pathToClaudeCodeExecutable: executable,
              cwd,
              additionalDirectories: [attachmentsDirectory],
              ...(model ? { model } : {}),
              ...(effort ? { effort } : {}),
              ...(permissionMode ? { permissionMode } : {}),
              allowDangerouslySkipPermissions: true,
              // Claude rejects setting both `resume` and `sessionId` (without `forkSession`).
              ...(lost
                ? { sessionId: crypto.randomUUID() }
                : resumeSessionId
                  ? { resume: resumeSessionId }
                  : { sessionId: threadId }),
              includePartialMessages: true,
              forwardSubagentText: true,
              canUseTool: (toolName, toolInput, { signal, decisionReason, suggestions }) =>
                runPromise(
                  requestApproval(s, toolName, toolInput, signal, decisionReason, suggestions),
                ) as Promise<PermissionResult>,
            },
          });
          sessions.set(threadId, s);
          yield* FiberMap.run(fibers, threadId)(consume(s, onUnexpectedExit));
        });

        const push = (s: Session, input: TurnInput, uuid: UUID, history: string | null) =>
          s.input.push({
            type: "user",
            message: { role: "user", content: messageContent(input, history) },
            parent_tool_use_id: null,
            uuid,
          });

        const sendTurn = Effect.fn("ClaudeAdapter.sendTurn")(function* (threadId: string, input: TurnInput) {
          const s = yield* get(threadId);
          if (s.turnId) return yield* new TurnInProgress({ threadId });
          const turnId = crypto.randomUUID();
          s.turnId = turnId;
          s.durationMs = 0;
          s.interruptRequested = false;
          yield* emit(messageSent("TurnStarted", threadId, turnId, input));
          const { history } = s;
          s.history = null;
          if (history !== null) yield* emit({ _tag: "SessionRebuilt", threadId });
          push(s, input, crypto.randomUUID(), history);
          return { turnId };
        });

        const steer = Effect.fn("ClaudeAdapter.steer")(function* (threadId: string, input: TurnInput) {
          const s = yield* get(threadId);
          if (!s.turnId) return false;
          const uuid = crypto.randomUUID();
          // From here on the turn waits for it.
          s.unread.add(uuid);
          yield* emit(messageSent("TurnSteered", threadId, s.turnId, input));
          if (!s.closed) push(s, input, uuid, null);
          return true;
        });

        const interrupt = Effect.fn("ClaudeAdapter.interrupt")(function* (threadId: string) {
          const s = yield* get(threadId);
          if (!s.turnId) return;
          s.interruptRequested = true;
          yield* denyAll(s, "Interrupted by user");
          yield* interruptQuery(s);
        });

        const respondToApproval = Effect.fn("ClaudeAdapter.respondToApproval")(function* (
          threadId: string,
          requestId: string,
          response: ApprovalResponseInput,
        ) {
          const s = yield* get(threadId);
          const found = yield* settle(s, requestId, {
            decision: response.decision,
            message: response.message,
            optionId: response.optionId,
            answers: response.answers,
          });
          if (!found) return yield* new ApprovalNotFound({ requestId });
        });

        const stopSession = Effect.fn("ClaudeAdapter.stopSession")(function* (threadId: string) {
          const s = yield* get(threadId);
          yield* denyAll(s, "Session stopped");
          yield* finishTurn(s, "interrupted");
          close(s);
          yield* FiberMap.remove(fibers, threadId);
          sessions.delete(threadId);
        });

        const setPermissionMode = Effect.fn("ClaudeAdapter.setPermissionMode")(function* (
          threadId: string,
          permissionMode: PermissionMode,
        ) {
          const s = yield* get(threadId);
          yield* request(() => s.query.setPermissionMode(permissionMode)).pipe(
            Effect.matchEffect({
              onSuccess: () => emit({ _tag: "PermissionModeChanged", threadId, permissionMode }),
              onFailure: (reason) =>
                emit({ _tag: "ProviderError", threadId, message: `権限モードの変更に失敗しました: ${reason}` }),
            }),
          );
        });

        const setModel = Effect.fn("ClaudeAdapter.setModel")(function* (threadId: string, model: string) {
          const s = yield* get(threadId);
          if (s.turnId !== null) return yield* new TurnInProgress({ threadId });
          yield* request(() => s.query.setModel(model)).pipe(
            Effect.matchEffect({
              onSuccess: () => emit({ _tag: "ModelChanged", threadId, model }),
              onFailure: (reason) =>
                emit({ _tag: "ProviderError", threadId, message: `Model の変更に失敗しました: ${reason}` }),
            }),
          );
        });

        const setEffort = Effect.fn("ClaudeAdapter.setEffort")(function* (threadId: string, effort: EffortLevel) {
          const s = yield* get(threadId);
          if (s.turnId !== null) return yield* new TurnInProgress({ threadId });
          if (typeof s.query.applyFlagSettings !== "function") {
            yield* emit({
              _tag: "ProviderError",
              threadId,
              message: "Claude SDK はセッション途中での Effort 変更に対応していません",
            });
            return;
          }
          yield* request(() => s.query.applyFlagSettings({ effortLevel: effort })).pipe(
            Effect.matchEffect({
              onSuccess: () => emit({ _tag: "EffortChanged", threadId, effort }),
              onFailure: (reason) =>
                emit({
                  _tag: "ProviderError",
                  threadId,
                  message: `Effort の変更に失敗しました: ${reason}`,
                }),
            }),
          );
        });

        const generateText = Effect.fn("ClaudeAdapter.generateText")(
          function* ({ cwd, model, effort, prompt }: GenerateTextInput) {
            const executable = yield* cli.find;
            return yield* Effect.acquireUseRelease(
              Effect.sync(() =>
                queryFn({
                  prompt,
                  options: {
                    pathToClaudeCodeExecutable: executable,
                    cwd,
                    ...(model ? { model } : {}),
                    ...(effort ? { effort } : {}),
                    maxTurns: 1,
                    persistSession: false,
                    tools: [],
                    ...signInOnly,
                  },
                }),
              ),
              (query) =>
                Effect.tryPromise({
                  try: async () => {
                    for await (const msg of query) {
                      if (msg.type !== "result") continue;
                      if (msg.subtype === "success" && !msg.is_error) return msg.result;
                      throw new Error(msg.subtype === "success" ? msg.result : msg.errors.join("\n") || msg.subtype);
                    }
                    throw new Error("Claude が応答せずに終了しました");
                  },
                  catch: (err) => new TextGenerationFailed({ message: String(err) }),
                }),
              (query) => Effect.sync(() => query.close()),
            );
          },
          Effect.catch(({ message }) =>
            Effect.flatMap(cli.explain(message), (explained) =>
              Effect.fail(new TextGenerationFailed({ message: explained })),
            ),
          ),
          Effect.timeoutOrElse({
            duration: textGenerationTimeout,
            orElse: () => Effect.fail(new TextGenerationFailed({ message: "Claude の応答がタイムアウトしました" })),
          }),
        );

        /** Asks a Claude process that gets no prompt, so it saves no session and costs nothing. */
        const withProbe = <A, E extends { readonly message: string }>(
          cwd: string,
          failed: (message: string) => E,
          use: (query: Query) => Effect.Effect<A, E>,
          options: Options = {},
        ) =>
          Effect.flatMap(cli.find, (executable) =>
            Effect.acquireUseRelease(
              Effect.sync(() => {
                const input = new AsyncQueue<SDKUserMessage>();
                const query = queryFn({
                  prompt: input,
                  options: { ...options, pathToClaudeCodeExecutable: executable, cwd, persistSession: false },
                });
                return { input, query };
              }),
              ({ query }) => use(query),
              ({ input, query }) =>
                Effect.sync(() => {
                  input.end();
                  query.close();
                }),
            ),
          ).pipe(
            Effect.catch(({ message }) =>
              Effect.flatMap(cli.explain(message), (explained) => Effect.fail(failed(explained))),
            ),
          );

        const listModels = Effect.fn("ClaudeAdapter.listModels")(function* () {
          for (const s of sessions.values()) {
            if (s.closed || typeof s.query.supportedModels !== "function") continue;
            const existing = yield* Effect.tryPromise({
              try: () => s.query.supportedModels(),
              catch: (err) => new ProviderModelsFetchError({ message: String(err) }),
              // It waits for the session to have started. One that hangs must not keep the others from being asked.
            }).pipe(Effect.timeout("5 seconds"), Effect.option);
            if (existing._tag === "Some") {
              return mapClaudeModels(existing.value);
            }
          }

          const failed = (message: string) => new ProviderModelsFetchError({ message });
          const raw = yield* withProbe(
            process.cwd(),
            failed,
            (query) =>
              typeof query.supportedModels !== "function"
                ? Effect.fail(failed("Claude SDK が supportedModels() を提供していません"))
                : Effect.tryPromise({
                    try: () => query.supportedModels(),
                    catch: (err) => failed(`Claude のモデル一覧を取得できませんでした: ${String(err)}`),
                  }),
            signInOnly,
          ).pipe(
            Effect.timeoutOrElse({
              duration: "15 seconds",
              orElse: () => Effect.fail(failed("Claude のモデル一覧取得がタイムアウトしました")),
            }),
          );

          return mapClaudeModels(raw);
        });

        const listSkills = Effect.fn("ClaudeAdapter.listSkills")(function* (cwd: string) {
          const failed = (message: string) => new ProviderSkillsFailed({ provider: "claude", message });
          // `reloadSkills` tells skills from commands such as /clear but includes those only Claude
          // may run, which `supportedCommands` leaves out.
          const { commands, skills } = yield* withProbe(cwd, failed, (query) =>
            Effect.tryPromise({
              try: async () => ({
                commands: await query.supportedCommands(),
                skills: (await query.reloadSkills()).skills,
              }),
              catch: (err) => failed(`Claude のスキル一覧を取得できませんでした: ${String(err)}`),
            }),
          ).pipe(
            Effect.timeoutOrElse({
              duration: "15 seconds",
              orElse: () => Effect.fail(failed("Claude のスキル一覧取得がタイムアウトしました")),
            }),
          );
          const runnable = new Set(commands.map((c) => c.name));
          // `delete` also drops a later skill with the same name, which `/name` would not run.
          return skills
            .filter((s) => runnable.delete(s.name))
            .map((s): ProviderSkill => ({
              name: s.name,
              description: s.description,
              builtin: s.builtin === true,
            }));
        });

        const usageFailed = (message: string) => new UsageReadFailed({ message });
        const readUsage = withProbe(
          process.cwd(),
          usageFailed,
          (query) =>
            Effect.tryPromise({
              try: () => query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
              catch: (err) => usageFailed(`Claude の使用量を取得できませんでした: ${String(err)}`),
            }).pipe(Effect.flatMap(claudeUsageWindows)),
          signInOnly,
        ).pipe(
          Effect.timeoutOrElse({
            duration: "15 seconds",
            orElse: () => Effect.fail(usageFailed("Claude の使用量の取得がタイムアウトしました")),
          }),
          Effect.withSpan("ClaudeAdapter.readUsage"),
        );

        return ClaudeAdapter.of({
          kind: "claude",
          checkInstalled: Effect.asVoid(cli.find),
          startSession,
          sendTurn,
          steer,
          interrupt,
          respondToApproval,
          stopSession,
          setPermissionMode,
          setModel,
          setEffort,
          generateText,
          listModels,
          listSkills,
          readUsage,
        });
      }),
    );

  /** `command` is the user's Claude Code: `claude` on the PATH unless it is given. */
  static readonly layer = (options?: { readonly command?: string }) =>
    ClaudeAdapter.layerWith(sdkQuery, claudeSessionExists, makeClaudeCli(options?.command));
}

/** `getSessionInfo` also has nothing to say about a session it finds no summary in. */
async function claudeSessionExists(sessionId: string): Promise<boolean> {
  return (
    (await getSessionInfo(sessionId)) !== undefined || (await getSessionMessages(sessionId, { limit: 1 })).length > 0
  );
}

function toEffortLevel(value: unknown): EffortLevel | undefined {
  switch (value) {
    case "low":
    case "medium":
    case "high":
    case "xhigh":
    case "max":
      return value;
    default:
      return undefined;
  }
}

function mapClaudeModels(raw: ReadonlyArray<ModelInfo>): ProviderModelCatalog {
  const models: Array<ProviderModel> = raw.map((m) => {
    const supportedEfforts =
      m.supportsEffort === true && Array.isArray(m.supportedEffortLevels)
        ? m.supportedEffortLevels.map(toEffortLevel).filter((e): e is EffortLevel => e !== undefined)
        : undefined;
    return {
      id: m.value,
      // "Default (recommended)" there.
      name: m.value === "default" ? "CLI default" : m.displayName,
      ...(m.description ? { description: m.description } : {}),
      ...(m.resolvedModel ? { resolvedModel: m.resolvedModel } : {}),
      ...(supportedEfforts && supportedEfforts.length > 0 ? { supportedEfforts } : {}),
    };
  });
  const defaultModelId = models.find((m) => m.id === "default")?.id ?? models[0]?.id ?? null;
  return { models, defaultModelId, defaultEffort: null };
}

/**
 * A message with files. Claude Code attaches what `@"path"` names, except images too large to send; an
 * image block it scales down. Its path goes along, so Claude can also copy the file or work on it.
 * The text comes last: Claude Code looks for a skill at the start of the last block.
 */
function messageContent({ text, files }: TurnInput, history: string | null): SDKUserMessage["message"]["content"] {
  const earlier = history === null ? [] : [{ type: "text" as const, text: history }];
  if (files.length === 0) return history === null ? text : [...earlier, { type: "text", text }];
  const images = files.flatMap(({ attachment, imageData }) =>
    imageData === null
      ? []
      : [
          {
            type: "image" as const,
            source: {
              type: "base64" as const,
              media_type: attachment.mimeType as "image/png" | "image/jpeg" | "image/gif" | "image/webp",
              data: imageData,
            },
          },
        ],
  );
  const paths = files.map(({ path, imageData }) => (imageData === null ? `@"${path}"` : `[Attached image: ${path}]`));
  return [...earlier, ...images, { type: "text", text: [...(text === "" ? [] : [text, ""]), ...paths].join("\n") }];
}

function toPermissionMode(mode: unknown): PermissionMode | undefined {
  switch (mode) {
    case "default":
    case "acceptEdits":
    case "bypassPermissions":
    case "plan":
    case "dontAsk":
    case "auto":
      return mode;
    default:
      return undefined;
  }
}

function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        part && typeof part === "object" && "text" in part && typeof part.text === "string"
          ? part.text
          : `[${(part as { type?: string })?.type ?? "content"}]`,
      )
      .join("\n");
  }
  return content == null ? "" : JSON.stringify(content);
}

function buildClaudeApprovalOptions(
  suggestions: ReadonlyArray<PermissionUpdate> | undefined,
  toolName: string,
): ReadonlyArray<ApprovalOption> | undefined {
  if (toolName === "AskUserQuestion" || !suggestions || suggestions.length === 0) {
    return undefined;
  }

  let allowAlwaysLabel = "常に許可";
  if (suggestions.every((u) => u.destination === "session")) {
    allowAlwaysLabel = "このセッションで許可";
  } else if (suggestions.length === 1 && suggestions[0]?.type === "setMode") {
    allowAlwaysLabel = `許可 (${suggestions[0].mode})`;
  }

  const parts: Array<string> = [];
  for (const u of suggestions) {
    if (u.type === "addRules" || u.type === "replaceRules") {
      const rules = u.rules
        .map((r) =>
          r.ruleContent !== undefined && r.ruleContent !== "" ? `${r.toolName}(${r.ruleContent})` : r.toolName,
        )
        .join(", ");
      if (rules !== "") parts.push(rules);
    } else if (u.type === "setMode") {
      parts.push(`モードを ${u.mode} に切り替え`);
    } else if (u.type === "addDirectories" && u.directories.length > 0) {
      parts.push(`ディレクトリを追加: ${u.directories.join(", ")}`);
    }
  }
  const description = parts.length > 0 ? parts.join("; ") : undefined;

  return [
    { id: "allow_once", label: "今回のみ許可", kind: "allow_once" },
    {
      id: "allow_always",
      label: allowAlwaysLabel,
      kind: "allow_always",
      ...(description !== undefined ? { description } : {}),
    },
    { id: "deny", label: "拒否", kind: "reject_once" },
  ];
}
