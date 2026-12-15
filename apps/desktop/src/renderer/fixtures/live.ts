/**
 * Stand-ins for the server: the live workspace stream, and an HttpClient for
 * the App's child panels, which reach the server through `AdeClient`.
 */
import { applySettingsUpdate, defaultSettings, type SettingsPatch } from "@ade/protocol"
import { Duration, Effect, Layer, Schedule, Stream } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { Query } from "effect/ui"
import { DesktopBridge } from "../services/DesktopBridge"
import { LiveWorkspace } from "../state/LiveWorkspace"
import type { WorkspaceState } from "../state/WorkspaceState"
import { matchSampleFiles, sampleSkills } from "./prompt"
import { FIXTURE_CWD, sampleProviderCatalog } from "./workspace"

/** The workspace arrives once and the stream stays open (connected). */
export const liveWorkspaceLayer = (workspace: WorkspaceState) =>
  LiveWorkspace.toLayer(() => Stream.concat(Stream.succeed(workspace), Stream.never))

/** The stream never delivers (initial connecting state). */
export const liveWorkspaceConnectingLayer = LiveWorkspace.toLayer(() => Stream.never)

/** The workspace arrives, then the transport drops (reconnecting). */
export const liveWorkspaceReconnectingLayer = (workspace: WorkspaceState) =>
  LiveWorkspace.toLayer(() =>
    Stream.concat(
      Stream.succeed(workspace),
      Stream.concat(Stream.fromEffect(Query.reconnecting).pipe(Stream.drain), Stream.never),
    )
  )

/**
 * Plays `frames` one after another, `every` apart, then holds the last one:
 * a thread that runs, asks for approval and finishes, through the real App.
 */
export const liveWorkspaceReplayLayer = (frames: ReadonlyArray<WorkspaceState>, every: Duration.Input) =>
  LiveWorkspace.toLayer(() =>
    Stream.concat(
      Stream.fromIterable(frames).pipe(Stream.schedule(Schedule.spaced(every))),
      Stream.never,
    )
  )

// --- HttpClient for AdeClient ----------------------------------------------

const json = (request: Parameters<typeof HttpClientResponse.fromWeb>[0], body: unknown) =>
  HttpClientResponse.fromWeb(
    request,
    new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }),
  )

/**
 * Answers the requests the App's child panels send (`ThreadPanel`,
 * `NewThreadPanel`, `SettingsPanel`), after a short delay so busy states
 * show. Everything else succeeds with no content.
 */
export const fakeServerLayer = Layer.mergeAll(
  DesktopBridge.layer({ serverUrl: "http://workbench.invalid", defaultCwd: FIXTURE_CWD }),
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) => {
      const body: unknown = request.body._tag === "Uint8Array"
        ? JSON.parse(new TextDecoder().decode(request.body.body))
        : undefined
      const path = url.pathname
      const response = request.method === "POST" && path === "/threads"
        ? json(request, { threadId: "t-started" })
        : request.method === "POST" && /^\/threads\/[^/]+\/turns$/.test(path)
        ? json(request, { turnId: "turn-fake" })
        : request.method === "PUT" && path === "/settings"
        ? json(request, { settings: applySettingsUpdate(defaultSettings, body as SettingsPatch), seq: 1000 })
        : (request.method === "GET" && path === "/providers/models") ||
            (request.method === "POST" && path === "/providers/models/refresh")
        ? json(request, { providers: sampleProviderCatalog })
        : request.method === "GET" && path === "/git/files"
        ? json(request, { entries: matchSampleFiles(url.searchParams.get("query") ?? "") })
        : request.method === "GET" && /^\/providers\/[^/]+\/skills$/.test(path)
        ? json(request, { skills: sampleSkills })
        : HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }))
      return Effect.succeed(response).pipe(Effect.delay(Duration.millis(600)))
    }),
  ),
)
