import { expect, test } from "bun:test";
import { Deferred, Effect, Layer, type Scope } from "effect";
import type { Component } from "effect/ui";
import { TestClock } from "effect/testing";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { COMMENTABLE, LINE_NUMBER, LINE_SIGN } from "../../src/components/comment/lib/commentable";
import { GitDiffPanelNoDeps } from "../../src/components/git/GitDiffPanel";
import type { ChangesTarget } from "../../src/components/git/lib/GitDiffPanelModel";
import { type ChangesFixture, comparedFile } from "../../src/fixtures/changes";
import { branchFile, conflictedFile, gitFailureLayer, gitLayer, makeGitStatus } from "../../src/fixtures/git";
import { CommandError, ConfirmDiscardChanges, CopyText, ShowToast } from "../../src/services/Commands";
import {
  PutBackFiles,
  RefreshWorktreeGit,
  ReviewFile,
  WorktreeGitComparison,
  WorktreeGitStatus,
  WorktreeGitTurns,
} from "../../src/services/GitQueries";
import { nth } from "./lib/scene";

const path = "/Users/me/wt/feat";
const props: Component.Props<typeof GitDiffPanelNoDeps> = {
  path,
  connected: true,
  active: true,
  composer: "t1",
  atWork: false,
  target: null,
};

const app = comparedFile(branchFile("src/App.ts", "modified", 1, 1), {
  patch: [
    "diff --git a/src/App.ts b/src/App.ts",
    "--- a/src/App.ts",
    "+++ b/src/App.ts",
    "@@ -11,3 +11,3 @@ const start = () => {",
    " const keep = true;",
    "-const old = 1;",
    "+const now = 2;",
    " run();",
    "",
  ].join("\n"),
});
const notes = comparedFile(branchFile("docs/notes.md", "added", 1, 0), {
  patch: ["--- /dev/null", "+++ b/docs/notes.md", "@@ -0,0 +1 @@", "+hello", ""].join("\n"),
});
const logo = comparedFile({ ...branchFile("assets/logo.png", "modified", 0, 0), binary: true });

const button = (name: string | RegExp) => HtmlLocator.role("button", { name });
const tab = (name: string) => HtmlLocator.role("tab", { name });
const reviewed = (index: number) => nth(HtmlLocator.role("checkbox", { name: "Reviewed" }), index);
const text = (value: string) => Locator.text(value, { exact: false });

type Layers = Layer.Layer<any, never, any>;

const layersOf = (changes: ChangesFixture, ...others: ReadonlyArray<Layers>): Layers =>
  Layer.mergeAll(
    gitLayer({ status: makeGitStatus(path, { branch: "feat", baseBranch: "main" }), changes }),
    Layer.provideMerge(ShowToast.layer, Toaster.layer),
    // In place of those of `gitLayer`.
    ...others,
  );

type Play = HtmlPlay.HtmlPlay<any, any, any, any>;

/** Plays the panel with what answers it. */
const played = (
  layers: Layers,
  play: (play: Play) => Effect.Effect<void, any, Scope.Scope | TestHost.TestHost>,
  target: ChangesTarget | null = null,
  atWork = false,
): Promise<void> =>
  Effect.gen(function* () {
    yield* play(yield* HtmlPlay.make(GitDiffPanelNoDeps, { ...props, target, atWork }));
  }).pipe(
    Effect.scoped,
    Effect.provide(layers.pipe(Layer.provideMerge(TestHost.layer()))),
    (effect) => effect as Effect.Effect<void>,
    Effect.runPromise,
  );

/** What the headings and the lines of the list are, from its top. */
const headings = (play: Play): ReadonlyArray<string> =>
  play.root.all(Locator.inside(list, Locator.attr("aria-expanded"))).map((node) => Locator.textOf(node));
const lines = (play: Play): ReadonlyArray<ReadonlyArray<string | undefined>> =>
  play.root.all(Locator.attr(LINE_SIGN)).map(({ attrs }: Locator.Node) => {
    return [attrs?.[COMMENTABLE], attrs?.[LINE_NUMBER], attrs?.[LINE_SIGN]];
  });
