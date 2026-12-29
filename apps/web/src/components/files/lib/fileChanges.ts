import type { GitBranchChanges, GitFileDiff, GitStatus } from "@hiramake/protocol";
import { parseUnifiedDiff } from "../../../parsers/DiffParser";
import { branchGroups, type DiffFileEntry, entriesOf, uncommittedGroups } from "../../git/lib/diffEntries";
import { splitPath } from "./fileTree";

/** The changed files of a worktree, by their paths, and the folders that one is in. */
export interface ChangedFiles {
  readonly files: ReadonlyMap<string, DiffFileEntry>;
  readonly folders: ReadonlySet<string>;
}

const noChanges: ChangedFiles = { files: new Map(), folders: new Set() };

const sum = (a: number | null, b: number | null): number | null => (a === null ? b : a + (b ?? 0));

/** One entry of a file that is staged and has changed since: its lines are compared with the last commit. */
const merged = (staged: DiffFileEntry, unstaged: DiffFileEntry): DiffFileEntry => ({
  ...staged,
  additions: sum(staged.additions, unstaged.additions),
  deletions: sum(staged.deletions, unstaged.deletions),
});

const collect = (entries: ReadonlyArray<DiffFileEntry>): ChangedFiles => {
  const files = new Map<string, DiffFileEntry>();
  const folders = new Set<string>();
  for (const entry of entries) {
    const other = files.get(entry.file);
    files.set(entry.file, other === undefined ? entry : merged(other, entry));
    for (let { directory } = splitPath(entry.file); directory !== ""; { directory } = splitPath(directory)) {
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
    const groups =
      source === status
        ? uncommittedGroups(status.files).map(({ entries, ...group }) => ({
            ...group,
            entries: entries.map((entry): DiffFileEntry =>
              entry.scope === "untracked" ? entry : { ...entry, scope: "uncommitted" },
            ),
          }))
        : branchGroups(branch!.files);
    known.set(source, (changes = collect(entriesOf(groups))));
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
