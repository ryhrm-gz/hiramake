import { Context, DateTime, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";

export class ArtifactNotFound extends Schema.TaggedError<ArtifactNotFound>()("ArtifactNotFound", {
  id: Schema.String,
}) {}

/** The pages that agents show in their replies. One is never changed, and goes away with its thread. */
export class ArtifactStore extends Context.Service<
  ArtifactStore,
  {
    save(threadId: string, html: string): Effect.Effect<{ readonly id: string }>;
    /** The HTML as the agent gave it. */
    read(id: string): Effect.Effect<string, ArtifactNotFound>;
  }
>()("hiramake/server/ArtifactStore") {
  /** Needs the tables of `Database`. */
  static readonly layer = Layer.effect(
    ArtifactStore,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const save = Effect.fn("ArtifactStore.save")(function* (threadId: string, html: string) {
        const id = crypto.randomUUID();
        const createdAt = DateTime.formatIso(yield* DateTime.now);
        yield* sql`INSERT INTO artifacts ${sql.insert({ id, threadId, html, createdAt })}`.pipe(Effect.orDie);
        return { id };
      });

      const read = Effect.fn("ArtifactStore.read")(function* (id: string) {
        const [row] = yield* sql<{ readonly html: string }>`SELECT html FROM artifacts WHERE id = ${id}`.pipe(
          Effect.orDie,
        );
        return row === undefined ? yield* new ArtifactNotFound({ id }) : row.html;
      });

      return ArtifactStore.of({ save, read });
    }),
  );
}