const list = Locator.testId("diff-lines");

test("all changes are in one list, each file with its lines, and are reviewed file by file", async () => {
  await played(layersOf({ files: [app, notes, logo] }), (play) =>
    Effect.gen(function* () {
      yield* play.expect(tab("All")).toHaveAttribute("aria-selected", "true");
      expect(headings(play)).toEqual(["src/App.ts+1-1", "docs/notes.md+1Added", "assets/logo.png"]);
      // What a quote of the lines has beside their code
      expect(lines(play)).toEqual([
        ["src/App.ts", "11", " "],
        ["src/App.ts", "12", "-"],
        ["src/App.ts", "12", "+"],
        ["src/App.ts", "13", " "],
        ["docs/notes.md", "1", "+"],
      ]);
      yield* play.expect(text("Binary file diff cannot be shown")).toExist();
      yield* play.expect(Locator.text("0 / 3 reviewed")).toExist();
      yield* play.expect(Locator.text("3 files left to review")).toExist();

      // A reviewed file folds
      yield* play.click(reviewed(0));
      yield* play.expect(Locator.text("1 / 3 reviewed")).toExist();
      yield* play.expect(button(/App\.ts/)).toHaveAttribute("aria-expanded", "false");
      expect(lines(play)).toEqual([["docs/notes.md", "1", "+"]]);
      // It can still be looked at
      yield* play.click(button(/App\.ts/));
      expect(lines(play)).toHaveLength(5);

      yield* play.click(reviewed(1));
      yield* play.click(reviewed(2));
      yield* play.expect(Locator.text("All reviewed")).toExist();
      yield* play.click(reviewed(1));
      yield* play.expect(Locator.text("1 file left to review")).toExist();
      yield* play.expect(button(/notes\.md/)).toHaveAttribute("aria-expanded", "true");
    }),
  );
});

test("a file that changed after its review shows only what is new, until the user wants all of it", async () => {
  const since = comparedFile(branchFile("src/App.ts", "modified", 1, 0), {
    patch: ["--- a/src/App.ts", "+++ b/src/App.ts", "@@ -14,0 +15 @@", "+stop();", ""].join("\n"),
  });
  const reviews = [
    { path: "src/App.ts", changed: true },
    { path: "docs/notes.md", changed: false },
  ];
  await played(layersOf({ files: [app, notes], reviews, sinceReview: [since] }), (play) =>
    Effect.gen(function* () {
      yield* play.expect(Locator.text("1 / 2 reviewed")).toExist();
      expect(headings(play)).toEqual(["src/App.ts+1Changed since review", "docs/notes.md+1Added"]);
      expect(lines(play)).toEqual([["src/App.ts", "15", "+"]]);
      yield* play.click(button("Show all"));
      expect(lines(play)).toHaveLength(4);
      yield* play.click(button("Show changes since review"));
      expect(lines(play)).toHaveLength(1);

      yield* play.click(reviewed(0));
      yield* play.expect(Locator.text("All reviewed")).toExist();
      expect(headings(play)[0]).toBe("src/App.ts+1-1");
    }),
  );
});

test("a file that is too long to come with the others is read once it is opened", async () => {
  const asked: Array<unknown> = [];
  const lockfile = comparedFile(branchFile("bun.lock", "modified", 9000, 8000), { patch: null });
  const comparisons = WorktreeGitComparison.toLayer(({ from, to, files }) => {
    asked.push(files);
    const found = files === null ? [lockfile] : [{ ...app, path: "bun.lock", truncated: true }];
    return Effect.succeed({ from, to, files: found, totalFiles: 1, filesTruncated: false });
  });
  await played(layersOf({}, comparisons), (play) =>
    Effect.gen(function* () {
      yield* play.expect(button(/bun\.lock/)).toHaveAttribute("aria-expanded", "false");
      expect(asked).toEqual([null]);
      yield* play.click(button(/bun\.lock/));
      yield* play.expect(text("Diff is too large; showing only the beginning")).toExist();
      expect(asked).toEqual([null, [{ path: "bun.lock", origPath: null }]]);
      expect(lines(play)).toHaveLength(4);
    }),
  );
});

