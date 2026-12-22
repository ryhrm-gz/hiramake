/**
 * Stand-ins for the server: the live workspace and thread streams, and an HttpClient for
 * the App's child panels, which reach the server through `HiramakeClient`.
 */
import {
  applySettingsUpdate,
  defaultSettings,
  type SettingsPatch,
  type WorkspaceState,
  type WorktreeSetup,
} from "@hiramake/protocol";
import { Duration, Effect, Layer, Schedule, Stream, SubscriptionRef } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Query } from "effect/ui";
import { DesktopBridge } from "../services/DesktopBridge";
import { LiveThread } from "../state/LiveThread";
import { LiveWorkspace } from "../state/LiveWorkspace";
import type { TimelineItem } from "../state/Timeline";
import { matchSampleFiles, sampleSkills } from "./prompt";
import { FIXTURE_CWD, FIXTURE_HOME, type ReplayFrame, sampleProviderCatalog, sampleTimelines } from "./workspace";

/** The workspace arrives once and the stream stays open (connected). */
export const liveWorkspaceLayer = (workspace: WorkspaceState) =>
  LiveWorkspace.toLayer(() => Stream.concat(Stream.succeed(workspace), Stream.never));

/** The stream never delivers (initial connecting state). */
export const liveWorkspaceConnectingLayer = LiveWorkspace.toLayer(() => Stream.never);

/** The workspace arrives, then the transport drops (reconnecting). */
export const liveWorkspaceReconnectingLayer = (workspace: WorkspaceState) =>
  LiveWorkspace.toLayer(() =>
    Stream.concat(
      Stream.succeed(workspace),
      Stream.concat(Stream.fromEffect(Query.reconnecting).pipe(Stream.drain), Stream.never),
    ),
  );

/** Each thread's timeline arrives once and the stream stays open. */
export const liveThreadsLayer = (itemsOf: (threadId: string) => ReadonlyArray<TimelineItem>) =>
  LiveThread.toLayer(({ threadId }) =>
    Stream.concat(
      Stream.sync(() => itemsOf(threadId)),
      Stream.never,
    ),
  );

/** No timeline ever arrives. */
export const liveThreadsLoadingLayer = LiveThread.toLayer(() => Stream.never);

/** The timelines of `sampleWorkspace`'s threads. */
export const sampleThreadsLayer = liveThreadsLayer((threadId) => sampleTimelines[threadId] ?? []);

/**
 * Plays `frames` one after another, `every` apart, then holds the last one:
 * a thread that runs, asks for approval and finishes, through the real App.
 */
export const liveReplayLayer = (frames: ReadonlyArray<ReplayFrame>, every: Duration.Input) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const shown = yield* SubscriptionRef.make<ReplayFrame | null>(null);
      return Layer.mergeAll(
        LiveWorkspace.toLayer(() =>
          Stream.fromIterable(frames).pipe(
            Stream.schedule(Schedule.spaced(every)),
            Stream.tap((frame) => SubscriptionRef.set(shown, frame)),
            Stream.map(({ workspace }) => workspace),
            Stream.concat(Stream.never),
          ),
        ),
        LiveThread.toLayer(({ threadId }) =>
          Stream.map(SubscriptionRef.changes(shown), (frame) =>
            frame?.threadId === threadId ? frame.items : (sampleTimelines[threadId] ?? []),
          ),
        ),
      );
    }),
  );

// --- HttpClient for HiramakeClient ----------------------------------------------

const json = (request: Parameters<typeof HttpClientResponse.fromWeb>[0], body: unknown) =>
  HttpClientResponse.fromWeb(
    request,
    new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }),
  );

/**
 * Answers the requests the App's child panels send (`ThreadPanel`,
 * `NewThreadPanel`, `SettingsPanel`), after a short delay so busy states
 * show. Everything else succeeds with no content.
 */
export const fakeServerLayer = Layer.mergeAll(
  DesktopBridge.layer({
    serverUrl: "http://workbench.invalid",
    serverToken: "token",
    defaultCwd: FIXTURE_CWD,
    homeDir: FIXTURE_HOME,
  }),
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) => {
      const body: unknown =
        request.body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(request.body.body)) : undefined;
      const path = url.pathname;
      const response =
        request.method === "POST" && path === "/threads"
          ? json(request, { threadId: "t-started" })
          : request.method === "POST" && /^\/threads\/[^/]+\/turns$/.test(path)
            ? json(request, { turnId: "turn-fake" })
            : request.method === "PUT" && path === "/settings"
              ? json(request, { settings: applySettingsUpdate(defaultSettings, body as SettingsPatch), seq: 1000 })
              : request.method === "PUT" && path === "/projects/worktree-setup"
                ? json(request, {
                    worktreeSetup: (body as { readonly worktreeSetup: WorktreeSetup }).worktreeSetup,
                    seq: 1000,
                  })
                : (request.method === "GET" && path === "/providers/models") ||
                    (request.method === "POST" && path === "/providers/models/refresh")
                  ? json(request, { providers: sampleProviderCatalog })
                  : request.method === "GET" && path === "/git/files"
                    ? json(request, { entries: matchSampleFiles(url.searchParams.get("query") ?? "") })
                    : request.method === "GET" && /^\/providers\/[^/]+\/skills$/.test(path)
                      ? json(request, { skills: sampleSkills })
                      : HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      return Effect.succeed(response).pipe(Effect.delay(Duration.millis(600)));
    }),
  ),
);
