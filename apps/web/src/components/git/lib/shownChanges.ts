import type {
  GitBetweenTurns,
  GitChanges,
  GitCommit,
  GitCommits,
  GitComparedFile,
  GitComparison,
  GitFileChangeKind,
  GitSpan,
  GitSpanTotals,
  GitStatus,
  GitTurn,
  GitTurns,
} from "@hiramake/protocol";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { Component, Query } from "effect/ui";
import type { CommandError } from "../../../services/Commands";
import type { WorktreeGitComparison } from "../../../services/GitQueries";
import type { ChangesView, GitDiffPanelModel } from "./GitDiffPanelModel";

type Read<A> = AsyncResult.AsyncResult<A, CommandError>;

type Model = Pick<GitDiffPanelModel, "view" | "sections" | "files" | "whole">;

/** What tells which sections there are, and which are open. */
export interface SectionsSource {
  readonly path: string;
  readonly model: Model;
  readonly queries: {
    readonly changes: Read<GitChanges>;
    readonly turns: Read<GitTurns>;
    readonly commits: Read<GitCommits>;
  };
}

/** What tells which files are in them, too. */
export interface FilesSource extends SectionsSource {
  readonly queries: SectionsSource["queries"] & {
    readonly status: Read<GitStatus>;
    /** Of the first section, whose end goes on moving. */
    readonly first: Read<GitComparison>;
    /** Of the other sections that are open. */
    readonly others: Component.KeyedResults<typeof WorktreeGitComparison>;
    /** Of the files that changed after they were reviewed, since then. */
    readonly sinceReview: Read<GitComparison>;
  };
}

/** What tells all that is shown. */
export interface ChangesSource extends FilesSource {
  readonly queries: FilesSource["queries"] & {
    /** Of the files that the others had no room for, each alone. */
    readonly alone: Component.KeyedResults<typeof WorktreeGitComparison>;
  };
}

export type ComparisonArgs = Query.Args<typeof WorktreeGitComparison>;

/** What a turn, the time between two, a commit, or what is not committed yet says of itself. */
export type SectionHeading =
  | GitTurn
  | GitBetweenTurns
  | (GitSpanTotals & { readonly _tag: "Uncommitted" })
  | (GitCommit & { readonly _tag: "Commit" });

/** Changes that are shown together, as they were made between two moments. */
export interface ChangesSection {
  readonly key: string;
  readonly span: GitSpan;
  /** Null for all changes, which have the list to themselves. */
  readonly heading: SectionHeading | null;
}

const spanOf = ({ from, to }: GitSpan): GitSpan => ({ from, to });

export const turnKey = ({ threadId, turnId }: Pick<GitTurn, "threadId" | "turnId">): string =>
  `turn:${threadId}:${turnId}`;

/** What the view has, the newest first, or null while that is not read. */
export const sectionsOf = (
  view: ChangesView,
  { changes, turns, commits }: SectionsSource["queries"],
): ReadonlyArray<ChangesSection> | null => {
  switch (view) {
    case "all":
      return AsyncResult.isSuccess(changes) ? [{ key: "all", span: spanOf(changes.value), heading: null }] : null;
    case "turns":
      return AsyncResult.isSuccess(turns)
        ? turns.value.turns.map((heading) => ({
            // The end of the time since the last turn moves with each change.
            key: heading._tag === "Turn" ? turnKey(heading) : `between:${heading.from}`,
            span: spanOf(heading),
            heading,
          }))
        : null;
    case "commits": {
      if (!AsyncResult.isSuccess(commits)) return null;
      const { uncommitted, commits: made } = commits.value;
      return [
        ...(uncommitted.files === 0
          ? []
          : [
              {
                key: "uncommitted",
                span: spanOf(uncommitted),
                heading: { ...uncommitted, _tag: "Uncommitted" as const },
              },
            ]),
        ...made.map((commit) => ({
          key: `commit:${commit.oid}`,
          span: spanOf(commit),
          heading: { ...commit, _tag: "Commit" as const },
        })),
      ];
    }
  }
};

/** The key of the last turn that changed something, which may still run. */
export const lastTurnOf = (turns: Read<GitTurns>): string | null => {
  const last = AsyncResult.isSuccess(turns) ? turns.value.turns.find((turn) => turn._tag === "Turn") : undefined;
  return last === undefined ? null : turnKey(last);
};