test("the lines that a diff leaves out are shown where they are", async () => {
  await played(layersOf({ files: [app] }), (play) =>
    Effect.gen(function* () {
      yield* play.click(button("Show 10 unchanged lines · const start = () => {"));
      yield* play.expect(button(/unchanged/)).toBeAbsent();
      expect(lines(play).slice(9, 13)).toEqual([
        ["src/App.ts", "10", " "],
        ["src/App.ts", "11", " "],
        ["src/App.ts", "12", "-"],
        ["src/App.ts", "12", "+"],
      ]);
    }),
  );
});

test("the turns are listed with the last one open at its first file", async () => {
  const turns = [
    { title: "Sort the files", agoMinutes: 5, files: [app, notes] },
    { between: true as const, files: [logo] },
    { gitAction: "commit" as const, agoMinutes: 60, files: [notes] },
    { agoMinutes: 90, files: [app, notes] },
  ];
  await played(layersOf({ turns }), (play) =>
    Effect.gen(function* () {
      yield* play.click(tab("Turns"));
      expect(headings(play)).toEqual([
        expect.stringMatching(/^Sort the files.*2 files$/),
        "src/App.ts+1-1",
        "docs/notes.md+1Added",
        "Changes outside turns1 file",
        expect.stringMatching(/^Commit.*1 file$/),
        expect.stringMatching(/^Continued automatically.*2 files$/),
      ]);
      expect(lines(play).map(([file]) => file)).toEqual(Array.from({ length: 4 }, () => "src/App.ts"));
      // There is nothing to review in a turn
      yield* play.expect(reviewed(0)).toBeAbsent();

      // The only file of a turn is open too
      yield* play.click(button(/^Commit/));
      expect(lines(play).at(-1)).toEqual(["docs/notes.md", "1", "+"]);
      yield* play.click(button(/^Commit/));
      expect(lines(play)).toHaveLength(4);

      yield* play.click(button("Expand all"));
      expect(headings(play)).toHaveLength(4 + 6);
      yield* play.click(button("Collapse all"));
      expect(headings(play)).toHaveLength(4);
      yield* play.expect(button("Expand all")).toExist();
    }),
  );
});

/** A file that the user opens from the thread, where the panel goes for it, and where it has gone. */
const target: ChangesTarget = { threadId: "thread-1", turnId: "turn-1", file: "docs/notes.md", count: 1 };
const goTo = (play: Play, next: ChangesTarget) => {
  play.root.setProps({ ...props, target: next });
  return TestHost.settle;
};
const scrolledTo = (play: Play) => play.root.model().scrollTo?.target;
const notesRow = { _tag: "Key", key: "file|turn:thread-1:turn-1|docs/notes.md", offset: -48 };

test("the panel goes to a turn's file that is opened from the thread, and again after the user has moved on", async () => {
  const turns = [
    { title: "Sort the files", agoMinutes: 5, files: [app, notes] },
    { title: "Write it down", agoMinutes: 60, files: [logo, notes] },
  ];
  const openFilesOf = (play: Play) => [...new Set(lines(play).map(([file]) => file))];
  await played(layersOf({ files: [app], turns }), (play) =>
    Effect.gen(function* () {
      yield* play.expect(tab("All")).toHaveAttribute("aria-selected", "true");
      yield* goTo(play, target);
      yield* play.expect(tab("Turns")).toHaveAttribute("aria-selected", "true");
      // Only the file that is meant is open in its turn, and the last turn is as it would be without it
      expect(openFilesOf(play)).toEqual(["src/App.ts", "docs/notes.md"]);
      expect(headings(play)).toHaveLength(2 + 4);
      expect(scrolledTo(play)).toMatchObject(notesRow);
      expect(play.root.model().target).toBeNull();

      yield* play.click(nth(button(/^docs\/notes\.md/), 1));
      yield* play.click(tab("All"));
      yield* goTo(play, { ...target, count: 2 });
      expect(openFilesOf(play)).toContain("docs/notes.md");
      expect(scrolledTo(play)).toMatchObject(notesRow);

      // A file that the turn doesn't have brings its heading, and a turn that is not listed nothing
      yield* goTo(play, { ...target, file: "gone.ts", count: 3 });
      expect(scrolledTo(play)).toMatchObject({ key: "section|turn:thread-1:turn-1" });
      yield* goTo(play, { ...target, turnId: "turn-9", count: 4 });
      expect(scrolledTo(play)).toMatchObject({ key: "section|turn:thread-1:turn-1" });
      expect(play.root.model().target).toBeNull();
    }),
  );
});

