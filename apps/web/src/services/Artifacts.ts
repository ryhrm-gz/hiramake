import { artifactPath } from "@hiramake/protocol/artifact";
import { Effect, Schema } from "effect";
import { Query } from "effect/ui";
import { ServerConnection, signedUrl } from "./ServerConnection";

/** Where a frame finds the page an agent made. The URL is signed, for twice as long as it is kept. */
export class ArtifactUrl extends Query.Service<ArtifactUrl>()("hiramake/web/ArtifactUrl", {
  args: { id: Schema.String },
  success: Schema.String,
  staleTime: "12 hours",
  idleTimeToLive: "12 hours",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const connection = yield* ServerConnection;
      return ({ id }) => signedUrl(connection, artifactPath(id), "24 hours");
    }),
  );
}
