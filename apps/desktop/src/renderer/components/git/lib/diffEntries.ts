import { Schema } from "effect"
import { GitDiffScope, type GitFileChangeKind, type GitFileStatus, type GitStatus } from "@ade/protocol"


export const SelectedDiffFile = Schema.Struct({
  file: Schema.String,
  scope: GitDiffScope,
})
export type SelectedDiffFile = typeof SelectedDiffFile.Type

export interface DiffFileEntry {
  readonly id: string
  readonly file: string
  readonly origPath: string | null
  readonly scope: GitDiffScope
  readonly kind: GitFileChangeKind
  readonly additions: number | null
  readonly deletions: number | null
  readonly binary: boolean
}

export interface GroupedDiffEntries {
  readonly staged: ReadonlyArray<DiffFileEntry>
  readonly unstaged: ReadonlyArray<DiffFileEntry>
  readonly all: ReadonlyArray<DiffFileEntry>
}

export function buildDiffEntries(status: GitStatus): GroupedDiffEntries {
  return buildDiffEntriesFromFiles(status.files)
}

export function buildDiffEntriesFromFiles(files: ReadonlyArray<GitFileStatus>): GroupedDiffEntries {
  const staged: Array<DiffFileEntry> = []
  const unstaged: Array<DiffFileEntry> = []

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
      })
    }
    if (file.unstaged !== null) {
      const scope: GitDiffScope = file.unstaged === "untracked" ? "untracked" : "unstaged"
      unstaged.push({
        id: `${scope}:${file.path}`,
        file: file.path,
        origPath: file.staged === null ? file.origPath : null,
        scope,
        kind: file.unstaged,
        additions: file.unstagedAdditions,
        deletions: file.unstagedDeletions,
        binary: file.binary,
      })
    }
  }

  return {
    staged,
    unstaged,
    all: [...staged, ...unstaged],
  }
}

export function resolveSelectedEntry(
  selected: SelectedDiffFile | null,
  entries: ReadonlyArray<DiffFileEntry>,
): DiffFileEntry | undefined {
  if (selected !== null) {
    const match = entries.find((entry) => entry.file === selected.file && entry.scope === selected.scope)
    if (match !== undefined) return match
  }
  return entries[0]
}

/** The entries whose path (or original path) contains `filter`, ignoring case. */
export const filterEntries = (entries: ReadonlyArray<DiffFileEntry>, filter: string): ReadonlyArray<DiffFileEntry> => {
  const query = filter.trim().toLowerCase()
  if (query === "") return entries
  return entries.filter((entry) =>
    entry.file.toLowerCase().includes(query) ||
    (entry.origPath !== null && entry.origPath.toLowerCase().includes(query))
  )
}

/** `orig → path` for a rename or copy, else the path. */
export const entryDisplayPath = (entry: DiffFileEntry): string =>
  entry.origPath !== null ? `${entry.origPath} → ${entry.file}` : entry.file
