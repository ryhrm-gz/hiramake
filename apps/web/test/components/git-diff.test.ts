import { expect, test } from "bun:test";
import { Effect, Layer, type Scope } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { COMMENTABLE, LINE_NUMBER, LINE_SIGN } from "../../src/components/comment/lib/commentable";
import { GitDiffPanelNoDeps } from "../../src/components/git/GitDiffPanel";
import { type ChangesFixture, comparedFile } from "../../src/fixtures/changes";
import { branchFile, conflictedFile, gitFailureLayer, gitLayer, makeGitStatus } from "../../src/fixtures/git";
import { CommandError, CopyText, ShowToast } from "../../src/services/Commands";
import { ReviewFile, WorktreeGitComparison } from "../../src/services/GitQueries";
import { nth } from "./lib/scene";

const path = "/Users/me/wt/feat";
const props = { path, connected: true, active: true, composer: "t1" };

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
const played = (layers: Layers, play: (play: Play) => Effect.Effect<void, any, Scope.Scope>): Promise<void> =>
  Effect.gen(function* () {
    yield* play(yield* HtmlPlay.make(GitDiffPanelNoDeps, props));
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
