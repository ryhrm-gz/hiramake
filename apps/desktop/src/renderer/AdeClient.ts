import { Context, Effect, Layer } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Api } from "@ade/protocol"
import { DesktopBridge } from "./DesktopBridge"

/** Typed client for the ADE server, generated from the shared HttpApi. */
export class AdeClient extends Context.Service<AdeClient, HttpApiClient.ForApi<typeof Api>>()(
  "ade/desktop/AdeClient",
) {
  static readonly layer = Layer.effect(
    AdeClient,
    Effect.gen(function*() {
      const { config } = yield* DesktopBridge
      return yield* HttpApiClient.make(Api, {
        transformClient: HttpClient.mapRequest(HttpClientRequest.prependUrl(config.serverUrl)),
      })
    }),
  )
}
