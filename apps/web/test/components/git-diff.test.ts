import { expect, test } from "bun:test";
import type { GitFileDiff } from "@hiramake/protocol";
import { Effect, Layer } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { Case, Locator, TestHost } from "effect/ui/testing";
import { CommandError, CopyText, ShowToast } from "../../src/services/Commands";
import { DiffFileList, DiffFileListEvents } from "../../src/components/git/DiffFileList";
import { COMMENTABLE, LINE_NUMBER, LINE_SIGN } from "../../src/components/comment/lib/commentable";
import { DiffBodyView } from "../../src/components/git/DiffView";
import { GitDiffPanelNoDeps } from "../../src/components/git/GitDiffPanel";
import { uncommittedGroups } from "../../src/components/git/lib/diffEntries";
import {
  RefreshWorktreeGit,
  ThreadTurnChanges,
  WorktreeGitBranchChanges,
  WorktreeGitDiff,
  WorktreeGitStatus,
} from "../../src/services/GitQueries";
import { GitDiffPanelMessage } from "../../src/components/git/lib/GitDiffPanelModel";
import { SelectMenu } from "../../src/components/kit/SelectMenu";
import { binaryFile, branchFile, makeGitStatus, stagedFile, untrackedFile } from "../../src/fixtures/git";
import { childProps, hasChild, pick, selectValues, selectedValue } from "./lib/scene";

const stagedPatch = [
  "diff --git a/src/staged.ts b/src/staged.ts",
  "--- a/src/staged.ts",
  "+++ b/src/staged.ts",
  "@@ -1,2 +1,3 @@",
  " const keep = true",
  "-const oldVal = 1",
  "+const newVal = 2",
  "+const extra = 3",
  "",
].join("\n");

