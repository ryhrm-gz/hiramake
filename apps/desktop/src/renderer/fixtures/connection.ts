import { Effect, Layer } from "effect";
import { ServerConnection } from "../services/ServerConnection";

/** A login to a server that is not there. */
export const workbenchConnection = Layer.succeed(ServerConnection, {
  url: "http://workbench.invalid",
  token: "token",
  refused: Effect.void,
});
