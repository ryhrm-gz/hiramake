import { Context, DateTime, Duration, Effect, FileSystem, Layer, Path, Schema, Semaphore } from "effect";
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

/** Images larger than this are downscaled into a cached thumbnail so WebKit never decodes full-res bitmaps for tiny previews. */
const THUMBNAIL_MIN_BYTES = 64 * 1024;
/** Maximum pixel width/height of a generated thumbnail (sharp on 2x Retina even for wide screenshots). */
const THUMBNAIL_MAX_PX = 640;
/** Timeout for a single `sips` invocation so malformed images can never stall the server. */
const SIPS_TIMEOUT_MS = 5_000;
/** Maximum concurrent `sips` child processes. */
const MAX_CONCURRENT_THUMBNAILS = 2;

const SIPS_FORMATS: Readonly<
  Record<string, { readonly format: string; readonly ext: string; readonly mimeType: string }>
> = {
  "image/jpeg": { format: "jpeg", ext: "jpg", mimeType: "image/jpeg" },
  "image/png": { format: "png", ext: "png", mimeType: "image/png" },
  "image/webp": { format: "png", ext: "png", mimeType: "image/png" },
  "image/bmp": { format: "png", ext: "png", mimeType: "image/png" },
  "image/tiff": { format: "png", ext: "png", mimeType: "image/png" },
  "image/heic": { format: "jpeg", ext: "jpg", mimeType: "image/jpeg" },
};

/** Reads pixel dimensions from PNG or JPEG headers in memory to avoid spawning `sips` on small images. */
const headerImageSize = (bytes: Uint8Array): { readonly width: number; readonly height: number } | null => {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 8 < bytes.length) {
      if (bytes[i] !== 0xff) break;
      while (i < bytes.length && bytes[i] === 0xff) i++;
      if (i >= bytes.length) break;
      const marker = bytes[i++]!;
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (i + 2 > bytes.length) break;
      const len = (bytes[i]! << 8) | bytes[i + 1]!;
      if (len < 2 || i + len > bytes.length) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb)
      ) {
        if (i + 7 <= bytes.length) {
          return { width: (bytes[i + 5]! << 8) | bytes[i + 6]!, height: (bytes[i + 3]! << 8) | bytes[i + 4]! };
        }
      }
      i += len;
    }
  }
  return null;
};

const runSips = async (args: ReadonlyArray<string>): Promise<{ readonly ok: boolean; readonly stdout: string }> => {
  const proc = Bun.spawn(["/usr/bin/sips", ...args], { stdout: "pipe", stderr: "ignore" });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      proc.kill();
    } catch {
      // Already exited.
    }
  }, SIPS_TIMEOUT_MS);
  try {
    const [code, stdout] = await Promise.all([proc.exited, new Response(proc.stdout).text()]);
    return { ok: !timedOut && code === 0, stdout };
  } finally {
    clearTimeout(timer);
  }
};