test("a panel that is opened for a whole turn begins at its heading", async () => {
  const turns = [
    { agoMinutes: 5, files: [app] },
    { agoMinutes: 60, files: [logo, notes] },
  ];
  await played(
    layersOf({ files: [app], turns }),
    (play) =>
      Effect.gen(function* () {
        yield* play.expect(tab("Turns")).toHaveAttribute("aria-selected", "true");
        expect(scrolledTo(play)).toMatchObject({ key: "section|turn:thread-1:turn-1" });
        expect(headings(play)).toHaveLength(2 + 3);
      }),
    { ...target, file: null },
  );
});

/** A panel that has read a turn before its last file changed, and that is told of that file only once `compared` is. */
const behind = (
  play: (play: Play, compared: typeof TestHost.settle) => Effect.Effect<void, any, Scope.Scope | TestHost.TestHost>,
) => {
  const [from, early, late] = ["a", "b", "c"].map((digit) => digit.repeat(40)) as [string, string, string];
  const compared = Deferred.makeUnsafe<void>();
  let to = early;
  const turn = { threadId: "thread-1", turnId: "turn-1", startedAt: "2026-07-01T00:00:00.000Z", running: false };
  const totals = { files: 1, additions: 1, deletions: 1 };
  const reads = Layer.mergeAll(
    RefreshWorktreeGit.layer,
    WorktreeGitTurns.toLayer(() =>
      Effect.sync(() => ({
        turns: [{ _tag: "Turn" as const, ...turn, ...totals, from, to, title: null, gitAction: null }],
        truncated: false,
      })),
    ),
    WorktreeGitComparison.toLayer((span) => {
      const files = span.to === late ? [app, notes] : [app];
      const answer = { from: span.from, to: span.to, files, totalFiles: files.length, filesTruncated: false };
      return span.to === late ? Effect.as(Deferred.await(compared), answer) : Effect.succeed(answer);
    }),
  );
  return played(layersOf({}, reads), (panel) =>
    Effect.gen(function* () {
      yield* panel.click(tab("Turns"));
      expect(headings(panel)).toHaveLength(2);
      to = late;
      yield* panel.click(button("Refresh"));
      yield* goTo(panel, target);
      yield* play(panel, Effect.andThen(Deferred.succeed(compared, undefined), TestHost.settle));
    }),
  );
};

test("a file that a turn has only just changed is waited for", () =>
  behind((play, compared) =>
    Effect.gen(function* () {
      expect(play.root.model().target).toMatchObject({ file: "docs/notes.md" });
      yield* compared;
      expect(scrolledTo(play)).toMatchObject(notesRow);
      expect(play.root.model().target).toBeNull();
    }),
  ));

test("a user who goes elsewhere while a file is waited for is not taken back to it", () =>
  behind((play, compared) =>
    Effect.gen(function* () {
      yield* play.click(button(/App\.ts/));
      const before = scrolledTo(play);
      yield* compared;
      expect(headings(play)).toHaveLength(3);
      expect(scrolledTo(play)).toEqual(before);
    }),
  ));

