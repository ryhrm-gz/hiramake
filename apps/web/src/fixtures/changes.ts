/**
 * Fixtures of what changed in a worktree, turn by turn and commit by commit, and a fake Layer that answers from them.
 */
import type { GitBranchFile, GitComparedFile, GitReview, GitSpan, GitTurn } from "@hiramake/protocol";
import { DateTime, Duration, Effect, Layer } from "effect";
import type { CommandError } from "../services/Commands";
import {
  RetryComparisons,
  ReviewFile,
  WorktreeGitChanges,
  WorktreeGitCommits,
  WorktreeGitComparison,
  WorktreeGitTurns,
  WorktreePastFile,
} from "../services/GitQueries";

/** An id as git's, which tells the moments of a fixture apart. */
const oid = (name: string): string =>
  Array.from(name, (character) => character.codePointAt(0)!.toString(16))
    .join("")
    .padEnd(40, "0")
    .slice(0, 40);

/** A patch of one hunk far down in the file, below lines that are left out. */
const samplePatch = (file: string): string =>
  [
    `diff --git a/${file} b/${file}`,
    "index 3b18e51..a9c4d2f 100644",
    `--- a/${file}`,
    `+++ b/${file}`,
    "@@ -24,8 +24,11 @@ export const rows = (files: ReadonlyArray<string>) => {",
    "   const shown = files.filter((file) => !hidden.has(file));",
    "   // A folder with nothing but one folder in it shares its row.",
    "   const byFolder = Map.groupBy(shown, folderOf);",
    "-  return [...byFolder].map(([folder, files]) => ({ folder, files }));",
    "+  const sorted = [...byFolder].sort(([a], [b]) => collator.compare(a, b));",
    "+  return sorted.map(([folder, files]) => ({",
    "+    folder,",
    "+    files: files.toSorted(collator.compare),",
    "+  }));",
    " };",
    " ",
    ' const collator = new Intl.Collator("en", { numeric: true });',
    " ",
    "@@ -61,5 +64,5 @@ export const label = (name: string) => {",
    '   const parts = name.split("/");',
    "   if (parts.length < 2) return name;",
    '-  return parts.slice(-2).join("/");',
    '+  return parts.slice(-2).join(" / ");',
    " };",
    " ",
    "",
  ].join("\n");

/** What the lines that `samplePatch` leaves out are. */
const pastContent = Array.from({ length: 80 }, (_, i) => `const before${i + 1} = "${"·".repeat(i % 24)}";`).join("\n");

/** A patch of `lines` added lines, to see how the panel scrolls. */
export const longPatch = (file: string, lines: number): string =>
  [
    `diff --git a/${file} b/${file}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${file}`,
    `@@ -0,0 +1,${lines} @@`,
    ...Array.from({ length: lines }, (_, i) => `+export const value${i} = ${i} // ${"x".repeat(i % 120)}`),
    "",
  ].join("\n");

const removedPatch = (file: string, lines: number): string =>
  longPatch(file, lines)
    .replace("new file mode", "deleted file mode")
    .replace(/@@ .* @@/, `@@ -1,${lines} +0,0 @@`)
    .replace(/^\+(?=export)/gm, "-");

const patchOf = ({ path, kind, binary, additions, deletions }: GitBranchFile): string => {
  if (binary) return `Binary files a/${path} and b/${path} differ\n`;
  if (kind === "added" || kind === "untracked") return longPatch(path, additions ?? 0);
  if (kind === "deleted") return removedPatch(path, deletions ?? 0);
  if (additions === 0 && deletions === 0) return "";
  return samplePatch(path);
};

/** The file with its diff, which is made up unless given. */
export const comparedFile = (file: GitBranchFile, overrides: Partial<GitComparedFile> = {}): GitComparedFile => ({
  ...file,
  patch: patchOf(file),
  truncated: false,
  ...overrides,
});

type Files = ReadonlyArray<GitComparedFile>;

export interface ChangesFixture {
  /** All since the branch left the base branch. */
  readonly files?: Files;
  /** Shows as if there were more files than those. */
  readonly totalFiles?: number;
  /** Null for a repository's own folder. */
  readonly baseBranch?: string | null;
  readonly reviews?: ReadonlyArray<GitReview>;
  /** What changed since the review in the files that did. */
  readonly sinceReview?: Files;
  /** The newest first, each `turn-<index>`. What was between two turns has no title. */
  readonly turns?: ReadonlyArray<
    | (Partial<Pick<GitTurn, "threadId" | "title" | "gitAction" | "running">> & {
        readonly agoMinutes: number;
        readonly files: Files;
      })
    | { readonly between: true; readonly files: Files }
  >;
  readonly uncommitted?: Files;
  readonly commits?: ReadonlyArray<{ readonly subject: string; readonly agoMinutes: number; readonly files: Files }>;
  readonly latency?: Duration.Input;
}

