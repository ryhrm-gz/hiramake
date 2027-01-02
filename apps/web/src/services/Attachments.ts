import { Effect, Schema } from "effect";
import { Query } from "effect/ui";
import { ServerConnection, signedUrl } from "./ServerConnection";

/** Where an `<img>` finds an attachment (or its downscaled thumbnail). The URL is signed, for twice as long as it is kept. */
export class AttachmentUrl extends Query.Service<AttachmentUrl>()("hiramake/web/AttachmentUrl", {
  args: { id: Schema.String, thumbnail: Schema.optional(Schema.Boolean) },
  success: Schema.String,
  staleTime: "12 hours",
  idleTimeToLive: "12 hours",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const connection = yield* ServerConnection;
      return ({ id, thumbnail }) =>
        signedUrl(connection, thumbnail === true ? `/attachments/${id}?thumbnail=1` : `/attachments/${id}`, "24 hours");
    }),
  );
}
