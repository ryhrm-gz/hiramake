import { Effect, Schema } from "effect";
import { Command, Query } from "effect/ui";
import { HtmlFiles } from "effect/ui/html";
import { Attachment, signPath } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, formatApiError } from "./Commands";
import { DesktopBridge } from "./DesktopBridge";

/** Hands a file to the server, which keeps it for the message that will name it. */
export class UploadAttachment extends Command.Service<UploadAttachment>()("hiramake/desktop/UploadAttachment", {
  args: { file: Schema.instanceOf(File) },
  mode: "concurrent",
  success: Attachment,
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ file }) =>
        HtmlFiles.readAsBytes(file).pipe(
          // Also what reading a folder dropped on the composer ends in.
          Effect.mapError(() => new CommandError({ message: `${file.name} を読み込めませんでした` })),
          Effect.flatMap((payload) =>
            client
              .uploadAttachment({ query: { name: file.name || "file", mimeType: file.type }, payload })
              .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) }))),
          ),
        );
    }),
  );
}

/** Where an `<img>` finds an attachment. The URL is signed, for twice as long as it is kept. */
export class AttachmentUrl extends Query.Service<AttachmentUrl>()("hiramake/desktop/AttachmentUrl", {
  args: { id: Schema.String },
  success: Schema.String,
  staleTime: "12 hours",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { config } = yield* DesktopBridge;
      return ({ id }) =>
        signPath(config.serverToken, `/attachments/${id}`, "24 hours").pipe(
          Effect.map((path) => `${config.serverUrl}${path}`),
        );
    }),
  );
}
