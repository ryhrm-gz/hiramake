import { Effect, Layer, Schedule, Schema, Stream } from "effect"
import { Sse } from "effect/encoding"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Api, StoredEvent } from "@ade/protocol"
import { EventStore } from "./EventStore"
import { GitService } from "./GitService"
import { ProjectService } from "./ProjectService"
import { ProviderService } from "./ProviderService"
import { WorktreeService } from "./WorktreeService"

/** Commands: every endpoint of the shared HttpApi, mapped onto ProviderService. */
const ThreadsHandlers = HttpApiBuilder.group(
  Api,
  "threads",
  Effect.fn(function*(handlers) {
    const threads = yield* ProviderService
    return handlers.handleAll({
      startThread: ({ payload }) => threads.startThread(payload),
      sendTurn: ({ params, payload }) => threads.sendTurn(params.threadId, payload.text),
      interrupt: ({ params }) => threads.interrupt(params.threadId),
      respondToApproval: ({ params, payload }) =>
        threads.respondToApproval(params.threadId, params.requestId, payload.decision, payload.message),
      stopThread: ({ params }) => threads.stopThread(params.threadId),
      resumeThread: ({ params }) => threads.resumeThread(params.threadId),
      setPermissionMode: ({ params, payload }) =>
        threads.setPermissionMode(params.threadId, payload.permissionMode),
      health: () => Effect.void,
    })
  }),
)

const ProjectsHandlers = HttpApiBuilder.group(
  Api,
  "projects",
  Effect.fn(function*(handlers) {
    const projects = yield* ProjectService
    const worktrees = yield* WorktreeService
    return handlers.handleAll({
      addProject: ({ payload }) => projects.addProject(payload.cwd),
      removeProject: ({ query }) => projects.removeProject(query.cwd),
      createWorktree: ({ payload }) => worktrees.createWorktree(payload.projectCwd),
      removeWorktree: ({ query }) => worktrees.removeWorktree(query.path),
    })
  }),
)

const SettingsHandlers = HttpApiBuilder.group(
  Api,
  "settings",
  Effect.fn(function*(handlers) {
    const worktrees = yield* WorktreeService
    return handlers.handleAll({
      updateSettings: ({ payload }) => worktrees.updateSettings(payload),
    })
  }),
)

const GitHandlers = HttpApiBuilder.group(
  Api,
  "git",
  Effect.fn(function*(handlers) {
    const git = yield* GitService
    return handlers.handleAll({
      getGitStatus: ({ query }) => git.getStatus(query.path),
      getGitDiff: ({ query }) => git.getDiff({ path: query.path, file: query.file, scope: query.scope }),
    })
  }),
)

const EventsQuery = Schema.Struct({
  after: Schema.optional(Schema.NumberFromString),
  threadId: Schema.optional(Schema.String),
})

/**
 * Events: GET /events?threadId=...&after=<seq>
 * id = seq, so a reconnecting EventSource resumes via Last-Event-ID by itself.
 */
const EventsRoute = HttpRouter.use(Effect.fnUntraced(function*(router) {
  const store = yield* EventStore
  const encodeStored = Schema.encodeSync(StoredEvent)

  yield* router.add(
    "GET",
    "/events",
    Effect.gen(function*() {
      const request = yield* HttpServerRequest.HttpServerRequest
      const query = yield* HttpServerRequest.schemaSearchParams(EventsQuery)
      const lastEventId = Number(request.headers["last-event-id"])
      const after = Number.isInteger(lastEventId) ? lastEventId : (query.after ?? 0)

      const events = store.stream(after, query.threadId).pipe(
        Stream.map((e) =>
          Sse.encoder.write({
            _tag: "Event",
            id: String(e.seq),
            event: "message",
            data: JSON.stringify(encodeStored(e)),
          })
        ),
      )
      // Comment lines keep idle connections (and Bun's idle timeout) from closing the stream.
      const keepAlive = Stream.fromEffectSchedule(Effect.succeed(": ping\n\n"), Schedule.spaced("5 seconds"))

      return HttpServerResponse.stream(Stream.encodeText(Stream.merge(events, keepAlive)), {
        contentType: "text/event-stream",
        headers: { "cache-control": "no-cache" },
      })
    }).pipe(
      Effect.catchTag("SchemaError", () => Effect.succeed(HttpServerResponse.text("invalid query", { status: 400 }))),
    ),
  )
}))

export const HttpLive = Layer.mergeAll(
  HttpApiBuilder.layer(Api, { openapiPath: "/openapi.json" }).pipe(
    Layer.provide(Layer.mergeAll(ThreadsHandlers, ProjectsHandlers, SettingsHandlers, GitHandlers)),
  ),
  EventsRoute,
)
