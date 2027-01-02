import { afterEach, expect, test } from "bun:test";
import { Effect, Stream } from "effect";
import { HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { FileLines } from "../src/components/files/FileLines";
import { diffRows, textDiffRows } from "../src/components/git/lib/diffRows";
import {
  type CodeLine,
  columnsOf,
  languageOf,
  MAX_HIGHLIGHT_LENGTH,
  MAX_HIGHLIGHT_LINE_LENGTH,
  splitLines,
} from "../src/parsers/CodeHighlighter";
import { parseUnifiedDiff } from "../src/parsers/DiffParser";
import { highlightLinesAsync } from "../src/parsers/shikiEngine";
import {
  awaitHighlight,
  clearHighlightCache,
  highlightKey,
  highlightUpdates,
  isHighlighted,
  lookupHighlightedLines,
  primeHighlightCache,
  setHighlightDispatcher,
  trimHighlightCache,
} from "../src/services/CodeHighlight";

const textOf = (line: CodeLine) => line.map((token) => token.text).join("");

afterEach(() => {
  clearHighlightCache();
});

test("languageOf goes by the file's name, then its extension", () => {
  expect(languageOf("src/App.ts")).toBe("typescript");
  expect(languageOf("src/App.tsx")).toBe("tsx");
  expect(languageOf("Sources/App.swift")).toBe("swift");
  expect(languageOf("src/App.vue")).toBe("vue");
  expect(languageOf("src/App.svelte")).toBe("svelte");
  expect(languageOf("deep/Makefile")).toBe("make");
  expect(languageOf("Dockerfile.prod")).toBe("docker");
  expect(languageOf(".env.local")).toBe("dotenv");
  expect(languageOf("bun.lock")).toBe("jsonc");
  expect(languageOf("LICENSE")).toBeNull();
  expect(languageOf("photo.unknown")).toBeNull();
  for (const name of ["constructor", "a.constructor", "a.__proto__"]) expect(languageOf(name)).toBeNull();
});

test("splitLines takes any line end and adds no line after the last one", () => {
  expect(splitLines("")).toEqual([]);
  expect(splitLines("a\r\nb\n")).toEqual(["a", "b"]);
  expect(splitLines("a\n\n")).toEqual(["a", ""]);
});

test("highlightLinesAsync keeps every line's text and carries a comment over lines", async () => {
  const lines = ["/* one", "", "two */ const a = `x${1}`"];
  const highlighted = await highlightLinesAsync(lines, "typescript");
  expect(highlighted.map(textOf)).toEqual(lines);
  expect(highlighted[0]).toEqual([{ text: "/* one", scope: "comment" }]);
  expect(highlighted[2]![0]).toEqual({ text: "two */", scope: "comment" });
  expect(highlighted[2]).toContainEqual({ text: "const", scope: "keyword" });
  expect(highlighted[2]).toContainEqual({ text: "1", scope: "number" });
});

test("highlightLinesAsync highlights TSX, Swift, and Vue accurately", async () => {
  const tsx = await highlightLinesAsync(['export const Button = () => <button type="button">Go</button>;'], "tsx");
  expect(tsx[0]).toContainEqual({ text: "export", scope: "keyword" });
  expect(tsx[0]).toContainEqual({ text: "button", scope: "property" });

  const swift = await highlightLinesAsync(["struct App { let count: Int = 42 }"], "swift");
  expect(swift[0]).toContainEqual({ text: "struct", scope: "keyword" });
  expect(swift[0]).toContainEqual({ text: "42", scope: "number" });

  const vue = await highlightLinesAsync(['<script setup lang="ts">const n = 1</script>'], "vue");
  expect(vue[0]).toContainEqual({ text: "const", scope: "keyword" });
});

test("highlightLinesAsync leaves unknown languages, very long code, and minified lines plain", async () => {
  expect(await highlightLinesAsync(["const a = 1"], null)).toEqual([[{ text: "const a = 1", scope: null }]]);
  const long = "const a = 1 ".repeat(MAX_HIGHLIGHT_LENGTH / 12 + 1);
  expect(await highlightLinesAsync([long], "typescript")).toEqual([[{ text: long, scope: null }]]);

  const minified = `const x = "${"a".repeat(MAX_HIGHLIGHT_LINE_LENGTH)}";`;
  const mixed = await highlightLinesAsync(["const ok = 1;", minified, "const after = 2;"], "typescript");
  expect(mixed[0]).toContainEqual({ text: "const", scope: "keyword" });
  expect(mixed[1]).toEqual([{ text: minified, scope: null }]);
  expect(mixed[2]).toContainEqual({ text: "const", scope: "keyword" });
});

test("columnsOf counts tabs to the next stop and wide characters as two", () => {
  expect(columnsOf("a\tb", 2)).toBe(3);
  expect(columnsOf("日本", 2)).toBe(4);
});

test("CodeHighlight deduplicates in-flight requests, caches results, and notifies subscribers", async () => {
  const lines = ["const count = 42;"];
  let dispatched = 0;
  let deliver: ((highlighted: ReadonlyArray<CodeLine>) => void) | null = null;
  setHighlightDispatcher((_lines, _language, done) => {
    dispatched++;
    deliver = done;
  });

  const first = lookupHighlightedLines(lines, "typescript");
  expect(first).toEqual({ lines: [[{ text: "const count = 42;", scope: null }]], ready: false });
  expect(isHighlighted(lines, "typescript")).toBe(false);

  // Repeated lookups while in-flight do not dispatch duplicate worker requests.
  expect(lookupHighlightedLines(lines, "typescript").ready).toBe(false);
  expect(dispatched).toBe(1);

  const awaited = Effect.runPromise(Stream.runCollect(awaitHighlight(lines, "typescript")));
  const updated = Effect.runPromise(Stream.runCollect(highlightUpdates().pipe(Stream.take(1))));

  const tokens = await highlightLinesAsync(lines, "typescript");
  deliver!(tokens);

  expect([...(await awaited)]).toEqual([1]);
  expect([...(await updated)]).toEqual([1]);
  expect(isHighlighted(lines, "typescript")).toBe(true);
  expect(lookupHighlightedLines(lines, "typescript")).toEqual({ lines: tokens, ready: true });
});

test("FileLines upgrades from plain text to Flexoki-colored tokens when the highlight completes", async () => {
  const source = "const answer = 42;\n";
  setHighlightDispatcher((lines, language, deliver) => {
    void highlightLinesAsync(lines, language).then(deliver);
  });

  await Effect.gen(function* () {
    const play = yield* HtmlPlay.make(FileLines, {
      content: { file: "src/answer.ts", content: source, binary: false, truncated: false, image: null },
      diff: null,
      untracked: false,
      picked: null,
      canComment: false,
      viewportId: "lines",
      scrollTo: null,
    });
    yield* play.expect(Locator.className("text-gr")).toHaveText("const");
    yield* play.expect(Locator.className("text-pu")).toHaveText("42");
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise);
});

const rowsOf = (...hunks: ReadonlyArray<string>) =>
  diffRows(
    parseUnifiedDiff(["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", ...hunks, ""].join("\n")),
    "typescript",
  ).map((row) => (row._tag === "Gap" ? row.text : `${row.kind} ${row.number} ${textOf(row.code)}`));

test("diffRows numbers lines by their own side and counts the unchanged ones between hunks", () => {
  expect(
    rowsOf(
      "@@ -3,3 +3,4 @@ function run() {",
      " const a = 1",
      "-const b = 2",
      "+const b = 3",
      "+const c = 4",
      " return a",
      "@@ -10,1 +11,1 @@",
      "-old",
      "+new",
    ),
  ).toEqual([
    "2 unchanged lines · function run() {",
    "context 3 const a = 1",
    "delete 4 const b = 2",
    "add 4 const b = 3",
    "add 5 const c = 4",
    "context 6 return a",
    "4 unchanged lines",
    "delete 10 old",
    "add 11 new",
  ]);
});

test("diffRows counts right when a hunk has no lines on one side", () => {
  // Line 5 is deleted, then line 9 of the old file (8 of the new) is changed
  expect(rowsOf("@@ -5 +4,0 @@", "-gone", "@@ -9 +8 @@", "-old", "+new")).toEqual([
    "4 unchanged lines",
    "delete 5 gone",
    "3 unchanged lines",
    "delete 9 old",
    "add 8 new",
  ]);
  expect(rowsOf("@@ -0,0 +1 @@", "+only")).toEqual(["add 1 only"]);
});

test("textDiffRows highlights an edit and marks what changed in a line, also within a word of the code", async () => {
  primeHighlightCache(
    ["const limit = 10;"],
    "typescript",
    await highlightLinesAsync(["const limit = 10;"], "typescript"),
  );
  primeHighlightCache(
    ["const limit = 125;"],
    "typescript",
    await highlightLinesAsync(["const limit = 125;"], "typescript"),
  );
  const line = (kind: "add" | "delete", parts: ReadonlyArray<readonly [text: string, changed: boolean]>) => ({
    _tag: "Line" as const,
    kind,
    text: parts.map(([text]) => text).join(""),
    segments: parts.map(([text, changed]) => ({ text, changed })),
  });
  const rows = textDiffRows(
    [
      { _tag: "Collapsed", count: 3 },
      line("delete", [
        ["const limit = 1", false],
        ["0", true],
        [";", false],
      ]),
      line("add", [
        ["const limit = 1", false],
        ["25", true],
        [";", false],
      ]),
    ],
    "typescript",
  );
  const changedIn = (row: (typeof rows)[number]) =>
    row._tag === "Gap" ? row.text : row.code.filter(({ changed }) => changed).map(({ text }) => text);
  expect(rows.map(changedIn)).toEqual(["3 unchanged lines", ["0"], ["25"]]);
  const [, , added] = rows;
  if (added?._tag !== "Line") throw new Error("no line");
  expect(added).toMatchObject({ number: null, sign: "+" });
  expect(textOf(added.code)).toBe("const limit = 125;");
  expect(added.code[0]).toMatchObject({ text: "const", scope: "keyword" });
});

test("CodeHighlight uses compact hashed keys, enforces char budget LRU, and trims on demand", () => {
  const blockA = ["a".repeat(260_000 - 10_000)];
  const blockB = ["b".repeat(260_000 - 10_000)];
  const blockC = ["c".repeat(260_000 - 10_000)];
  const keyA = highlightKey(blockA, "typescript");
  expect(keyA).not.toBeNull();
  expect(keyA!.length).toBeLessThan(64);
  expect(highlightKey(["ab", "c"], "typescript")).not.toBe(highlightKey(["a", "bc"], "typescript"));

  primeHighlightCache(blockA, "typescript", [[{ text: blockA[0]!, scope: null }]]);
  primeHighlightCache(blockB, "typescript", [[{ text: blockB[0]!, scope: null }]]);
  expect(isHighlighted(blockA, "typescript")).toBe(true);
  expect(isHighlighted(blockB, "typescript")).toBe(true);

  // Exceeds the 500_000-char budget, so blockA is evicted while blockB and blockC stay cached.
  primeHighlightCache(blockC, "typescript", [[{ text: blockC[0]!, scope: null }]]);
  expect(isHighlighted(blockA, "typescript")).toBe(false);
  expect(isHighlighted(blockB, "typescript")).toBe(true);
  expect(isHighlighted(blockC, "typescript")).toBe(true);

  trimHighlightCache();
  expect(isHighlighted(blockC, "typescript")).toBe(false);
});

test("diffRows memoizes completed highlights on the parsed diff so LRU eviction never causes re-request loops", () => {
  let dispatched = 0;
  setHighlightDispatcher((lines, _language, deliver) => {
    dispatched++;
    deliver(lines.map((text) => [{ text, scope: "keyword" }]));
  });
  const parsed = parseUnifiedDiff(
    ["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -1 +1 @@", "-a", "+b", ""].join("\n"),
  );
  // First render dispatches highlights synchronously via the test dispatcher, second caches the completed diff rows.
  diffRows(parsed, "typescript");
  diffRows(parsed, "typescript");
  const afterComplete = dispatched;
  // Even after the central LRU cache is cleared, re-rendering the same parsed diff dispatches zero new requests.
  trimHighlightCache();
  diffRows(parsed, "typescript");
  expect(dispatched).toBe(afterComplete);
});
