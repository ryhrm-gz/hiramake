import { Effect, Layer } from "effect";
import { ServerConnection } from "../src/renderer/services/ServerConnection";

/** A login to a server, which the test stands in for. */
export const testConnection = Layer.succeed(ServerConnection, {
  url: "http://127.0.0.1:4100",
  token: "token",
  refused: Effect.void,
});
