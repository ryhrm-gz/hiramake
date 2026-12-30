import type { GitBranchChanges, GitBranchFile, GitDiffScope, GitFileDiff, GitStatus } from "@hiramake/protocol";
import { parseUnifiedDiff } from "../../../parsers/DiffParser";
import { splitPath } from "./fileTree";

/** A file that has changed, and what its diff is read with. */
export interface ChangedFile extends GitBranchFile {
  readonly scope: GitDiffScope;
}

/** The changed files of a worktree, by their paths, and the folders that one is in. */
export interface ChangedFiles {
  readonly files: ReadonlyMap<string, ChangedFile>;
  readonly folders: ReadonlySet<string>;
}

const noChanges: ChangedFiles = { files: new Map(), folders: new Set() };

const sum = (a: number | null, b: number | null): number | null => (a === null ? b : a + (b ?? 0));

/**
 * What is not committed yet. A file that is staged and has changed since is one, as its lines are compared with the last
 * commit.
 */
const uncommittedFiles = ({ files }: GitStatus): ReadonlyArray<ChangedFile> =>
  files.flatMap(({ path, origPath, binary, staged, unstaged, ...lines }) => {
    const kind = staged ?? unstaged;
    if (kind === null) return [];
    return {
      path,
      origPath,
      kind,
      additions: sum(lines.stagedAdditions, lines.unstagedAdditions),
      deletions: sum(lines.stagedDeletions, lines.unstagedDeletions),
      binary,
      scope: kind === "untracked" ? "untracked" : "uncommitted",
    };
  });

/** All since the branch left its base branch. Git has no earlier version of an untracked file to compare with. */
const branchFiles = ({ files }: GitBranchChanges): ReadonlyArray<ChangedFile> =>
  files.map((file) => ({ ...file, scope: file.kind === "untracked" ? "untracked" : "branch" }));

const collect = (changed: ReadonlyArray<ChangedFile>): ChangedFiles => {
  const files = new Map(changed.map((file) => [file.path, file]));
  const folders = new Set<string>();
  for (const path of files.keys()) {
    for (let { directory } = splitPath(path); directory !== ""; { directory } = splitPath(directory)) {
      folders.add(directory);
    }
  }
  return { files, folders };
};

const known = new WeakMap<GitStatus | GitBranchChanges, ChangedFiles>();

/**
 * What changed since the branch left its base branch, or without one what is not committed yet. Nothing while that is
 * not read.
 */
export const changedFiles = (status: GitStatus | null, branch: GitBranchChanges | null): ChangedFiles => {
  const source = status === null ? null : status.baseBranch === null ? status : branch;
  if (source === null) return noChanges;
  let changes = known.get(source);
  if (changes === undefined) {
    known.set(source, (changes = collect(source === status ? uncommittedFiles(status) : branchFiles(branch!))));
  }
  return changes;
};

/** What became of a line: it was `added`, takes the place of another (`changed`), or some before it were `deleted`. */
export type LineMark = "added" | "changed" | "deleted";

const marksByDiff = new WeakMap<GitFileDiff, ReadonlyMap<number, LineMark>>();

/** The marks of the file's lines, by their numbers. */
export const lineMarks = (diff: GitFileDiff): ReadonlyMap<number, LineMark> => {
  let marks = marksByDiff.get(diff);
  if (marks === undefined) marksByDiff.set(diff, (marks = readMarks(diff.patch)));
  return marks;
};

const readMarks = (patch: string): ReadonlyMap<number, LineMark> => {
  const marks = new Map<number, LineMark>();
  for (const { lines, newStart, combined } of parseUnifiedDiff(patch).hunks) {
    if (combined || newStart === null) continue;
    /** The lines deleted right before that no added one has taken the place of yet. */
    let deleted = 0;
    let isReplaced = false;
    for (const { kind, newLine } of lines) {
      if (kind === "delete") deleted++;
      if (newLine === null) continue;
      if (kind === "add") {
        marks.set(newLine, deleted > 0 ? "changed" : "added");
        isReplaced ||= deleted > 0;
        deleted = Math.max(0, deleted - 1);
        continue;
      }
      if (deleted > 0 && !isReplaced) marks.set(newLine, "deleted");
      deleted = 0;
      isReplaced = false;
    }
  }
  return marks;
};
