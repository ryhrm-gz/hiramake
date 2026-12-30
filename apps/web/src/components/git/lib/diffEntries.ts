import { Schema } from "effect";
import {
  type GitBranchFile,
  GitDiffScope,
  GitFileChangeKind,
  type GitFileStatus,
  type GitStatus,
} from "@hiramake/protocol";

/**
 * Which changes the panel shows: those of the last turn of the thread that is shown, those not committed yet, or all
 * since the branch left its base branch.
 */
export const DiffView = Schema.Literals(["turn", "uncommitted", "branch"]);
export type DiffView = typeof DiffView.Type;

/**
 * The view to show: what is uncommitted where there is no thread whose turn could be shown, or no base branch to compare
 * with.
 */
export const availableView = (view: DiffView, status: GitStatus, threadId: string | null): DiffView =>
  (view === "turn" && threadId === null) || (view === "branch" && status.baseBranch === null) ? "uncommitted" : view;

export const SelectedDiffFile = Schema.Struct({
  file: Schema.String,
  scope: GitDiffScope,
});
export type SelectedDiffFile = typeof SelectedDiffFile.Type;

export const DiffFileEntry = Schema.Struct({
  id: Schema.String,
  file: Schema.String,
  origPath: Schema.NullOr(Schema.String),
  scope: GitDiffScope,
  kind: GitFileChangeKind,
  additions: Schema.NullOr(Schema.Int),
  deletions: Schema.NullOr(Schema.Int),
  binary: Schema.Boolean,
});
export type DiffFileEntry = typeof DiffFileEntry.Type;

/** Changed files listed together under one heading. */
export const DiffGroup = Schema.Struct({
  name: Schema.Literals(["staged", "unstaged", "branch", "turn"]),
  entries: Schema.Array(DiffFileEntry),
});
export type DiffGroup = typeof DiffGroup.Type;

/** The uncommitted changes, staged ones apart. A group without files is left out. */
export function uncommittedGroups(files: ReadonlyArray<GitFileStatus>): ReadonlyArray<DiffGroup> {
  const staged: Array<DiffFileEntry> = [];
  const unstaged: Array<DiffFileEntry> = [];

  for (const file of files) {
    if (file.staged !== null) {
      staged.push({
        id: `staged:${file.path}`,
        file: file.path,
        origPath: file.origPath,
        scope: "staged",
        kind: file.staged,
        additions: file.stagedAdditions,
        deletions: file.stagedDeletions,
        binary: file.binary,
      });
    }
    if (file.unstaged !== null) {
      const scope: GitDiffScope = file.unstaged === "untracked" ? "untracked" : "unstaged";
      unstaged.push({
        id: `${scope}:${file.path}`,
        file: file.path,
        origPath: file.staged === null ? file.origPath : null,
        scope,
        kind: file.unstaged,
        additions: file.unstagedAdditions,
        deletions: file.unstagedDeletions,
        binary: file.binary,
      });
    }
  }

  const groups: ReadonlyArray<DiffGroup> = [
    { name: "staged", entries: staged },
    { name: "unstaged", entries: unstaged },
  ];
  return groups.filter(({ entries }) => entries.length > 0);
}

/** All changes since the branch left its base branch, in one group; none without files. */
export const branchGroups = (files: ReadonlyArray<GitBranchFile>): ReadonlyArray<DiffGroup> =>
  files.length === 0
    ? []
    : [
        {
          name: "branch",
          entries: files.map(({ path, ...file }) => {
            // Git has no earlier version of an untracked file to compare with.
            const scope: GitDiffScope = file.kind === "untracked" ? "untracked" : "branch";
            return { ...file, id: `${scope}:${path}`, file: path, scope };
          }),
        },
      ];

/** What changed during a turn, in one group; none without files. */
export const turnGroups = (files: ReadonlyArray<GitBranchFile>): ReadonlyArray<DiffGroup> =>
  files.length === 0
    ? []
    : [
        {
          name: "turn",
          entries: files.map(({ path, ...file }) => ({
            ...file,
            id: `turn:${path}`,
            file: path,
            scope: "turn" as const,
          })),
        },
      ];

export const entriesOf = (groups: ReadonlyArray<DiffGroup>): ReadonlyArray<DiffFileEntry> =>
  groups.flatMap(({ entries }) => entries);

/** Lines added and deleted in all of `entries`. */
export const totalStats = (entries: ReadonlyArray<DiffFileEntry>) => {
  let additions = 0;
  let deletions = 0;
  for (const entry of entries) {
    additions += entry.additions ?? 0;
    deletions += entry.deletions ?? 0;
  }
  return { additions, deletions };
};

export function resolveSelectedEntry(
  selected: SelectedDiffFile | null,
  entries: ReadonlyArray<DiffFileEntry>,
): DiffFileEntry | undefined {
  if (selected !== null) {
    const match = entries.find((entry) => entry.file === selected.file && entry.scope === selected.scope);
    if (match !== undefined) return match;
  }
  return entries[0];
}

/** The entries whose path (or original path) contains `filter`, ignoring case. */
export const filterEntries = (entries: ReadonlyArray<DiffFileEntry>, filter: string): ReadonlyArray<DiffFileEntry> => {
  const query = filter.trim().toLowerCase();
  if (query === "") return entries;
  return entries.filter(
    (entry) =>
      entry.file.toLowerCase().includes(query) ||
      (entry.origPath !== null && entry.origPath.toLowerCase().includes(query)),
  );
};

/** `orig → path` for a rename or copy, else the path. */
export const entryDisplayPath = (entry: DiffFileEntry): string =>
  entry.origPath !== null ? `${entry.origPath} → ${entry.file}` : entry.file;
