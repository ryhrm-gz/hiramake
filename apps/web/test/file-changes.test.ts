import { expect, test } from "bun:test";
import { changedFiles, lineMarks } from "../src/components/files/lib/fileChanges";
import { branchFile, makeGitStatus, modifiedFile, stagedFile, untrackedFile } from "../src/fixtures/git";

test("changedFiles has what is uncommitted, with the folders it is in", () => {
  const status = makeGitStatus("/repo", { files: [modifiedFile("src/git/Git.ts", 4, 1), untrackedFile("new.ts", 3)] });
  const { files, folders } = changedFiles(status, null);
  expect(files.get("src/git/Git.ts")).toMatchObject({ scope: "uncommitted", additions: 4, deletions: 1 });
  expect(files.get("new.ts")).toMatchObject({ scope: "untracked", kind: "untracked" });
  expect([...folders]).toEqual(["src/git", "src"]);
  // The list draws often, and the status is the same
  expect(changedFiles(status, null)).toBe(changedFiles(status, null));
});

test("changedFiles counts a file once that is staged and has changed since", () => {
  const staged = stagedFile("a.ts", "modified", 2, 1);
  const status = makeGitStatus("/repo", {
    files: [{ ...staged, unstaged: "modified", unstagedAdditions: 3, unstagedDeletions: 0 }],
  });
  expect(changedFiles(status, null).files.get("a.ts")).toMatchObject({
    scope: "uncommitted",
    additions: 5,
    deletions: 1,
  });
});

test("changedFiles has all since the base branch where there is one, once that is read", () => {
  const status = makeGitStatus("/repo", { baseBranch: "main", files: [modifiedFile("a.ts", 1, 1)] });
  expect(changedFiles(status, null).files.size).toBe(0);
  const branch = {
    baseBranch: "main",
    files: [branchFile("b.ts", "added", 9, 0)],
    totalFiles: 1,
    filesTruncated: false,
  };
  expect([...changedFiles(status, branch).files.values()]).toMatchObject([{ path: "b.ts", scope: "branch" }]);
  expect(changedFiles(null, null).files.size).toBe(0);
});

test("lineMarks tells new lines from those in place of others, and where some are gone", () => {
  const patch = [
    "--- a/a.ts",
    "+++ b/a.ts",
    "@@ -1,4 +1,5 @@",
    " one",
    "-two",
    "+zwei",
    "+drei",
    " three",
    "+vier",
    " four",
    "@@ -10,3 +11,2 @@",
    " ten",
    "-eleven",
    " twelve",
    "",
  ].join("\n");
  const marks = lineMarks({ file: "a.ts", scope: "uncommitted", patch, binary: false, truncated: false });
  expect([...marks]).toEqual([
    [2, "changed"],
    [3, "added"],
    [5, "added"],
    [12, "deleted"],
  ]);
});