const parseSipsDimensions = (output: string): { readonly width: number; readonly height: number } | null => {
  const w = /pixelWidth:\s*(\d+)/.exec(output);
  const h = /pixelHeight:\s*(\d+)/.exec(output);
  if (w === null || h === null) return null;
  return { width: Number(w[1]), height: Number(h[1]) };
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
    /** Downscaled thumbnail for image previews; falls back to the original bytes when small or unsupported. */
    readThumbnail(
      id: string,
    ): Effect.Effect<{ readonly mimeType: string; readonly bytes: Uint8Array }, AttachmentNotFound>;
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
        const thumbnailSemaphore = yield* Semaphore.make(MAX_CONCURRENT_THUMBNAILS);
        const inFlightThumbnails = new Map<string, Promise<void>>();
        /** Attachments already <= THUMBNAIL_MAX_PX or not smaller when re-encoded, so sips is never re-run for them. */
        const skippedThumbnails = new Set<string>();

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

        const generateThumbnail = (
          attachment: Attachment,
          src: string,
          thumbPath: string,
          target: { readonly format: string; readonly ext: string; readonly mimeType: string },
        ) =>
          Effect.gen(function* () {
            // Check dimensions first so `sips -Z` never upscales small images.
            const head = yield* fs.readFile(src).pipe(
              Effect.map((bytes) => headerImageSize(bytes)),
              Effect.orElseSucceed(() => null),
            );
            const dims =
              head ??
              (yield* Effect.tryPromise(() => runSips(["-g", "pixelWidth", "-g", "pixelHeight", src])).pipe(
                Effect.map((res) => (res.ok ? parseSipsDimensions(res.stdout) : null)),
                Effect.orElseSucceed(() => null),
              ));
            if (dims === null || Math.max(dims.width, dims.height) <= THUMBNAIL_MAX_PX) {
              skippedThumbnails.add(attachment.id);
              return;
            }
            const tmpPath = path.join(directory, attachment.id, `__thumb.${crypto.randomUUID()}.tmp.${target.ext}`);
            const ok = yield* Effect.tryPromise(() =>
              runSips(["-Z", String(THUMBNAIL_MAX_PX), "-s", "format", target.format, src, "--out", tmpPath]).then(
                (res) => res.ok,
              ),
            ).pipe(Effect.orElseSucceed(() => false));
            if (!ok) {
              yield* fs.remove(tmpPath, { force: true }).pipe(Effect.ignore);
              return;
            }
            const stat = yield* fs.stat(tmpPath).pipe(Effect.option);
            if (stat._tag === "Some" && Number(stat.value.size) > 0 && Number(stat.value.size) < attachment.size) {
              yield* fs
                .rename(tmpPath, thumbPath)
                .pipe(Effect.catch(() => fs.remove(tmpPath, { force: true }).pipe(Effect.ignore)));
            } else {
              skippedThumbnails.add(attachment.id);
              yield* fs.remove(tmpPath, { force: true }).pipe(Effect.ignore);
            }
          }).pipe(thumbnailSemaphore.withPermit);

        const readThumbnail = Effect.fn("AttachmentStore.readThumbnail")(function* (id: string) {
          const attachment = yield* find(id);
          const src = filePath(attachment);
          const target = SIPS_FORMATS[attachment.mimeType];
          const fallback = () =>
            fs.readFile(src).pipe(
              Effect.map((bytes) => ({
                mimeType: isImageAttachment(attachment) ? attachment.mimeType : "application/octet-stream",
                bytes,
              })),
              Effect.mapError(() => new AttachmentNotFound({ id })),
            );
          if (
            process.platform !== "darwin" ||
            target === undefined ||
            attachment.size <= THUMBNAIL_MIN_BYTES ||
            skippedThumbnails.has(attachment.id)
          ) {
            return yield* fallback();
          }
          const thumbPath = path.join(directory, attachment.id, `__thumb.${target.ext}`);
          const cached = yield* fs.readFile(thumbPath).pipe(Effect.option);
          if (cached._tag === "Some") return { mimeType: target.mimeType, bytes: cached.value };

          // Deduplicate concurrent thumbnail builds for the same attachment id.
          const existing = inFlightThumbnails.get(attachment.id);
          if (existing !== undefined) {
            yield* Effect.promise(() => existing);
          } else {
            let resolve!: () => void;
            const pending = new Promise<void>((r) => {
              resolve = r;
            });
            inFlightThumbnails.set(attachment.id, pending);
            yield* generateThumbnail(attachment, src, thumbPath, target).pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  inFlightThumbnails.delete(attachment.id);
                  resolve();
                }),
              ),
            );
          }

          const ready = yield* fs.readFile(thumbPath).pipe(Effect.option);
          if (ready._tag === "Some") return { mimeType: target.mimeType, bytes: ready.value };
          return yield* fallback();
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

        return AttachmentStore.of({ directory, save, read, readThumbnail, open, ofThread, remove, removeAbandoned });
      }),
    );
}