test("DiffFileList renders Staged/Changes groups, aria-current, emits SelectedFile on click, and filters files", () => {
  const files = [stagedFile("src/staged.ts", "modified", 2, 1), untrackedFile("docs/notes.md", 1)];

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(DiffFileList, {
      groups: uncommittedGroups(files),
      selectedFile: "src/staged.ts",
      selectedScope: "staged",
    });
    s.expect(Locator.text("ステージ済み 1 件"))
      .toExist()
      .expect(Locator.text("変更 1 件"))
      .toExist()
      .expect(HtmlLocator.role("button", { name: /staged\.ts/ }))
      .toHaveAttribute("aria-current", "true")
      .click(HtmlLocator.role("button", { name: /notes\.md/ }))
      .emitted(DiffFileListEvents.SelectedFile({ file: "docs/notes.md", scope: "untracked" }))
      // A closed folder hides its files, until a filter looks for them
      .click(HtmlLocator.role("button", { name: /^docs/ }))
      .expect(HtmlLocator.role("button", { name: /notes\.md/ }))
      .toBeAbsent();

    const filterBox = HtmlLocator.role("searchbox", { name: "変更ファイルを絞り込み" });
    s.type(filterBox, "notes")
      .expect(HtmlLocator.role("button", { name: /notes\.md/ }))
      .toExist()
      .expect(HtmlLocator.role("button", { name: /staged\.ts/ }))
      .toBeAbsent()
      .type(filterBox, "nonexistent")
      .expect(Locator.text("一致するファイルがありません"))
      .toExist()
      // A folder pressed under a filter, which has them all open, is as it was afterwards
      .type(filterBox, "staged")
      .click(HtmlLocator.role("button", { name: /^src/ }))
      .type(filterBox, "")
      .expect(HtmlLocator.role("button", { name: /staged\.ts/ }))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("DiffBodyView renders parsed diff lines, binary state, and zero-hunk headers", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(DiffBodyView, {
      file: "src/staged.ts",
      patch: stagedPatch,
      binary: false,
    });
    s.expect(Locator.testId("diff-lines"))
      .toHaveAttribute(COMMENTABLE, "src/staged.ts")
      .expect(Locator.text("const newVal = 2"))
      .toExist();
    // What a quote of the lines has beside their code
    const lines = s.all(Locator.attr(LINE_SIGN)).map(({ attrs }) => [attrs?.[LINE_SIGN], attrs?.[LINE_NUMBER]]);
    expect(lines).toEqual([
      [" ", "1"],
      ["-", "2"],
      ["+", "2"],
      ["+", "3"],
    ]);
    s.props({
      file: "assets/logo.png",
      patch: "Binary files a/assets/logo.png and b/assets/logo.png differ\n",
      binary: true,
    })
      .expect(HtmlLocator.role("heading", { name: "バイナリファイルが変更されています" }))
      .toExist()
      .props({
        file: "script.sh",
        patch: ["diff --git a/script.sh b/script.sh", "old mode 100644", "new mode 100755", ""].join("\n"),
        binary: false,
      })
      .expect(Locator.text("old mode 100644", { exact: false }))
      .toExist()
      .expect(Locator.text("new mode 100755", { exact: false }))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("GitDiffPanelNoDeps shows clean state, grouped files, delegates to DiffFileList and DiffBodyView, refresh, copy, and errors", () => {
  const wtPath = "/Users/me/wt/feat";
  const clean = makeGitStatus(wtPath, {
    branch: "feat",
    baseBranch: "main",
    commitsAheadOfBase: 3,
    files: [],
  });
  const dirty = makeGitStatus(wtPath, {
    branch: "feat",
    upstream: "origin/feat",
    ahead: 1,
    behind: 0,
    baseBranch: "main",
    commitsAheadOfBase: 2,
    files: [
      stagedFile("src/staged.ts", "modified", 2, 1),
      untrackedFile("docs/notes.md", 1),
      binaryFile("assets/logo.png"),
    ],
  });

  const stagedDiff: GitFileDiff = {
    file: "src/staged.ts",
    scope: "staged",
    patch: stagedPatch,
    binary: false,
    truncated: true,
  };

  const notesDiff: GitFileDiff = {
    file: "docs/notes.md",
    scope: "untracked",
    patch: [
      "diff --git a/docs/notes.md b/docs/notes.md",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/docs/notes.md",
      "@@ -0,0 +1,1 @@",
      "+hello world",
      "",
    ].join("\n"),
    binary: false,
    truncated: false,
  };

  const binDiff: GitFileDiff = {
    file: "assets/logo.png",
    scope: "unstaged",
    patch: "Binary files a/assets/logo.png and b/assets/logo.png differ\n",
    binary: true,
    truncated: false,
  };

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(GitDiffPanelNoDeps, {
      path: wtPath,
      connected: true,
      active: true,
      commentable: true,
      threadId: null,
    });

    // Initial loading, then clean state
    s.keepPending("status")
      .expect(Locator.text("Git ステータスを読み込み中…"))
      .toExist()
      .loaded("status", clean)
      .expect(HtmlLocator.role("heading", { name: "変更はありません" }))
      .toExist()
      .expect(Locator.text("main より 3 コミット進んでいます（未コミットの変更はありません）。"))
      .toExist();

    // Error state
    s.loadFailed("status", new CommandError({ message: "git failed" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/git failed/)
      .click(HtmlLocator.role("button", { name: "再試行" }))
      .expectExact(RefreshWorktreeGit);
    expect(s.pending[0]?.command.args).toEqual({ path: wtPath });
    s.resolve(RefreshWorktreeGit, Component.noop);

    // Dirty state: auto-selects first staged file, binds DiffFileList, and passes patch to DiffBodyView
    s.loaded("status", dirty)
      .keepPending("diff")
      .expect(Locator.text("差分を読み込み中…"))
      .toExist()
      .expectBound({ fileList: { key: "file-list" } });
    expect(childProps(s, DiffFileList, "file-list")).toEqual({
      groups: [
        {
          name: "staged",
          entries: [
            {
              id: "staged:src/staged.ts",
              file: "src/staged.ts",
              origPath: null,
              scope: "staged",
              kind: "modified",
              additions: 2,
              deletions: 1,
              binary: false,
            },
          ],
        },
        {
          name: "unstaged",
          entries: [
            {
              id: "untracked:docs/notes.md",
              file: "docs/notes.md",
              origPath: null,
              scope: "untracked",
              kind: "untracked",
              additions: 1,
              deletions: null,
              binary: false,
            },
            {
              id: "unstaged:assets/logo.png",
              file: "assets/logo.png",
              origPath: null,
              scope: "unstaged",
              kind: "modified",
              additions: null,
              deletions: null,
              binary: true,
            },
          ],
        },
      ],
      selectedFile: "src/staged.ts",
      selectedScope: "staged",
    });
    s.loaded("diff", stagedDiff)
      .expect(Locator.text("差分が大きいため、先頭の 256 KB のみ表示しています。全体の変更を確認するにはエディターで開いてください。"))
      .toExist();
    expect(childProps(s, DiffBodyView)).toEqual({ file: "src/staged.ts", patch: stagedDiff.patch, binary: false });

    // Switch to untracked file and test Copy path (success + error)
    s.childEmit(
      DiffFileList,
      "file-list",
      DiffFileListEvents.SelectedFile({ file: "docs/notes.md", scope: "untracked" }),
    ).keepPending("diff");
    expect(childProps(s, DiffFileList, "file-list").selectedFile).toBe("docs/notes.md");
    s.loaded("diff", notesDiff);
    expect(childProps(s, DiffBodyView)).toEqual({ file: "docs/notes.md", patch: notesDiff.patch, binary: false });
    s.click(HtmlLocator.role("button", { name: "ファイルパスをコピー" })).expectExact(CopyText);
    expect(s.pending[0]?.command.args).toEqual({ text: "docs/notes.md" });
    s.resolve(CopyText, { text: "docs/notes.md" }).expectExact(ShowToast);
    expect(s.pending[0]?.command.args).toEqual({
      id: "copied-path",
      title: "パスをコピーしました",
      description: "docs/notes.md",
    });
    s.resolve(ShowToast, Component.noop);

    s.click(HtmlLocator.role("button", { name: "ファイルパスをコピー" }))
      .fail(CopyText, new CommandError({ message: "Clipboard unavailable" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText("Clipboard unavailable");

    // Switch to binary file
    s.childEmit(
      DiffFileList,
      "file-list",
      DiffFileListEvents.SelectedFile({ file: "assets/logo.png", scope: "unstaged" }),
    ).loaded("diff", binDiff);
    expect(childProps(s, DiffBodyView)).toEqual({ file: "assets/logo.png", patch: binDiff.patch, binary: true });

    // Truncated file list banner shows true total count
    s.loaded(
      "status",
      makeGitStatus(wtPath, {
        files: dirty.files,
        totalFiles: 750,
        filesTruncated: true,
      }),
    )
      .expect(
        Locator.text(
          "変更ファイル 750 件のうち先頭 3 件を表示しています。.gitignore を確認するか、Worktree をエディターで開いてください。",
        ),
      )
      .toExist();

    // The list can be put away
    s.click(HtmlLocator.role("button", { name: "ファイルツリー" }));
    expect(hasChild(s, DiffFileList)).toBe(false);
    expect(hasChild(s, DiffBodyView)).toBe(true);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("GitDiffPanelNoDeps switches between uncommitted changes and the whole branch's", () => {
  const path = "/Users/me/wt/feat";
  const clean = makeGitStatus(path, { branch: "feat", baseBranch: "main", commitsAheadOfBase: 3 });
  const files = [
    branchFile("src/new.ts", "renamed", 2, 1, "src/old.ts"),
    branchFile("docs/notes.md", "untracked", 4, 0),
  ];
  const changes = { baseBranch: "main", files, totalFiles: 2, filesTruncated: false };
  const heading = HtmlLocator.role("heading", { name: "変更はありません" });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(GitDiffPanelNoDeps, {
      path,
      connected: true,
      active: true,
      commentable: true,
      threadId: null,
    });
    s.loaded("status", clean).expect(heading).toExist();
    expect(selectValues(s, "view", "表示する変更")).toEqual(["uncommitted", "branch"]);
    expect(selectedValue(s, "view", "表示する変更")).toBe("uncommitted");

    // What is committed is one press away from the clean state
    s.click(HtmlLocator.role("button", { name: "main との差分を表示" }))
      .keepPending("branchChanges")
      .expect(Locator.text("main との差分を読み込み中…"))
      .toExist()
      .loadFailed("branchChanges", new CommandError({ message: "git failed" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/main との差分を読み込めませんでした.*git failed/)
      .loaded("branchChanges", changes)
      .keepPending("diff")
      .expect(Locator.text("+6"))
      .toExist();
    expect(selectedValue(s, "view", "表示する変更")).toBe("branch");
    expect(childProps(s, DiffFileList, "file-list")).toEqual({
      groups: [
        {
          name: "branch",
          entries: [
            {
              id: "branch:src/new.ts",
              file: "src/new.ts",
              origPath: "src/old.ts",
              scope: "branch",
              kind: "renamed",
              additions: 2,
              deletions: 1,
              binary: false,
            },
            {
              id: "untracked:docs/notes.md",
              file: "docs/notes.md",
              origPath: null,
              scope: "untracked",
              kind: "untracked",
              additions: 4,
              deletions: 0,
              binary: false,
            },
          ],
        },
      ],
      selectedFile: "src/new.ts",
      selectedScope: "branch",
    });
    s.loaded("branchChanges", { ...changes, files: [], totalFiles: 0 })
      .expect(Locator.text("main から分岐した後の変更はありません。"))
      .toExist();

    s.childEmit(SelectMenu, "view", pick("uncommitted"))
      .expect(Locator.text("main より 3 コミット進んでいます（未コミットの変更はありません）。"))
      .toExist();

    // Without a base branch there is nothing to pick, whatever was picked before
    s.childEmit(SelectMenu, "view", pick("branch"))
      .loaded("status", makeGitStatus(path, { branch: "feat" }))
      .expect(HtmlLocator.role("heading", { name: "未コミット" }))
      .toExist()
      .expect(heading)
      .toExist()
      .expect(HtmlLocator.role("combobox", { name: "表示する変更" }))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("GitDiffPanelNoDeps shows what the last turn of the shown thread changed", () => {
  const path = "/Users/me/wt/feat";
  const status = makeGitStatus(path, { branch: "feat", baseBranch: "main" });
  const files = [branchFile("src/app.ts", "modified", 3, 1), branchFile("src/new.ts", "added", 4, 0)];
  const turn = { threadId: "t1", turnId: "turn-7", running: false, files, totalFiles: 2, filesTruncated: false };
  const props = { path, connected: true, active: true, commentable: true };

  Effect.gen(function* () {
    // Without a thread there is no turn to pick.
    const none = yield* HtmlScene.make(GitDiffPanelNoDeps, { ...props, threadId: null });
    none.loaded("status", status);
    expect(selectValues(none, "view", "表示する変更")).toEqual(["uncommitted", "branch"]);

    const s = yield* HtmlScene.make(GitDiffPanelNoDeps, { ...props, threadId: "t1" });
    s.loaded("status", status);
    expect(selectValues(s, "view", "表示する変更")).toEqual(["turn", "uncommitted", "branch"]);
    expect(selectedValue(s, "view", "表示する変更")).toBe("uncommitted");

    s.childEmit(SelectMenu, "view", pick("turn"))
      .keepPending("turnChanges")
      .expect(Locator.text("このターンの変更を読み込み中…"))
      .toExist()
      .loaded("turnChanges", null)
      .expect(HtmlLocator.role("heading", { name: "ターンの記録はありません" }))
      .toExist()
      .loaded("turnChanges", { ...turn, running: true, files: [], totalFiles: 0 })
      .expect(Locator.text("このターンでは、まだファイルが変更されていません。"))
      .toExist()
      .loaded("turnChanges", turn)
      .keepPending("diff")
      .expect(Locator.text("+7"))
      .toExist();
    expect(selectedValue(s, "view", "表示する変更")).toBe("turn");
    expect(childProps(s, DiffFileList, "file-list").groups.map(({ name, entries }) => [name, entries.map(({ id }) => id)])).toEqual([
      ["turn", ["turn:src/app.ts", "turn:src/new.ts"]],
    ]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("GitDiffPanelNoDeps reads a file's diff of the turn, not of the working tree", async () => {
  const path = "/Users/me/wt/feat";
  const asked: Array<unknown> = [];
  const layer = Layer.mergeAll(
    WorktreeGitStatus.toLayer(() => Effect.succeed(makeGitStatus(path, { branch: "feat" }))),
    WorktreeGitBranchChanges.toLayer(() => Effect.die("unused")),
    ThreadTurnChanges.toLayer(({ threadId }) =>
      Effect.succeed({
        threadId,
        turnId: "turn-7",
        running: false,
        files: [branchFile("src/app.ts", "modified", 3, 1)],
        totalFiles: 1,
        filesTruncated: false,
      }),
    ),
    WorktreeGitDiff.toLayer((args) => {
      asked.push(args);
      return Effect.succeed({ file: args.file, scope: args.scope, patch: stagedPatch, binary: false, truncated: false });
    }),
    RefreshWorktreeGit.toLayer(() => Effect.void),
    CopyText.toLayer(({ text }) => Effect.succeed({ text })),
    Layer.provideMerge(ShowToast.layer, Toaster.layer),
  );

  const { turn } = Case.make(GitDiffPanelNoDeps, {
    turn: {
      props: { path, connected: true, active: true, commentable: false, threadId: "t1" },
      messages: [GitDiffPanelMessage.PickedView({ view: "turn" })],
      layer,
    },
  });

  await Effect.gen(function* () {
    const play = yield* HtmlPlay.fromCase(turn);
    yield* play.expect(Locator.testId("diff-lines")).toExist();
    expect(asked).toEqual([
      { path, file: "src/app.ts", origPath: null, scope: "turn", turn: { threadId: "t1", turnId: "turn-7" } },
    ]);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise);
});
