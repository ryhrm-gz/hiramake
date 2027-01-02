import { expect, test } from "bun:test";
import { Effect, Layer, Option, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { AsyncResult } from "effect/reactivity";
import { Query } from "effect/ui";
import { workbenchConnection } from "../src/fixtures/connection";
import { WorktreeFileContent, WorktreeFileList, WorktreeFolder } from "../src/services/FileQueries";
import { HiramakeClient } from "../src/services/HiramakeClient";

const makeLayer = (respond: (url: URL) => Response) => {
  const client = HiramakeClient.layer.pipe(
    Layer.provide([
      workbenchConnection,
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((req, url) => Effect.succeed(HttpClientResponse.fromWeb(req, respond(url)))),
      ),
    ]),
  );
  return Layer.mergeAll(WorktreeFileList.layer, WorktreeFolder.layer, WorktreeFileContent.layer).pipe(
    Layer.provide(client),
    Layer.merge(Query.layer()),
  );
};

const settled = Effect.sleep("1 millis").pipe(Effect.repeat({ times: 9 }), Effect.asVoid);

test("WorktreeFileContent clears cached success on FileNotFound, while keeping it on transient read errors", () =>
  Effect.gen(function* () {
    let mode: "ok" | "notFound" | "failed" = "ok";
    const layer = makeLayer((url) => {
      const path = url.searchParams.get("path") ?? "/wt";
      const file = url.searchParams.get("file") ?? "a.ts";
      if (mode === "ok") {
        return Response.json({ file, content: "const a = 1;\n", binary: false, truncated: false, image: null });
      }
      if (mode === "notFound") {
        return Response.json({ _tag: "FileNotFound", path, file }, { status: 404 });
      }
      return Response.json({ _tag: "FileReadFailed", path, file, message: "EACCES" }, { status: 500 });
    });

    const args = { path: "/wt", file: "a.ts" };
    yield* Effect.gen(function* () {
      yield* WorktreeFileContent.changes(args).pipe(Stream.runDrain, Effect.forkScoped);
      yield* settled;
      const first = yield* WorktreeFileContent.peek(args);
      expect(AsyncResult.isSuccess(first) && first.value.content).toBe("const a = 1;\n");

      // Transient read failure keeps previousSuccess in the cache.
      mode = "failed";
      yield* WorktreeFileContent.invalidate(args);
      yield* settled;
      const transient = yield* WorktreeFileContent.peek(args);
      expect(AsyncResult.isFailure(transient)).toBe(true);
      if (AsyncResult.isFailure(transient)) {
        expect(Option.isSome(transient.previousSuccess)).toBe(true);
      }

      // Reload succeeds again, then the file is deleted (404 FileNotFound).
      mode = "ok";
      yield* WorktreeFileContent.invalidate(args);
      yield* settled;
      expect(AsyncResult.isSuccess(yield* WorktreeFileContent.peek(args))).toBe(true);

      mode = "notFound";
      yield* WorktreeFileContent.invalidate(args);
      yield* settled;
      const missing = yield* WorktreeFileContent.peek(args);
      expect(AsyncResult.isFailure(missing)).toBe(true);
      if (AsyncResult.isFailure(missing)) {
        expect(Option.isNone(missing.previousSuccess)).toBe(true);
      }
    }).pipe(Effect.scoped, Effect.provide(layer));
  }).pipe(Effect.runPromise));

test("WorktreeFileList clears cached success when the worktree no longer exists", () =>
  Effect.gen(function* () {
    let mode: "ok" | "notFound" | "failed" = "ok";
    const layer = makeLayer((url) => {
      const path = url.searchParams.get("path") ?? "/wt";
      if (mode === "ok") return Response.json({ files: ["a.ts"], outside: ["dist/"] });
      if (mode === "notFound") return Response.json({ _tag: "WorktreeNotFound", path }, { status: 404 });
      return Response.json({ _tag: "GitCommandFailed", path, message: "lock" }, { status: 500 });
    });

    const args = { path: "/wt" };
    yield* Effect.gen(function* () {
      yield* WorktreeFileList.changes(args).pipe(Stream.runDrain, Effect.forkScoped);
      yield* settled;
      const first = yield* WorktreeFileList.peek(args);
      expect(AsyncResult.isSuccess(first) && first.value).toEqual({ files: ["a.ts"], outside: ["dist/"] });

      mode = "failed";
      yield* WorktreeFileList.invalidate(args);
      yield* settled;
      const transient = yield* WorktreeFileList.peek(args);
      expect(AsyncResult.isFailure(transient)).toBe(true);
      if (AsyncResult.isFailure(transient)) {
        expect(Option.isSome(transient.previousSuccess)).toBe(true);
      }

      mode = "notFound";
      yield* WorktreeFileList.invalidate(args);
      yield* settled;
      const missing = yield* WorktreeFileList.peek(args);
      expect(AsyncResult.isFailure(missing)).toBe(true);
      if (AsyncResult.isFailure(missing)) {
        expect(Option.isNone(missing.previousSuccess)).toBe(true);
      }
    }).pipe(Effect.scoped, Effect.provide(layer));
  }).pipe(Effect.runPromise));

test("WorktreeFolder keeps what was in the folder when a read fails, but not once the folder is gone", () =>
  Effect.gen(function* () {
    const entries = [{ path: "dist/main.js", kind: "file" as const }];
    let mode: "ok" | "notFound" | "failed" = "ok";
    const layer = makeLayer((url) => {
      const path = url.searchParams.get("path") ?? "";
      const file = url.searchParams.get("folder") ?? "";
      if (mode === "ok") return Response.json({ entries });
      if (mode === "notFound") return Response.json({ _tag: "FileNotFound", path, file }, { status: 404 });
      return Response.json({ _tag: "FileReadFailed", path, file, message: "EACCES" }, { status: 500 });
    });

    const args = { path: "/wt", folder: "dist" };
    yield* Effect.gen(function* () {
      yield* WorktreeFolder.changes(args).pipe(Stream.runDrain, Effect.forkScoped);
      yield* settled;
      const first = yield* WorktreeFolder.peek(args);
      expect(AsyncResult.isSuccess(first) && first.value).toEqual(entries);

      for (const [next, isKept] of [
        ["failed", true],
        ["notFound", false],
      ] as const) {
        mode = next;
        yield* WorktreeFolder.invalidate(args);
        yield* settled;
        const result = yield* WorktreeFolder.peek(args);
        expect(AsyncResult.isFailure(result) && Option.isSome(result.previousSuccess)).toBe(isKept);
        expect(AsyncResult.isFailure(result)).toBe(true);
      }
    }).pipe(Effect.scoped, Effect.provide(layer));
  }).pipe(Effect.runPromise));