const totalsOf = (span: GitSpan, files: Files) => ({
  ...span,
  files: files.length,
  additions: files.reduce((sum, file) => sum + (file.additions ?? 0), 0),
  deletions: files.reduce((sum, file) => sum + (file.deletions ?? 0), 0),
});

const ago = (minutes: number): string => DateTime.formatIso(DateTime.subtract(DateTime.nowUnsafe(), { minutes }));

/** Queries of the changes that answer from the fixture, and keep what is reviewed while they are there. */
export const changesLayer = (fixture: ChangesFixture = {}) => {
  const delay = fixture.latency ?? Duration.zero;
  const { baseBranch = "main" } = fixture;
  const compared = new Map<string, Files>();
  const span = (name: string, files: Files): GitSpan => {
    const between = { from: oid(`${name}<`), to: oid(`${name}>`) };
    compared.set(`${between.from}..${between.to}`, files);
    return between;
  };
  const all = span("all", fixture.files ?? []);
  const reviewed = oid("reviewed");
  compared.set(`${reviewed}..${all.to}`, fixture.sinceReview ?? []);
  const turns = (fixture.turns ?? []).map((turn, index) => {
    const totals = totalsOf(span(`t${index}`, turn.files), turn.files);
    return "between" in turn
      ? { ...totals, _tag: "Between" as const }
      : {
          ...totals,
          _tag: "Turn" as const,
          threadId: turn.threadId ?? "thread-1",
          turnId: `turn-${index}`,
          startedAt: ago(turn.agoMinutes),
          running: turn.running ?? false,
          title: turn.title ?? null,
          gitAction: turn.gitAction ?? null,
        };
  });
  const uncommitted = fixture.uncommitted ?? [];
  const commits = {
    baseBranch,
    remote: baseBranch === null ? "origin" : null,
    uncommitted: totalsOf(span("uncommitted", uncommitted), uncommitted),
    commits: (fixture.commits ?? []).map(({ subject, agoMinutes, files }, index) => {
      const between = span(`c${index}`, files);
      return { ...totalsOf(between, files), oid: between.to, subject, at: ago(agoMinutes) };
    }),
    truncated: false,
  };
  let reviews = fixture.reviews ?? [];
  return Layer.mergeAll(
    RetryComparisons.layer,
    WorktreeGitChanges.toLayer(() =>
      Effect.sync(() => ({ ...all, baseBranch, reviews, reviewed })).pipe(Effect.delay(delay)),
    ),
    WorktreeGitTurns.toLayer(() => Effect.succeed({ turns, truncated: false }).pipe(Effect.delay(delay))),
    WorktreeGitCommits.toLayer(() => Effect.succeed(commits).pipe(Effect.delay(delay))),
    WorktreeGitComparison.toLayer(({ from, to, files: asked }) => {
      const files = compared.get(`${from}..${to}`) ?? [];
      const found =
        asked === null
          ? files
          : files
              .filter(({ path }) => asked.some((file) => file.path === path))
              .map((file) => ({ ...file, patch: file.patch ?? patchOf(file) }));
      const totalFiles = asked === null ? (fixture.totalFiles ?? files.length) : found.length;
      return Effect.succeed({ from, to, files: found, totalFiles, filesTruncated: totalFiles > found.length }).pipe(
        Effect.delay(delay),
      );
    }),
    WorktreePastFile.toLayer(({ file }) =>
      Effect.succeed({ file, content: pastContent, binary: false, truncated: false, image: null }).pipe(
        Effect.delay(delay),
      ),
    ),
    ReviewFile.toLayer(({ file, reviewed }) =>
      Effect.sync(() => {
        const others = reviews.filter(({ path }) => path !== file);
        reviews = reviewed ? [...others, { path: file, changed: false }] : others;
      }),
    ),
  );
};

/** Queries of the changes that all do the same: they never answer, or fail. */
export const changesAnswerLayer = (answer: Effect.Effect<never, CommandError>) =>
  Layer.mergeAll(
    RetryComparisons.layer,
    WorktreeGitChanges.toLayer(() => answer),
    WorktreeGitTurns.toLayer(() => answer),
    WorktreeGitCommits.toLayer(() => answer),
    WorktreeGitComparison.toLayer(() => answer),
    WorktreePastFile.toLayer(() => answer),
    ReviewFile.toLayer(() => answer),
  );