test("the commits are listed below what is not committed, down to where the branch begins", async () => {
  const commits = [{ subject: "feat: sort the files", agoMinutes: 70, files: [app, notes] }];
  await played(layersOf({ uncommitted: [notes, logo], commits }), (play) =>
    Effect.gen(function* () {
      yield* play.click(tab("Commits"));
      expect(headings(play)).toEqual([
        "Uncommitted2 files",
        "docs/notes.md+1Added",
        "assets/logo.png",
        expect.stringMatching(/^feat: sort the files[0-9a-f]{7} · .*2 files$/),
      ]);
      expect(lines(play)).toEqual([["docs/notes.md", "1", "+"]]);
      yield* play.expect(text("Branched from main here")).toExist();
    }),
  );
  // A repository's own folder has only what is not pushed yet
  await played(layersOf({ baseBranch: null, commits }), (play) =>
    Effect.gen(function* () {
      yield* play.click(tab("Commits"));
      yield* play.expect(button(/^Uncommitted/)).toBeAbsent();
      yield* play.expect(text("Earlier commits are pushed to origin")).toExist();
    }),
  );
});

test("each view says so when there is nothing in it, and all of them when git fails", async () => {
  const heading = (name: string) => HtmlLocator.role("heading", { name });
  await played(layersOf({}), (play) =>
    Effect.gen(function* () {
      yield* play.expect(heading("No changes")).toExist();
      yield* play.expect(text("Changes since branching from main are listed here.")).toExist();
      yield* play.click(tab("Turns"));
      yield* play.expect(heading("No turns with changes")).toExist();
      yield* play.click(tab("Commits"));
      yield* play.expect(heading("No commits yet")).toExist();
    }),
  );
  await played(layersOf({ baseBranch: null }), (play) =>
    Effect.gen(function* () {
      yield* play.expect(text("Uncommitted changes are listed here.")).toExist();
      yield* play.click(tab("Commits"));
      yield* play.expect(heading("No changes")).toExist();
      yield* play.expect(text("commits that are not pushed yet are listed here.")).toExist();
    }),
  );
  const failing = Layer.mergeAll(gitFailureLayer("git failed"), Layer.provideMerge(ShowToast.layer, Toaster.layer));
  await played(failing, (play) =>
    Effect.gen(function* () {
      for (const name of ["All", "Turns", "Commits"]) {
        yield* play.click(tab(name));
        yield* play.expect(HtmlLocator.role("alert")).toHaveText(/Could not load diff.*git failed/);
        yield* play.expect(button("Retry")).toExist();
      }
    }),
  );
});

test("refreshing compares again only what git failed to compare", async () => {
  const asked: Array<string> = [];
  const comparisons = WorktreeGitComparison.toLayer(({ from, to }) =>
    Effect.suspend(() => {
      asked.push(from);
      // All changes, the first turn, and then the one that fails.
      return asked.length === 3
        ? Effect.fail(new CommandError({ message: "git failed" }))
        : Effect.succeed({ from, to, files: [app], totalFiles: 1, filesTruncated: false });
    }),
  );
  const turns = [
    { title: "Sort the files", agoMinutes: 5, files: [app] },
    { title: "Start", agoMinutes: 60, files: [app] },
  ];
  await played(layersOf({ turns }, comparisons), (play) =>
    Effect.gen(function* () {
      yield* play.click(tab("Turns"));
      yield* play.click(button("Expand all"));
      yield* play.expect(text("git failed")).toExist();
      yield* play.click(button("Refresh"));
      yield* play.expect(text("git failed")).toBeAbsent();
      expect(asked).toEqual([asked[0]!, asked[1]!, asked[2]!, asked[2]!]);
    }),
  );
});

test("a file with conflicts is marked among all changes, and in what is not committed", async () => {
  const status = { ...makeGitStatus(path, { baseBranch: "main" }), files: [conflictedFile("src/App.ts")] };
  const commits = [{ subject: "feat: start", agoMinutes: 70, files: [app] }];
  const layers = Layer.mergeAll(
    gitLayer({ status, changes: { files: [app], uncommitted: [app], commits } }),
    Layer.provideMerge(ShowToast.layer, Toaster.layer),
  );
  await played(layers, (play) =>
    Effect.gen(function* () {
      expect(headings(play)).toEqual(["src/App.ts+1-1Conflicted"]);
      yield* play.click(tab("Commits"));
      yield* play.click(button(/^feat: start/));
      expect(headings(play).filter((name) => name.startsWith("src/App.ts"))).toEqual([
        "src/App.ts+1-1Conflicted",
        "src/App.ts+1-1",
      ]);
    }),
  );
});

