import { Context, DateTime, Duration, Effect, FileSystem, Layer, Path, Schema } from "effect";
import { Base64 } from "effect/encoding";
import { SqlClient, type Statement } from "effect/sql";
import {
  Attachment,
  AttachmentNotFound,
  AttachmentSaveFailed,
  AttachmentTooLarge,
  isImageAttachment,
  MAX_ATTACHMENT_BYTES,
} from "@hiramake/protocol";
import type { AttachedFile } from "../providers/ProviderAdapter";

/** How long an uploaded file waits for a message that names it. A draft is gone by then. */
const ABANDONED_AFTER = Duration.days(1);

const decodeAttachment = Schema.decodeUnknownEffect(Attachment);

/**
 * A name that is one path segment on every system, and that a message can quote. It is cut by characters
 * well under the 255 bytes a file system allows, and keeps its extension.
 */
const toFileName = (name: string): string => {
  const cleaned = name.replace(/[\p{Cc}"*/:<>?\\|]+/gu, "_").replace(/^[.\s]+|[.\s]+$/g, "");
  const [, stem = "", extension = ""] = /^(.*?)(\.[^.]{1,10})?$/u.exec(cleaned) ?? [];
  return `${[...stem].slice(0, 50).join("") || "file"}${extension}`;
};

/**
 * The files sent with messages, as `<directory>/<id>/<name>`. Agents read them there, so they keep their names.
 * What is known of each is in the `attachments` table, where EventStore notes the thread it was sent in.
 */
export class AttachmentStore extends Context.Service<
  AttachmentStore,
  {
    /** Absolute. */
    readonly directory: string;
    save(input: {
      readonly name: string;
      readonly mimeType: string;
      readonly bytes: Uint8Array;
    }): Effect.Effect<Attachment, AttachmentTooLarge | AttachmentSaveFailed>;
    read(
      id: string,
    ): Effect.Effect<{ readonly attachment: Attachment; readonly bytes: Uint8Array }, AttachmentNotFound>;
    /** The file as an adapter hands it to its agent. */
    open(id: string): Effect.Effect<AttachedFile, AttachmentNotFound>;
    /** The ids of the files sent in a thread. */
    ofThread(threadId: string): Effect.Effect<ReadonlyArray<string>>;
    remove(ids: ReadonlyArray<string>): Effect.Effect<void>;
    /** Removes files uploaded a while ago that are in no thread: their message was never sent, or their thread is gone. */
    readonly removeAbandoned: Effect.Effect<void>;
  }
>()("hiramake/server/AttachmentStore") {
  /** Needs the tables of `Database`. */
  static readonly layer = (root: string) =>
    Layer.effect(
      AttachmentStore,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = path.resolve(root);
        yield* fs.makeDirectory(directory, { recursive: true }).pipe(Effect.orDie);

        const deleteRow = (id: string) => sql`DELETE FROM attachments WHERE id = ${id}`;
        const filePath = ({ id, name }: Attachment) => path.join(directory, id, toFileName(name));

        const save = Effect.fn("AttachmentStore.save")(function* (input: {
          readonly name: string;
          readonly mimeType: string;
          readonly bytes: Uint8Array;
        }) {
          const { name, bytes } = input;
          if (bytes.length > MAX_ATTACHMENT_BYTES) return yield* new AttachmentTooLarge({ name });
          const attachment: Attachment = {
            id: crypto.randomUUID(),
            name,
            mimeType: input.mimeType.split(";", 1)[0]!.trim().toLowerCase(),
            size: bytes.length,
          };
          const uploadedAt = DateTime.formatIso(yield* DateTime.now);
          // Before the file, so that one left behind by a crash is found again.
          yield* sql`INSERT INTO attachments ${sql.insert({ ...attachment, uploadedAt })}`.pipe(Effect.orDie);
          yield* fs.makeDirectory(path.join(directory, attachment.id), { recursive: true }).pipe(
            Effect.andThen(fs.writeFile(filePath(attachment), bytes)),
            Effect.mapError((err) => new AttachmentSaveFailed({ name, message: err.message })),
            Effect.tapError(() => remove([attachment.id])),
          );
          return attachment;
        });

        const find = Effect.fnUntraced(function* (id: string) {
          const [row] = yield* sql`SELECT id, name, mime_type, size FROM attachments WHERE id = ${id}`.pipe(
            Effect.orDie,
          );
          if (row === undefined) return yield* new AttachmentNotFound({ id });
          return yield* decodeAttachment(row).pipe(Effect.orDie);
        });

        const read = Effect.fn("AttachmentStore.read")(function* (id: string) {
          const attachment = yield* find(id);
          const bytes = yield* fs
            .readFile(filePath(attachment))
            .pipe(Effect.mapError(() => new AttachmentNotFound({ id })));
          return { attachment, bytes };
        });

        const open = Effect.fn("AttachmentStore.open")(function* (id: string) {
          const attachment = yield* find(id);
          const imageData = isImageAttachment(attachment) ? Base64.encode((yield* read(id)).bytes) : null;
          return { attachment, path: filePath(attachment), imageData };
        });

        const idsWhere = (condition: Statement.Fragment) =>
          sql<{ readonly id: string }>`SELECT id FROM attachments WHERE ${condition}`.pipe(
            Effect.map((rows) => rows.map(({ id }) => id)),
            Effect.orDie,
          );

        const ofThread = (threadId: string) => idsWhere(sql`thread_id = ${threadId}`);

        // The row stays with a file that can't be deleted, so a later start tries again.
        const remove = (ids: ReadonlyArray<string>) =>
          Effect.forEach(
            ids,
            (id) =>
              fs.remove(path.join(directory, id), { recursive: true, force: true }).pipe(
                Effect.andThen(deleteRow(id)),
                Effect.catch((err) => Effect.logWarning(`Could not remove attachment ${id}: ${err.message}`)),
              ),
            { discard: true },
          );

        const removeAbandoned = Effect.gen(function* () {
          const before = DateTime.formatIso(DateTime.subtractDuration(yield* DateTime.now, ABANDONED_AFTER));
          yield* remove(yield* idsWhere(sql`thread_id IS NULL AND uploaded_at < ${before}`));
        }).pipe(Effect.withSpan("AttachmentStore.removeAbandoned"));

        return AttachmentStore.of({ directory, save, read, open, ofThread, remove, removeAbandoned });
      }),
    );
}