/** Whether a section is open that the user has neither opened nor closed: the last turn, and what is not committed. */
const isOpenAtFirst = ({ key, heading }: ChangesSection, turns: Read<GitTurns>): boolean =>
  heading === null || heading._tag === "Uncommitted" || (heading._tag === "Turn" && key === lastTurnOf(turns));

export const isSectionOpen = (section: ChangesSection, { model, queries }: SectionsSource): boolean =>
  model.sections[section.key] ?? isOpenAtFirst(section, queries.turns);

const openSections = (source: SectionsSource) =>
  (sectionsOf(source.model.view, source.queries) ?? []).filter((section) => isSectionOpen(section, source));

const isFirst = (section: ChangesSection, source: SectionsSource): boolean =>
  sectionsOf(source.model.view, source.queries)?.[0]?.key === section.key;

/** What to compare for the first section, if it is open. */
export const firstComparison = (source: SectionsSource): ComparisonArgs | undefined => {
  const [section] = openSections(source);
  return section !== undefined && isFirst(section, source)
    ? { path: source.path, ...section.span, files: null }
    : undefined;
};

/** What to compare for the other open sections. */
export const otherComparisons = (source: SectionsSource): ReadonlyArray<ComparisonArgs> =>
  openSections(source)
    .filter((section) => !isFirst(section, source))
    .map(({ span }) => ({ path: source.path, ...span, files: null }));

/** What to compare for the files that changed after they were reviewed. */
export const reviewComparison = ({ path, model, queries: { changes } }: SectionsSource): ComparisonArgs | undefined => {
  if (model.view !== "all" || !AsyncResult.isSuccess(changes)) return undefined;
  const { reviews, reviewed, to } = changes.value;
  const files = reviews.filter(({ changed }) => changed).map((review) => ({ path: review.path, origPath: null }));
  return files.length === 0 ? undefined : { path, from: reviewed, to, files };
};

/** What could not be compared of all that is shown. */
export const failedComparisons = (source: ChangesSource): ReadonlyArray<ComparisonArgs> => {
  const { first, sinceReview, others, alone } = source.queries;
  const shown = [
    { args: firstComparison(source), result: first },
    { args: reviewComparison(source), result: sinceReview },
    ...others,
    ...alone,
  ];
  return shown.flatMap(({ args, result }) => (args !== undefined && AsyncResult.isFailure(result) ? [args] : []));
};

const initial: Read<GitComparison> = AsyncResult.initial(true);

const resultAt = (results: Component.KeyedResults<typeof WorktreeGitComparison>, args: ComparisonArgs) =>
  Option.match(results.get(args), { onNone: () => initial, onSome: ({ result }) => result });

/** What was compared for a section. Of the first one it may be with a moment ago, while its end has moved on. */
export const comparisonOf = (section: ChangesSection, source: FilesSource): Read<GitComparison> => {
  const { path, queries } = source;
  if (!isFirst(section, source)) return resultAt(queries.others, { path, ...section.span, files: null });
  const { first } = queries;
  return AsyncResult.isSuccess(first) && first.value.from !== section.span.from ? initial : first;
};

/** Whether it was read which files the section has now, and not only which it had a moment ago. */
export const isCompared = (section: ChangesSection, source: FilesSource): boolean => {
  const compared = comparisonOf(section, source);
  if (AsyncResult.isInitial(compared) || compared.waiting) return false;
  return !AsyncResult.isSuccess(compared) || compared.value.to === section.span.to;
};

/** How far the user is with a file: they have not reviewed it, or have, or it has changed since. */
export type ReviewState = "none" | "reviewed" | "changed";

/** A changed file as it is shown. */
export interface ShownFile {
  /** Of the file in its section, whatever is shown of it. */
  readonly key: string;
  readonly path: string;
  /** Before it was moved, also where only the changes since the review are shown. */
  readonly origPath: string | null;
  readonly kind: GitFileChangeKind;
  /** Null but among all changes, which are the ones to review. */
  readonly review: ReviewState | null;
  /** Only what has changed since the user reviewed the file. */
  readonly onlyNew: boolean;
  readonly open: boolean;
  /** The changes that are shown, and between which moments they are. */
  readonly changes: GitComparedFile;
  readonly span: GitSpan;
}