test("what is copied is told, and what can't be copied or saved", async () => {
  const told: Array<{ readonly title: string; readonly description?: string | undefined }> = [];
  const toasts = ShowToast.toLayer(({ title, description }) =>
    Effect.sync(() => void told.push({ title, description })),
  );
  await played(layersOf({ files: [app] }, toasts), (play) => play.click(button("Copy file path")));
  expect(told).toEqual([{ title: "Copied path", description: "src/App.ts" }]);

  told.length = 0;
  const failure = Effect.fail(new CommandError({ message: "Not now" }));
  const failing = Layer.mergeAll(
    toasts,
    CopyText.toLayer(() => failure),
    ReviewFile.toLayer(() => failure),
  );
  await played(layersOf({ files: [app] }, failing), (play) =>
    Effect.gen(function* () {
      yield* play.click(button("Copy file path"));
      yield* play.click(reviewed(0));
      yield* play.expect(Locator.text("0 / 1 reviewed")).toExist();
    }),
  );
  expect(told).toEqual([
    { title: "Not now", description: undefined },
    { title: "Could not save review state", description: "Not now" },
  ]);
});

const undo = (index = 0) => nth(button("Undo"), index);
const discard = (index = 0, label: RegExp = /^Discard changes \(/) => nth(button(label), index);
const discarded = (play: Play) => play.root.all(Locator.text("Discarded")).length;

test("a file whose changes are thrown away stays in its place, to have them again there", async () => {
  await played(layersOf({ files: [logo, notes, app] }), (play) =>
    Effect.gen(function* () {
      const label = "Discard changes (back to where it branched from main)";
      yield* play.expect(discard(0)).toHaveAttribute("aria-label", label);
      yield* play.click(discard(1));
      yield* play.expect(Locator.text("2 files left to review")).toExist();
      yield* play.expect(Locator.text("0 / 2 reviewed")).toExist();
      expect(headings(play)).toEqual(["assets/logo.png", "src/App.ts+1-1"]);
      expect(discarded(play)).toBe(1);
      expect(lines(play).map(([file]) => file)).not.toContain("docs/notes.md");

      // With all of them gone, all can still be had again
      yield* play.click(discard(1));
      yield* play.click(discard(0));
      yield* play.expect(text("left to review")).toBeAbsent();
      expect(discarded(play)).toBe(3);

      // As it was, between the others, and open again
      yield* play.click(undo(1));
      yield* play.expect(Locator.text("1 file left to review")).toExist();
      expect(headings(play)).toEqual(["docs/notes.md+1Added"]);
      expect(lines(play)).toEqual([["docs/notes.md", "1", "+"]]);
      expect(discarded(play)).toBe(2);
    }),
  );
});

test("what is not committed is thrown away at once after a question, and is there again in one press", async () => {
  const fixture = { uncommitted: [notes, app], commits: [{ subject: "feat: logo", agoMinutes: 5, files: [logo] }] };
  await played(layersOf(fixture), (play) =>
    Effect.gen(function* () {
      yield* play.click(tab("Commits"));
      yield* play.expect(discard(0)).toHaveAttribute("aria-label", "Discard changes (back to the last commit)");
      yield* play.click(button("Discard all"));
      yield* play.expect(button("Undo all")).toExist();
      expect(headings(play)).toEqual(["Uncommitted0 files", expect.stringContaining("feat: logo")]);
      expect(discarded(play)).toBe(2);

      // One of them alone first
      yield* play.click(undo(1));
      yield* play.expect(button("Undo all")).toBeAbsent();
      expect(discarded(play)).toBe(1);
      yield* play.click(button("Discard all"));
      yield* play.expect(button("Undo all")).toExist();
      yield* play.click(button("Undo all"));
      yield* play.expect(Locator.text("Uncommitted")).toExist();
      yield* play.expect(text("2 files")).toExist();
      expect(discarded(play)).toBe(0);
      // Nothing of a commit can be thrown away
      yield* play.click(button(/feat: logo/));
      yield* play.expect(button(/logo\.png/)).toExist();
      expect(play.root.all(button(/^Discard changes \(/))).toHaveLength(2);
    }),
  );
});

test("nothing can be thrown away until it is known which files have conflicts", async () => {
  const unread = WorktreeGitStatus.toLayer(() => Effect.never);
  await played(layersOf({ files: [app], uncommitted: [app] }, unread), (play) =>
    Effect.gen(function* () {
      expect(headings(play)).toHaveLength(1);
      yield* play.expect(button(/^Discard/)).toBeAbsent();
      yield* play.click(tab("Commits"));
      yield* play.expect(text("1 file")).toExist();
      yield* play.expect(button(/^Discard/)).toBeAbsent();
    }),
  );
});

test("nothing is thrown away without the user's consent", async () => {
  await played(
    layersOf(
      { uncommitted: [notes, app] },
      ConfirmDiscardChanges.toLayer(() => Effect.succeed(false)),
    ),
    (play) =>
      Effect.gen(function* () {
        yield* play.click(tab("Commits"));
        yield* play.click(button("Discard all"));
        yield* play.expect(text("2 files")).toExist();
        expect(discarded(play)).toBe(0);
      }),
  );
});

const twoChanges = comparedFile(branchFile("src/App.ts", "modified", 2, 1), {
  patch: [
    "--- a/src/App.ts",
    "+++ b/src/App.ts",
    "@@ -11,5 +11,6 @@ const start = () => {",
    " const keep = true;",
    "-const old = 1;",
    "+const now = 2;",
    " run();",
    "+stop();",
    " const also = true;",
    " done();",
    "",
  ].join("\n"),
});

test("one change in a file is thrown away alone, and is there again where it was", async () => {
  await played(layersOf({ files: [twoChanges] }), (play) =>
    Effect.gen(function* () {
      const change = (index: number) => nth(button("Discard this change"), index);
      yield* play.click(change(0));
      yield* play.expect(text("This change was discarded")).toExist();
      expect(lines(play)).toEqual([
        ["src/App.ts", "11", " "],
        ["src/App.ts", "12", " "],
        ["src/App.ts", "13", " "],
        ["src/App.ts", "14", "+"],
        ["src/App.ts", "15", " "],
        ["src/App.ts", "16", " "],
      ]);
      // It stands after the line that is there again
      const rows = play.root.all(Locator.inside(list, Locator.attr(LINE_SIGN))).length;
      expect(rows).toBe(6);
      yield* play.expect(text("1 file left to review")).toExist();

      // With the other one the file has no change left
      yield* play.click(change(0));
      yield* play.expect(Locator.text("Discarded")).toExist();
      expect(headings(play)).toEqual([]);
      yield* play.click(undo());
      yield* play.expect(text("This change was discarded")).toExist();
      yield* play.click(undo());
      yield* play.expect(text("This change was discarded")).toBeAbsent();
      expect(headings(play)).toEqual(["src/App.ts+2-1"]);
      expect(lines(play)).toHaveLength(7);
    }),
  );
});

test("a change that is there again is not told of any more, also where the user was elsewhere meanwhile", async () => {
  const layers = layersOf({ files: [twoChanges], latency: "1 second" }, TestClock.layer());
  await played(layers, (play) =>
    Effect.gen(function* () {
      const read = Effect.repeat(TestClock.adjust("1 second"), { times: 4 });
      yield* read;
      yield* play.click(nth(button("Discard this change"), 0));
      yield* read;
      yield* play.expect(text("This change was discarded")).toExist();
      yield* play.click(undo());
      yield* play.click(tab("Commits"));
      yield* read;
      yield* play.click(tab("All"));
      yield* read;
      expect(lines(play)).toHaveLength(7);
      yield* play.expect(text("This change was discarded")).toBeAbsent();
      expect(play.root.model().discards).toEqual([]);
    }),
  );
});

test("only what is new since the review is thrown away, where only that is shown", async () => {
  const since = comparedFile(branchFile("src/App.ts", "modified", 1, 0), {
    patch: ["--- a/src/App.ts", "+++ b/src/App.ts", "@@ -14,0 +15 @@", "+stop();", ""].join("\n"),
  });
  const reviews = [{ path: "src/App.ts", changed: true }];
  await played(layersOf({ files: [app], reviews, sinceReview: [since] }), (play) =>
    Effect.gen(function* () {
      yield* play.click(button("Discard changes since review"));
      yield* play.expect(Locator.text("All reviewed")).toExist();
      expect(headings(play)).toEqual(["src/App.ts+1-1"]);
      expect(discarded(play)).toBe(1);
      yield* play.click(undo());
      yield* play.expect(text("Changed since review")).toExist();
      expect(discarded(play)).toBe(0);
      expect(play.root.model().discards).toEqual([]);
    }),
  );
});

test("one of the changes since the review is thrown away alone, and is there again", async () => {
  const reviews = [{ path: "src/App.ts", changed: true }];
  await played(layersOf({ files: [twoChanges], reviews, sinceReview: [twoChanges] }), (play) =>
    Effect.gen(function* () {
      yield* play.click(nth(button("Discard this change"), 0));
      yield* play.expect(text("This change was discarded")).toExist();
      yield* play.expect(text("Changed since review")).toExist();
      expect(lines(play)).toHaveLength(6);
      yield* play.click(undo());
      yield* play.expect(text("This change was discarded")).toBeAbsent();
      expect(lines(play)).toHaveLength(7);
      expect(play.root.model().discards).toEqual([]);
    }),
  );
});

test("while the agent works nothing can be thrown away", async () => {
  await played(
    layersOf({ files: [notes, app], uncommitted: [notes, app] }),
    (play) =>
      Effect.gen(function* () {
        yield* play.expect(discard()).toHaveAttribute("aria-disabled", "true");
        yield* play.expect(button("Discard this change")).toBeAbsent();
        yield* play.click(tab("Commits"));
        yield* play.expect(text("2 files")).toExist();
        yield* play.expect(button("Discard all")).toBeAbsent();
      }),
    null,
    true,
  );
});

test("what can't be thrown away or taken back stays as it was, and the user is told why", async () => {
  const told: Array<{ readonly title: string; readonly description?: string | undefined }> = [];
  const toasts = ShowToast.toLayer(({ title, description }) =>
    Effect.sync(() => void told.push({ title, description })),
  );
  const message = "The same lines have changed";
  const refused = Effect.fail(new CommandError({ message }));
  await played(
    layersOf(
      { files: [notes, app] },
      toasts,
      PutBackFiles.toLayer(() => refused),
    ),
    (play) =>
      Effect.gen(function* () {
        yield* play.click(discard());
        yield* play.expect(Locator.text("2 files left to review")).toExist();
        expect(headings(play)).toHaveLength(2);
        expect(discarded(play)).toBe(0);
      }),
  );
  let requests = 0;
  const onlyOnce = PutBackFiles.toLayer(() =>
    requests++ === 0 ? Effect.succeed({ from: "before", to: "after" }) : refused,
  );
  await played(layersOf({ files: [notes, app] }, toasts, onlyOnce), (play) =>
    Effect.gen(function* () {
      yield* play.click(discard());
      yield* play.expect(Locator.text("Discarded")).toExist();
      yield* play.click(undo());
      // To try again
      yield* play.expect(undo()).toExist();
      expect(requests).toBe(2);
    }),
  );
  expect(told).toEqual([
    { title: "Could not discard the changes", description: message },
    { title: "Could not undo", description: message },
  ]);
});
