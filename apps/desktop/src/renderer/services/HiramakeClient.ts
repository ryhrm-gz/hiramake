import { Context, Effect, Layer } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Api } from "@hiramake/protocol"
import { DesktopBridge } from "./DesktopBridge"

/** Typed client for the hiramake server, generated from the shared HttpApi. */
export class HiramakeClient extends Context.Service<HiramakeClient, HttpApiClient.ForApi<typeof Api>>()(
  "hiramake/desktop/HiramakeClient",
) {
  static readonly layer = Layer.effect(
    HiramakeClient,
    Effect.gen(function*() {
      const { config } = yield* DesktopBridge
      return yield* HttpApiClient.make(Api, {
        transformClient: HttpClient.mapRequest(HttpClientRequest.prependUrl(config.serverUrl)),
      })
    }),
  )
}