const conflictsIn = (status: Read<GitStatus>): ReadonlySet<string> =>
  new Set(
    AsyncResult.isSuccess(status)
      ? status.value.files.filter(({ unstaged }) => unstaged === "conflicted").map(({ path }) => path)
      : [],
  );

const isFileOpen = (key: string, file: GitComparedFile, review: ReviewState | null, model: Model) =>
  // One that is too long to be read with the others is opened only if the user wants it.
  model.files[key] ?? (review !== null && review !== "reviewed" && file.patch !== null);

export const fileKey = (section: Pick<ChangesSection, "key">, path: string): string => `${section.key}|${path}`;

/** The files of a section as they are shown, once they were compared. */
export const filesOf = (
  section: ChangesSection,
  comparison: GitComparison,
  { model, queries: { status, changes, sinceReview } }: FilesSource,
): ReadonlyArray<ShownFile> => {
  const reviews = new Map(
    section.heading === null && AsyncResult.isSuccess(changes)
      ? changes.value.reviews.map(({ path, changed }) => [path, changed ? "changed" : "reviewed"] as const)
      : [],
  );
  // Only the folder as it is now can have any, and no comparison tells of them.
  const conflicts =
    section.heading === null || section.heading._tag === "Uncommitted" ? conflictsIn(status) : new Set<string>();
  const newer = new Map(
    AsyncResult.isSuccess(sinceReview) ? sinceReview.value.files.map((file) => [file.path, file] as const) : [],
  );
  return comparison.files.map((file) => {
    const { path, origPath } = file;
    const key = fileKey(section, path);
    const review = section.heading === null ? (reviews.get(path) ?? "none") : null;
    const since = review === "changed" && !model.whole.includes(path) ? newer.get(path) : undefined;
    return {
      key,
      path,
      origPath,
      kind: conflicts.has(path) ? "conflicted" : file.kind,
      review,
      onlyNew: since !== undefined,
      open: isFileOpen(key, file, review, model),
      changes: since ?? file,
      span: spanOf(since !== undefined && AsyncResult.isSuccess(sinceReview) ? sinceReview.value : comparison),
    };
  });
};

/** The files of all open sections, as far as those were compared. */
export const openFiles = (source: FilesSource): ReadonlyArray<ShownFile> =>
  openSections(source).flatMap((section) => {
    const comparison = comparisonOf(section, source);
    return AsyncResult.isSuccess(comparison)
      ? filesOf(section, comparison.value, source).filter(({ open }) => open)
      : [];
  });

const aloneArgs = (path: string, { span, changes }: ShownFile): ComparisonArgs => ({
  path,
  ...span,
  files: [{ path: changes.path, origPath: changes.origPath }],
});

/** What to compare for the open files that there was no room for. */
export const aloneComparisons = (source: FilesSource): ReadonlyArray<ComparisonArgs> =>
  openFiles(source).flatMap((file) => (file.changes.patch === null ? [aloneArgs(source.path, file)] : []));

/** The file with its patch, which may have to be read alone. */
export const patchedFile = (file: ShownFile, { path, queries }: ChangesSource): Read<GitComparedFile> => {
  if (file.changes.patch !== null) return AsyncResult.success(file.changes);
  return AsyncResult.map(
    resultAt(queries.alone, aloneArgs(path, file)),
    ({ files }) => files.find((found) => found.path === file.changes.path) ?? { ...file.changes, patch: "" },
  );
};

/**
 * The files whose changes are shown without the user having opened them: the first one of what is open at first, so that
 * something is seen there, and the only one of any other turn or commit.
 */
export const filesOpenedAtFirst = (source: FilesSource): Readonly<Record<string, boolean>> => {
  const { model, queries } = source;
  const opened: Record<string, boolean> = {};
  for (const section of openSections(source)) {
    if (section.heading === null) continue;
    const comparison = comparisonOf(section, source);
    if (!AsyncResult.isSuccess(comparison)) continue;
    const { files } = comparison.value;
    const [first] = files;
    if (first === undefined || first.patch === null) continue;
    // Once one was opened or closed, it stays so as others come before it.
    if (files.some(({ path }) => model.files[fileKey(section, path)] !== undefined)) continue;
    if (files.length === 1 || isOpenAtFirst(section, queries.turns)) opened[fileKey(section, first.path)] = true;
  }
  return opened;
};
