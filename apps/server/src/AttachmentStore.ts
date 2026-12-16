import { Context, DateTime, Duration, Effect, FileSystem, Layer, Option, Path, Schema } from "effect"
import { Base64 } from "effect/encoding"
import {
  Attachment,
  AttachmentNotFound,
  AttachmentSaveFailed,
  AttachmentTooLarge,
  isImageAttachment,
  MAX_ATTACHMENT_BYTES,
} from "@ade/protocol"
import type { AttachedFile } from "./providers/ProviderAdapter"

/** How long an uploaded file waits for a message that names it. A draft is gone by then. */
const ABANDONED_AFTER = Duration.days(1)

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

const AttachmentJson = Schema.fromJsonString(Attachment)

/**
 * A name that is one path segment on every system, and that a message can quote. It is cut by characters
 * well under the 255 bytes a file system allows, and keeps its extension.
 */
const toFileName = (name: string): string => {
  const cleaned = name.replace(/[\p{Cc}"*/:<>?\\|]+/gu, "_").replace(/^[.\s]+|[.\s]+$/g, "")
  const [, stem = "", extension = ""] = /^(.*?)(\.[^.]{1,10})?$/u.exec(cleaned) ?? []
  return `${[...stem].slice(0, 50).join("") || "file"}${extension}`
}

/**
 * The files sent with messages, as `<directory>/<id>/<name>` with what is known of each in `<id>.json`.
 * Agents read them there, so they keep their names.
 */
export class AttachmentStore extends Context.Service<AttachmentStore, {
  /** Absolute. */
  readonly directory: string
  save(input: {
    readonly name: string
    readonly mimeType: string
    readonly bytes: Uint8Array
  }): Effect.Effect<Attachment, AttachmentTooLarge | AttachmentSaveFailed>
  read(id: string): Effect.Effect<{ readonly attachment: Attachment; readonly bytes: Uint8Array }, AttachmentNotFound>
  /** The file as an adapter hands it to its agent. */
  open(id: string): Effect.Effect<AttachedFile, AttachmentNotFound>
  remove(ids: Iterable<string>): Effect.Effect<void>
  /** Removes files uploaded a while ago for a message that was never sent. */
  removeAbandoned(sentIds: ReadonlySet<string>): Effect.Effect<void>
}>()("ade/server/AttachmentStore") {
  static readonly layer = (root: string) =>
    Layer.effect(
      AttachmentStore,
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const directory = path.resolve(root)
        yield* fs.makeDirectory(directory, { recursive: true }).pipe(Effect.orDie)

        const recordPath = (id: string) => path.join(directory, `${id}.json`)
        const filePath = ({ id, name }: Attachment) => path.join(directory, id, toFileName(name))

        const save = Effect.fn("AttachmentStore.save")(function*(input: {
          readonly name: string
          readonly mimeType: string
          readonly bytes: Uint8Array
        }) {
          const { name, bytes } = input
          if (bytes.length > MAX_ATTACHMENT_BYTES) return yield* new AttachmentTooLarge({ name })
          const attachment: Attachment = {
            id: crypto.randomUUID(),
            name,
            mimeType: input.mimeType.split(";", 1)[0]!.trim().toLowerCase(),
            size: bytes.length,
          }
          yield* Effect.gen(function*() {
            yield* fs.makeDirectory(path.join(directory, attachment.id), { recursive: true })
            yield* fs.writeFile(filePath(attachment), bytes)
            yield* fs.writeFileString(recordPath(attachment.id), Schema.encodeSync(AttachmentJson)(attachment))
          }).pipe(Effect.mapError((err) => new AttachmentSaveFailed({ name, message: err.message })))
          return attachment
        })

        const find = Effect.fnUntraced(function*(id: string) {
          if (!UUID.test(id)) return yield* new AttachmentNotFound({ id })
          return yield* fs.readFileString(recordPath(id)).pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(AttachmentJson)),
            Effect.mapError(() => new AttachmentNotFound({ id })),
          )
        })

        const read = Effect.fn("AttachmentStore.read")(function*(id: string) {
          const attachment = yield* find(id)
          const bytes = yield* fs.readFile(filePath(attachment)).pipe(
            Effect.mapError(() => new AttachmentNotFound({ id })),
          )
          return { attachment, bytes }
        })

        const open = Effect.fn("AttachmentStore.open")(function*(id: string) {
          const attachment = yield* find(id)
          const imageData = isImageAttachment(attachment) ? Base64.encode((yield* read(id)).bytes) : null
          return { attachment, path: filePath(attachment), imageData }
        })

        const remove = (ids: Iterable<string>) =>
          Effect.forEach(
            [...ids].filter((id) => UUID.test(id)).flatMap((id) => [recordPath(id), path.join(directory, id)]),
            (target) => Effect.ignore(fs.remove(target, { recursive: true, force: true })),
            { discard: true },
          )

        const removeAbandoned = Effect.fn("AttachmentStore.removeAbandoned")(function*(sentIds: ReadonlySet<string>) {
          const entries = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => []))
          const now = yield* DateTime.now
          const abandoned = yield* Effect.filter(
            entries.filter((entry) => UUID.test(entry) && !sentIds.has(entry)),
            (id) =>
              fs.stat(path.join(directory, id)).pipe(
                Effect.map(({ mtime }) =>
                  Option.exists(mtime, (uploaded) =>
                    now.epochMilliseconds - uploaded.getTime() > Duration.toMillis(ABANDONED_AFTER))
                ),
                Effect.orElseSucceed(() => false),
              ),
          )
          yield* remove(abandoned)
        })

        return AttachmentStore.of({ directory, save, read, open, remove, removeAbandoned })
      }),
    )
}
