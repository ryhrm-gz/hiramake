import { Effect, Schema } from "effect";
import { Query } from "effect/ui";
import { ServerConnection, signedUrl } from "./ServerConnection";

/** Where an `<img>` finds an attachment. The URL is signed, for twice as long as it is kept. */
export class AttachmentUrl extends Query.Service<AttachmentUrl>()("hiramake/web/AttachmentUrl", {
  args: { id: Schema.String },
  success: Schema.String,
  staleTime: "12 hours",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const connection = yield* ServerConnection;
      return ({ id }) => signedUrl(connection, `/attachments/${id}`, "24 hours");
    }),
  );
}
