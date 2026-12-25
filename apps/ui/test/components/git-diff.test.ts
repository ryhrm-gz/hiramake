import { expect, test } from "bun:test";
import type { GitFileDiff } from "@hiramake/protocol";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { CommandError, CopyText, ShowToast } from "../../src/services/Commands";
import { DiffFileList, DiffFileListEvents } from "../../src/components/git/DiffFileList";
import { COMMENTABLE, LINE_NUMBER, LINE_SIGN } from "../../src/components/comment/lib/commentable";
import { DiffBodyView } from "../../src/components/git/DiffView";
import { GitDiffPanelNoDeps } from "../../src/components/git/GitDiffPanel";
import { branchGroups, uncommittedGroups } from "../../src/components/git/lib/diffEntries";
import { RefreshWorktreeGit } from "../../src/services/GitQueries";
import { SelectMenu } from "../../src/components/kit/SelectMenu";
import { makeGitStatus } from "./lib/builders";
import { childProps, hasChild, pick, selectValues, selectedValue } from "./lib/scene";

test("DiffFileList renders Staged/Changes groups, aria-current, emits SelectedFile on click, and filters files", () => {
  const files = [
    {
      path: "src/staged.ts",
      origPath: null,
      staged: "modified",
      unstaged: null,
      stagedAdditions: 2,
      stagedDeletions: 1,
      unstagedAdditions: null,
      unstagedDeletions: null,
      binary: false,
    },
    {
      path: "docs/notes.md",
      origPath: null,
      staged: null,
      unstaged: "untracked",
      stagedAdditions: null,
      stagedDeletions: null,
      unstagedAdditions: null,
      unstagedDeletions: null,
      binary: false,
    },
  ] as const;

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(DiffFileList, {
      groups: uncommittedGroups(files),
      selectedFile: "src/staged.ts",
      selectedScope: "staged",
    });
    s.expect(Locator.text("ステージ済み 1 件"))
      .toExist()
      .expect(Locator.text("1 件のファイルを変更"))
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

test("DiffBodyView renders parsed diff lines with CSS class, binary state, and zero-hunk headers", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(DiffBodyView, {
      file: "src/staged.ts",
      patch: [
        "diff --git a/src/staged.ts b/src/staged.ts",
        "--- a/src/staged.ts",
        "+++ b/src/staged.ts",
        "@@ -1,2 +1,3 @@",
        " const keep = true",
        "-const oldVal = 1",
        "+const newVal = 2",
        "+const extra = 3",
        "",
      ].join("\n"),
      binary: false,
    });
    s.expect(Locator.testId("diff-lines"))
      .toHaveAttribute("class", /\S/)
      .expect(Locator.testId("diff-lines"))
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
      .expect(Locator.text("old mode 100644"))
      .toExist()
      .expect(Locator.text("new mode 100755"))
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
      {
        path: "src/staged.ts",
        origPath: null,
        staged: "modified",
        unstaged: null,
        stagedAdditions: 2,
        stagedDeletions: 1,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      },
      {
        path: "docs/notes.md",
        origPath: null,
        staged: null,
        unstaged: "untracked",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      },
      {
        path: "assets/logo.png",
        origPath: null,
        staged: null,
        unstaged: "modified",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: true,
      },
    ],
  });

  const stagedDiff: GitFileDiff = {
    path: wtPath,
    file: "src/staged.ts",
    scope: "staged",
    patch: [
      "diff --git a/src/staged.ts b/src/staged.ts",
      "--- a/src/staged.ts",
      "+++ b/src/staged.ts",
      "@@ -1,2 +1,3 @@",
      " const keep = true",
      "-const oldVal = 1",
      "+const newVal = 2",
      "+const extra = 3",
      "",
    ].join("\n"),
    binary: false,
    truncated: true,
  };

  const notesDiff: GitFileDiff = {
    path: wtPath,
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
    path: wtPath,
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
      .expect(Locator.text("Diff を読み込み中…"))
      .toExist()
      .expectBound({ fileList: { key: "file-list" } });
    expect(childProps(s, DiffFileList, "file-list")).toEqual({
      groups: uncommittedGroups(dirty.files),
      selectedFile: "src/staged.ts",
      selectedScope: "staged",
    });
    s.loaded("diff", stagedDiff)
      .expect(Locator.text("Diff は 256 KB で省略されました。変更全体を確認するにはエディタで開いてください。"))
      .toExist();
    expect(childProps(s, DiffBodyView)).toEqual({ file: "src/staged.ts", patch: stagedDiff.patch, binary: false });

    // Switch to untracked file and test Copy path (success + error)
    s.childEmit(
      DiffFileList,
      "file-list",
      DiffFileListEvents.SelectedFile({ file: "docs/notes.md", scope: "untracked" }),
    ).keepPending("diff");
    expect(childProps(s, DiffFileList, "file-list")?.selectedFile).toBe("docs/notes.md");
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
          "変更ファイル 750 件のうち先頭 3 件を表示しています。.gitignore を確認するか、Worktree をエディタで開いてください。",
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
    { path: "src/new.ts", origPath: "src/old.ts", kind: "renamed", additions: 2, deletions: 1, binary: false },
    { path: "docs/notes.md", origPath: null, kind: "untracked", additions: 4, deletions: 0, binary: false },
  ] as const;
  const changes = { path, baseBranch: "main", files, totalFiles: 2, filesTruncated: false };
  const heading = HtmlLocator.role("heading", { name: "変更はありません" });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(GitDiffPanelNoDeps, { path, connected: true, active: true, commentable: true });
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
      groups: branchGroups(files),
      selectedFile: "src/new.ts",
      selectedScope: "branch",
    });
    expect(branchGroups(files)[0]?.entries.map(({ file, scope }) => `${scope} ${file}`)).toEqual([
      "branch src/new.ts",
      "untracked docs/notes.md",
    ]);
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
