import { Context, Effect, flow, Layer } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Api } from "@hiramake/protocol";
import { ServerConnection } from "./ServerConnection";

/** Typed client for the hiramake server, generated from the shared HttpApi. */
export class HiramakeClient extends Context.Service<HiramakeClient, HttpApiClient.ForApi<typeof Api>>()(
  "hiramake/desktop/HiramakeClient",
) {
  static readonly layer = Layer.effect(
    HiramakeClient,
    Effect.gen(function* () {
      const { url, token, refused } = yield* ServerConnection;
      return yield* HttpApiClient.make(Api, {
        transformClient: flow(
          HttpClient.mapRequest(flow(HttpClientRequest.prependUrl(url), HttpClientRequest.bearerToken(token))),
          HttpClient.tap(({ status }) => (status === 401 ? refused : Effect.void)),
        ),
      });
    }),
  );
}
