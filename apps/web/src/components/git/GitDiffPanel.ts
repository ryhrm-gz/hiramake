import { DateTime, Effect, Option, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Subscription } from "effect/ui";
import { Html } from "effect/ui/html";
import { Tabs, VirtualListScrollTarget, type VirtualListScrollTo } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import type { FileContent, GitFileToPutBack, GitSpan } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { highlightUpdates } from "../../services/CodeHighlight";
import { type CommandError, ConfirmDiscardChanges, CopyText, failureMessage, ShowToast } from "../../services/Commands";
import {
  PutBackFiles,
  RefreshWorktreeGit,
  RetryComparisons,
  ReviewFile,
  WorktreeGitChanges,
  WorktreeGitCommits,
  WorktreeGitComparison,
  WorktreeGitStatus,
  WorktreeGitTurns,
  WorktreePastFile,
} from "../../services/GitQueries";
import { SelectionComment } from "../comment/SelectionComment";
import { CenterState, LoadingState, ReadFailure } from "../kit/CenterState";
import { ChangesHeader, ChangesTab, type ChangesSummary } from "./ChangesHeader";
import { ChangesList } from "./ChangesList";
import {
  type ChangesEnd,
  type ChangesRows,
  changesRows,
  fileRowKey,
  hasOpenGap,
  isPastTop,
  sectionRowKey,
  stickyTop,
} from "./lib/changeRows";
import { filePutBack, isOver, undoRequests } from "./lib/discards";
import {
  type ChangesPlace,
  ChangesTarget,
  ChangesView,
  type Discard,
  GitDiffPanelEvents,
  GitDiffPanelMessage,
  GitDiffPanelModel,
} from "./lib/GitDiffPanelModel";
import { lineTotals } from "./lib/lineTotals";
import {
  aloneComparisons,
  type ChangesSection,
  type ChangesSource,
  comparisonOf,
  failedComparisons,
  fileKey,
  filesOf,
  filesOpenedAtFirst,
  type FilesSource,
  firstComparison,
  isCompared,
  isSectionOpen,
  lastTurnOf,
  openFiles,
  otherComparisons,
  patchedFile,
  reviewComparison,
  type SectionFiles,
  sectionsOf,
  type ShownFile,
  turnKey,
  wholeSectionAction,
} from "./lib/shownChanges";

type H = Html.H<GitDiffPanelMessage>;

/** The panel's id: only the shown worktree's is there. */
const CHANGES_ID = "changes";

interface PanelState {
  readonly props: { readonly path: string };
  readonly model: GitDiffPanelModel;
  readonly queries: ChangesSource["queries"] & {
    readonly past: Component.KeyedResults<typeof WorktreePastFile>;
  };
}

const sourceOf = <Q>({
  props,
  model,
  queries,
}: {
  readonly props: { readonly path: string };
  readonly model: GitDiffPanelModel;
  readonly queries: Q;
}) => ({ path: props.path, model, queries });

/** The file as it was before the changes that are shown of it. */
const pastArgs = (path: string, { span, changes }: ShownFile) => ({
  path,
  at: span.from,
  file: changes.origPath ?? changes.path,
});

const GitDiffPanelDef = Html.component({
  name: "GitDiffPanel",
  props: Schema.Struct({
    path: Schema.String,
    connected: Schema.Boolean,
    /** Whether the panel is on screen: it reads nothing while it is not. */
    active: Schema.Boolean,
    /** The tab whose composer gets the comments; null without one. */
    composer: Schema.NullOr(Schema.String),
    /** Whether a turn runs in the worktree, whose files are the agent's as long. */
    atWork: Schema.Boolean,
    /** The turn that the user wants to see the changes of, or those of one file in it. */
    target: Schema.NullOr(ChangesTarget),
  }),
  model: GitDiffPanelModel,
  message: GitDiffPanelMessage,
  events: GitDiffPanelEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    /** Only for the files with conflicts. */
    status: {
      query: WorktreeGitStatus,
      args: ({ props }) => (props.connected && props.active ? { path: props.path } : undefined),
    },
    changes: {
      query: WorktreeGitChanges,
      args: ({ props, model }) =>
        props.connected && props.active && model.view === "all" ? { path: props.path } : undefined,
    },
    turns: {
      query: WorktreeGitTurns,
      args: ({ props, model }) =>
        props.connected && props.active && model.view === "turns" ? { path: props.path } : undefined,
      onChange: () => GitDiffPanelMessage.ReceivedTurns(),
    },
    commits: {
      query: WorktreeGitCommits,
      args: ({ props, model }) =>
        props.connected && props.active && model.view === "commits" ? { path: props.path } : undefined,
    },
    // Alone, so that what was compared a moment ago is there until its end has moved on.
    first: {
      query: WorktreeGitComparison,
      args: (state) => firstComparison(sourceOf(state)),
      onChange: () => GitDiffPanelMessage.ReceivedComparison(),
    },
    others: {
      queryMany: WorktreeGitComparison,
      args: (state) => otherComparisons(sourceOf(state)),
      onChange: () => GitDiffPanelMessage.ReceivedComparison(),
    },
    sinceReview: {
      query: WorktreeGitComparison,
      args: (state) => reviewComparison(sourceOf(state)),
      onChange: () => GitDiffPanelMessage.ReceivedComparison(),
    },
    alone: {
      queryMany: WorktreeGitComparison,
      args: (state) => aloneComparisons(sourceOf(state)),
    },
    past: {
      queryMany: WorktreePastFile,
      args: (state) => {
        const source = sourceOf(state);
        const { gaps } = state.model;
        if (gaps.length === 0) return [];
        return openFiles(source).flatMap((file) => {
          const patched = patchedFile(file, source);
          return AsyncResult.isSuccess(patched) && hasOpenGap(file, patched.value, gaps)
            ? [pastArgs(source.path, file)]
            : [];
        });
      },
    },
  },
});

const unread: AsyncResult.AsyncResult<FileContent, CommandError> = AsyncResult.initial(true);

/** The first section with its files, once they were compared: the only one whose changes can be thrown away. */
const firstSection = (
  source: FilesSource,
): (SectionFiles & { readonly section: ChangesSection; readonly span: GitSpan }) | undefined => {
  const section = sectionsOf(source)?.[0];
  const comparison = section === undefined ? undefined : comparisonOf(section, source);
  if (section === undefined || comparison === undefined || !AsyncResult.isSuccess(comparison)) return undefined;
  const { from, to } = comparison.value;
  return { section, span: { from, to }, ...filesOf(section, comparison.value, source) };
};

const firstFiles = (source: FilesSource): ReadonlyArray<ShownFile> => firstSection(source)?.files ?? [];

const endOf = (source: FilesSource): ChangesEnd | null => {
  const { changes, turns, commits } = source.queries;
  switch (source.model.view) {
    case "all": {
      const files = firstFiles(source);
      return AsyncResult.isSuccess(changes) && files.length > 0
        ? { _tag: "ToReview", files: files.filter(({ review }) => review !== "reviewed").length }
        : null;
    }
    case "turns":
      return AsyncResult.isSuccess(turns) && turns.value.truncated ? { _tag: "OlderLeftOut" } : null;
    case "commits": {
      if (!AsyncResult.isSuccess(commits)) return null;
      const { baseBranch, remote, truncated } = commits.value;
      if (truncated) return { _tag: "OlderLeftOut" };
      if (baseBranch !== null) return { _tag: "Base", baseBranch };
      return remote === null ? null : { _tag: "Pushed", remote };
    }
  }
};

const rowsOf = (state: PanelState): ChangesRows => {
  const source = sourceOf(state);
  return changesRows(sectionsOf(source) ?? [], {
    isOpen: (section) => isSectionOpen(section, source),
    comparisonOf: (section) => comparisonOf(section, source),
    filesOf: (section, comparison) => filesOf(section, comparison, source),
    patched: (file) => patchedFile(file, source),
    gaps: state.model.gaps,
    pastFile: (file) =>
      Option.match(state.queries.past.get(pastArgs(source.path, file)), {
        onNone: () => unread,
        onSome: ({ result }) => result,
      }),
    end: endOf(source),
  });
};

/** The same with another Model. */
const withModel = ({ props, queries }: PanelState, model: GitDiffPanelModel): PanelState => ({ props, model, queries });

/** A request that the list has not had yet, also for the place of the one `before`. */
const scrollToPlace = (before: VirtualListScrollTo | null, { key, offset }: ChangesPlace): VirtualListScrollTo => ({
  target: VirtualListScrollTarget.Key({ key, offset }),
  align: "start",
  id: typeof before?.id === "number" ? before.id + 1 : 1,
});

/**
 * Brings the row `to` to the top if the heading `from`, which was pressed there, is above it, so that what comes after it
 * is seen and not what was far below.
 */
const scrollAfterFold = (state: PanelState, from: string, to: string = from): VirtualListScrollTo | null => {
  const { model } = state;
  const { rows } = rowsOf(state);
  const hasSections = model.view !== "all";
  const row = rows.find(({ key }) => key === to);
  if (row === undefined || !isPastTop(rows, from, model.places[model.view], hasSections)) return model.scrollTo;
  return scrollToPlace(model.scrollTo, { key: to, offset: -stickyTop(row, hasSections) });
};

const without = <A>(record: Readonly<Record<string, A>>, key: string): Readonly<Record<string, A>> => {
  const { [key]: _, ...rest } = record;
  return rest;
};

/** Where the user was in the list, for when it is drawn again. */
const backToPlace = ({ scrollTo, places }: GitDiffPanelModel, view: ChangesView): VirtualListScrollTo | null => {
  const place = places[view];
  return place === null ? null : scrollToPlace(scrollTo, place);
};

export const atFirst: GitDiffPanelModel = {
  view: "all",
  sections: {},
  files: {},
  gaps: [],
  whole: [],
  discards: [],
  lastDiscard: 0,
  places: { all: null, turns: null, commits: null },
  scrollTo: null,
  target: null,
  lastTurn: null,
  now: null,
  highlighted: 0,
};

/** Opens the turn of `target`, and its file if one is meant. The list goes there once both are read (`atTarget`). */
const towards = (model: GitDiffPanelModel, target: ChangesTarget): GitDiffPanelModel => {
  const key = turnKey(target);
  return {
    ...model,
    view: "turns",
    sections: { ...model.sections, [key]: true },
    files: target.file === null ? model.files : { ...model.files, [fileKey({ key }, target.file)]: true },
    scrollTo: model.view === "turns" ? model.scrollTo : backToPlace(model, "turns"),
    target,
  };
};

/**
 * Brings the file of the target to the top, or the heading of its turn where that is meant or has no such file. As long
 * as they may still be read, the target stays. A turn that is not among those listed leaves the list where it is.
 */
const atTarget = (state: PanelState): GitDiffPanelModel => {
  const { model, queries } = state;
  const { target } = model;
  if (target === null) return model;
  const { rows } = rowsOf(state);
  const key = turnKey(target);
  const goTo = (rowKey: string): GitDiffPanelModel | null => {
    const row = rows.find((row) => row.key === rowKey);
    return row === undefined
      ? null
      : {
          ...model,
          target: null,
          scrollTo: scrollToPlace(model.scrollTo, { key: rowKey, offset: -stickyTop(row, true) }),
        };
  };
  const reached = goTo(target.file === null ? sectionRowKey(key) : fileRowKey(fileKey({ key }, target.file)));
  if (reached !== null) return reached;
  if (!AsyncResult.isSuccess(queries.turns) || queries.turns.waiting) return model;
  const section = sectionsOf(state)?.find((section) => section.key === key);
  if (section !== undefined && !isCompared(section, sourceOf(state))) return model;
  return goTo(sectionRowKey(key)) ?? { ...model, target: null };
};

type NewDiscard = Pick<Discard, "section" | "from" | "path" | "origPath" | "lines" | "onlyNew" | "withAll" | "seen">;

/** The Model with these too, and their ids. */
const withDiscards = (model: GitDiffPanelModel, added: ReadonlyArray<NewDiscard>) => {
  const discards = added.map((discard, index) => ({
    ...discard,
    id: model.lastDiscard + index + 1,
    state: "discarding" as const,
    undo: null,
  }));
  return {
    ids: discards.map(({ id }) => id),
    model: {
      ...model,
      discards: [...model.discards, ...discards],
      lastDiscard: model.lastDiscard + discards.length,
    },
  };
};

const withChanged = (
  discards: ReadonlyArray<Discard>,
  ids: ReadonlyArray<number>,
  change: (discard: Discard) => Discard,
): ReadonlyArray<Discard> => discards.map((discard) => (ids.includes(discard.id) ? change(discard) : discard));

/**
 * The same, now that the server has done its part and the folder is what it was at `to`. What is shown is from before
 * that, as it is only read again.
 */
const withDone = (
  state: PanelState,
  ids: ReadonlyArray<number>,
  to: string,
  change: Pick<Discard, "state"> & Partial<Pick<Discard, "undo">>,
): ReadonlyArray<Discard> => {
  const first = firstSection(sourceOf(state));
  return withChanged(state.model.discards, ids, (discard) => {
    const shown =
      first?.section.key !== discard.section
        ? undefined
        : (first.files.find(({ path }) => path === discard.path)?.span.to ?? first.span.to);
    // In another view nothing is shown of it. What was thrown away and is there again is then from before `to` as it was
    // in between, and not as it was at first, which is what the folder is again.
    const seen = [shown, discard.undo?.to].find((moment) => moment !== undefined && moment !== to);
    return { ...discard, ...change, seen: seen ?? discard.seen };
  });
};

/** Without those of which there is nothing to tell any more, as far as what is shown says so. */
const withoutOver = (state: PanelState): ReadonlyArray<Discard> => {
  const { discards } = state.model;
  if (discards.length === 0) return discards;
  const source = sourceOf(state);
  const section = sectionsOf(source)?.[0];
  const comparison = section === undefined ? undefined : comparisonOf(section, source);
  if (section === undefined || comparison === undefined || !AsyncResult.isSuccess(comparison)) return discards;
  const { files } = filesOf(section, comparison.value, { ...source, model: { ...state.model, discards: [] } });
  const fileAt = (path: string) => files.find((file) => file.path === path);
  return discards.filter(
    (discard) => discard.section !== section.key || !isOver(discard, fileAt(discard.path), comparison.value.to),
  );
};

/** Has the server throw away what differs, and then says so of the discards with these ids. */
const discarding = (
  ids: ReadonlyArray<number>,
  args: GitSpan & { readonly path: string; readonly files: ReadonlyArray<GitFileToPutBack> | null },
) =>
  PutBackFiles.make(args).pipe(
    Command.match({
      onSuccess: (undo) => GitDiffPanelMessage.SucceededDiscard({ ids, undo }),
      onFailure: ({ message }) => GitDiffPanelMessage.FailedDiscard({ ids, message }),
    }),
  );

/** Has the server put back what was thrown away. */
const undoing = (path: string, { ids, span, files }: ReturnType<typeof undoRequests>[number]) =>
  PutBackFiles.make({ path, ...span, files }).pipe(
    Command.match({
      onSuccess: ({ to }) => GitDiffPanelMessage.SucceededUndoDiscard({ ids, to }),
      onFailure: ({ message }) => GitDiffPanelMessage.FailedUndoDiscard({ ids, message }),
    }),
  );

/**
 * What changed in the worktree: everything, or turn by turn, or commit by commit, with the diffs in one list.
 *
 * ```
 * section panel (the kit's Tabs)
 * ├─ SelectionComment (while there is a composer)
 * ├─ ChangesHeader └─ ChangesTab (one per view)
 * └─ div  LoadingState | ReadFailure | CenterState (nothing changed) | ChangesList
 * ```
 */
export const GitDiffPanelNoDeps = GitDiffPanelDef.make({
  init: ($) => ($.props.target === null ? atFirst : towards(atFirst, $.props.target)),
  onPropsChange: ({ active, target, atWork }, previous) => {
    if (target !== null && target.count !== previous.target?.count) {
      return GitDiffPanelMessage.ReceivedTarget({ target });
    }
    if (previous.active && !active) return GitDiffPanelMessage.LeftScreen();
    return atWork && !previous.atWork ? GitDiffPanelMessage.AgentStarted() : undefined;
  },
  subscriptions: ({ props: { active }, model: { view } }) => [
    active &&
      view !== "all" &&
      Subscription.make(
        "clock",
        Stream.tick("1 minute").pipe(
          Stream.mapEffect(() =>
            Effect.map(DateTime.now, (now) => GitDiffPanelMessage.Ticked({ now: DateTime.formatIso(now) })),
          ),
        ),
      ),
    active &&
      Subscription.make(
        "highlights",
        highlightUpdates().pipe(Stream.map((highlighted) => GitDiffPanelMessage.Highlighted({ highlighted }))),
      ),
  ],
  update: {
    PickedView: ($, { view }) =>
      view === $.model.view ? $.model : $.evolve({ view, scrollTo: backToPlace($.model, view), target: null }),
    ReceivedTarget: ($, { target }) => $.set(atTarget(withModel($, towards($.model, target)))),
    Ticked: ($, { now }) => $.evolve({ now }),
    Highlighted: ($, { highlighted }) => $.evolve({ highlighted }),
    ReceivedTurns: ($) => {
      const { lastTurn, places, sections } = $.model;
      const next = lastTurnOf($.queries.turns);
      if (next === null || next === lastTurn) return $.set(atTarget($));
      // The turn before closes as another one begins, but not while the user is in the midst of it.
      const isRead = lastTurn !== null && places.turns !== null && places.turns.key !== sectionRowKey(lastTurn);
      return $.set(
        atTarget(
          withModel($, {
            ...$.model,
            lastTurn: next,
            sections: isRead && sections[lastTurn] === undefined ? { ...sections, [lastTurn]: true } : sections,
          }),
        ),
      );
    },
    ReceivedComparison: ($) => {
      const opened = filesOpenedAtFirst(sourceOf($));
      const files = Object.keys(opened).length === 0 ? $.model.files : { ...$.model.files, ...opened };
      return $.set(atTarget(withModel($, { ...$.model, files, discards: withoutOver($) })));
    },
    ToggledSection: ($, { key }) => {
      const source = sourceOf($);
      const section = sectionsOf($)?.find((section) => section.key === key);
      if (section === undefined) return $.model;
      const next = { ...$.model, sections: { ...$.model.sections, [key]: !isSectionOpen(section, source) } };
      return $.set({
        ...next,
        target: null,
        files: { ...next.files, ...filesOpenedAtFirst({ ...source, model: next }) },
        scrollTo: scrollAfterFold($, sectionRowKey(key)),
      });
    },
    ToggledAllSections: ($, { open }) => {
      const sections = sectionsOf($) ?? [];
      return $.evolve({
        sections: { ...$.model.sections, ...Object.fromEntries(sections.map(({ key }) => [key, open])) },
        target: null,
      });
    },
    ToggledFile: ($, { key }) => {
      const row = rowsOf($).rows.find((row) => row.key === fileRowKey(key));
      if (row?._tag !== "File") return $.model;
      return $.evolve({
        files: { ...$.model.files, [key]: !row.file.open },
        target: null,
        scrollTo: scrollAfterFold($, fileRowKey(key)),
      });
    },
    ToggledReview: ($, { key, reviewed }) => {
      const files = firstFiles(sourceOf($));
      const index = files.findIndex((file) => file.key === key);
      const file = files[index];
      const { changes } = $.queries;
      if (file === undefined || !AsyncResult.isSuccess(changes)) return $.model;
      const next = files.slice(index + 1).find(({ open, review }) => open && review !== "reviewed") ?? file;
      return $.evolve({
        // From now on it is open or closed as the review says.
        files: without($.model.files, key),
        whole: $.model.whole.filter((path) => path !== file.path),
        scrollTo: reviewed ? scrollAfterFold($, fileRowKey(key), fileRowKey(next.key)) : $.model.scrollTo,
      }).run(
        ReviewFile.make({
          path: $.props.path,
          file: file.path,
          // Of all its changes, also where only the new ones are shown.
          from: changes.value.from,
          to: file.span.to,
          reviewed,
        }).pipe(
          Command.match({
            onSuccess: () => Component.noop,
            onFailure: (err) => GitDiffPanelMessage.FailedReview({ message: err.message }),
          }),
        ),
      );
    },
    FailedReview: ($, { message }) =>
      $.run(ShowToast.make({ id: "review", title: t()("diff.reviewFailed"), description: message })),
    ToggledWhole: ($, { file }) =>
      $.evolve({
        whole: (whole) => (whole.includes(file) ? whole.filter((path) => path !== file) : [...whole, file]),
      }),
    ClickedDiscard: ($, { key, lines }) => {
      const first = firstSection(sourceOf($));
      const file = first?.files.find((file) => file.key === key);
      if ($.props.atWork || first === undefined || file === undefined || file.discardsTo === null) return $.model;
      const { changes, onlyNew, span } = file;
      // What is a copy of another file leaves that one alone.
      const origPath = changes.kind === "renamed" ? changes.origPath : null;
      const { section } = first;
      const { ids, model } = withDiscards($.model, [
        {
          section: section.key,
          from: section.span.from,
          path: file.path,
          origPath: lines === null ? origPath : null,
          lines,
          onlyNew,
          withAll: false,
          seen: span.to,
        },
      ]);
      const request = { path: changes.path, origPath: lines === null ? origPath : changes.origPath, lines };
      return $.set(
        lines !== null
          ? model
          : {
              ...model,
              // Once only what was reviewed is left of it, it is closed as any other such file.
              files: onlyNew ? without(model.files, key) : model.files,
              target: null,
              scrollTo: scrollAfterFold($, fileRowKey(key)),
            },
      ).run(discarding(ids, { path: $.props.path, ...span, files: [request] }));
    },
    ClickedDiscardAll: ($) => {
      const first = firstSection(sourceOf($));
      if ($.props.atWork || first === undefined || wholeSectionAction(first.section, first) !== "discard") {
        return $.model;
      }
      return $.run(
        Command.map(
          ConfirmDiscardChanges.make({ files: first.section.heading?.files ?? first.files.length }),
          (confirmed) => GitDiffPanelMessage.ConfirmedDiscardAll({ confirmed }),
        ),
      );
    },
    ConfirmedDiscardAll: ($, { confirmed }) => {
      const first = confirmed ? firstSection(sourceOf($)) : undefined;
      if ($.props.atWork || first === undefined || wholeSectionAction(first.section, first) !== "discard") {
        return $.model;
      }
      const { section, span, files } = first;
      const { ids, model } = withDiscards(
        $.model,
        files.map(({ path, changes }) => ({
          section: section.key,
          from: section.span.from,
          path,
          origPath: changes.kind === "renamed" ? changes.origPath : null,
          lines: null,
          onlyNew: false,
          withAll: true,
          seen: span.to,
        })),
      );
      return $.set({ ...model, target: null, scrollTo: scrollAfterFold($, sectionRowKey(section.key)) }).run(
        discarding(ids, { path: $.props.path, ...span, files: null }),
      );
    },
    SucceededDiscard: ($, { ids, undo }) =>
      $.evolve({ discards: withDone($, ids, undo.to, { state: "discarded", undo }) }),
    FailedDiscard: ($, { ids, message }) =>
      $.evolve({ discards: (discards) => discards.filter(({ id }) => !ids.includes(id)) }).run(
        ShowToast.make({ id: "discard", title: t()("diff.discardFailed"), description: message }),
        // What is shown may be from before the files changed.
        RefreshWorktreeGit.make({ path: $.props.path }),
      ),
    ClickedUndoDiscard: ($, { id }) => {
      const discard = $.model.discards.find((discard) => discard.id === id);
      if ($.props.atWork || discard?.state !== "discarded" || discard.undo === null) return $.model;
      const ids = [id];
      return $.evolve({
        discards: (discards) => withChanged(discards, ids, (discard) => ({ ...discard, state: "returning" })),
      }).run(undoing($.props.path, { ids, span: discard.undo, files: [filePutBack(discard)] }));
    },
    ClickedUndoDiscardAll: ($) => {
      const first = firstSection(sourceOf($));
      if ($.props.atWork || first === undefined || wholeSectionAction(first.section, first) !== "undo") return $.model;
      const requests = undoRequests(first.discarded.map(({ discard }) => discard));
      const ids = requests.flatMap(({ ids }) => ids);
      return $.evolve({
        discards: (discards) => withChanged(discards, ids, (discard) => ({ ...discard, state: "returning" })),
      }).run(...requests.map((request) => undoing($.props.path, request)));
    },
    SucceededUndoDiscard: ($, { ids, to }) => {
      const first = firstSection(sourceOf($));
      return $.evolve({
        discards:
          // It is there again already.
          first?.span.to === to
            ? $.model.discards.filter(({ id }) => !ids.includes(id))
            : withDone($, ids, to, { state: "returned" }),
      });
    },
    FailedUndoDiscard: ($, { ids, message }) =>
      $.evolve({
        discards: (discards) => withChanged(discards, ids, (discard) => ({ ...discard, state: "discarded" })),
      }).run(
        ShowToast.make({ id: "discard", title: t()("diff.undoDiscardFailed"), description: message }),
        RefreshWorktreeGit.make({ path: $.props.path }),
      ),
    AgentStarted: ($) => $.evolve({ discards: [] }),
    OpenedGap: ($, { key }) => $.evolve({ gaps: (gaps) => [...gaps, key] }),
    Scrolled: ($, { place }) => $.evolve({ places: { ...$.model.places, [$.model.view]: place } }),
    LeftScreen: ($) => $.evolve({ scrollTo: backToPlace($.model, $.model.view), target: null, discards: [] }),
    ClickedRefresh: ($) =>
      $.run(
        RefreshWorktreeGit.make({ path: $.props.path }),
        RetryComparisons.make({
          comparisons: failedComparisons(sourceOf($)),
          pastFiles: $.queries.past.flatMap(({ args, result }) => (AsyncResult.isFailure(result) ? [args] : [])),
        }),
      ),
    ClickedCopyPath: ($, { file }) =>
      $.run(
        CopyText.make({ text: file }).pipe(
          Command.match({
            onSuccess: ({ text }) => GitDiffPanelMessage.SucceededCopyPath({ file: text }),
            onFailure: (err) => GitDiffPanelMessage.FailedCopyPath({ message: err.message }),
          }),
        ),
      ),
    SucceededCopyPath: ($, { file }) =>
      $.run(ShowToast.make({ id: "copied-path", title: t()("app.copiedPath"), description: file })),
    FailedCopyPath: ($, { message }) => $.run(ShowToast.make({ id: "copied-path", title: message })),
    Commented: ($, comment) => $.emit(GitDiffPanelEvents.Commented(comment)),
  },
  view: (h, model) => {
    const lang = h.reads.lang;
    const { view } = model;
    const { composer, connected } = h.props;
    const body = shownView(h, model);
    const comment =
      composer !== null &&
      SelectionComment(h, {
        key: "comment",
        props: { source: { _tag: "Area", id: CHANGES_ID }, composer },
        onEmit: { Commented: (comment) => GitDiffPanelMessage.Commented(comment) },
      });
    const state = { props: h.props, model, queries: h.queries };
    const summary = summaryOf(state);
    const listed = listOf(state);
    const refreshing = h.isRunning(RefreshWorktreeGit) || (AsyncResult.isSuccess(listed) && listed.waiting);
    return Tabs(h, {
      key: "views",
      props: { value: view, tabs: ChangesView.literals.map((value) => ({ value })) },
      onEmit: {
        Selected: ({ value }) =>
          Schema.is(ChangesView)(value) ? GitDiffPanelMessage.PickedView({ view: value }) : undefined,
      },
      view: (tabs) =>
        tabs
          .root(
            h.section
              .attrs({ id: CHANGES_ID, "aria-label": t(lang)("common.toolChanges") })
              .class("flex-1 min-h-0 flex flex-col overflow-hidden"),
          )
          .children(
            comment,
            ChangesHeader(h, {
              tabs: tabs
                .list(h.div.class("shrink-0 flex gap-0.5 -ml-1.5"))
                .children(
                  ChangesView.literals.map((value) =>
                    tabs.tab({ element: ChangesTab(h, value, lang).key(value), value }),
                  ),
                ),
              summary,
              connected,
              refreshing,
              language: lang,
            }),
            tabs
              .panel({ element: h.div.key(view).class("flex-1 min-h-0 flex flex-col outline-none"), value: view })
              ?.children(body),
          ),
    });
  },
});

/** What the view that is shown is listed from. */
const listOf = ({ model, queries }: PanelState): AsyncResult.AsyncResult<unknown, CommandError> =>
  ({ all: queries.changes, turns: queries.turns, commits: queries.commits })[model.view];

const summaryOf = (state: PanelState): ChangesSummary | null => {
  const source = sourceOf(state);
  if (state.model.view === "all") {
    const files = firstFiles(source);
    if (files.length === 0) return null;
    const [section] = sectionsOf(source) ?? [];
    const comparison = section === undefined ? undefined : comparisonOf(section, source);
    const compared = comparison !== undefined && AsyncResult.isSuccess(comparison) ? comparison.value.files : [];
    return {
      _tag: "Review",
      reviewed: files.filter(({ review }) => review === "reviewed").length,
      files: files.length,
      ...lineTotals(compared),
    };
  }
  const sections = sectionsOf(source) ?? [];
  return sections.length === 0
    ? null
    : { _tag: "Sections", allOpen: sections.every((section) => isSectionOpen(section, source)) };
};

/** The list of the view that is shown, once what is in it is read. */
const shownView = GitDiffPanelDef.fragment((h, model: GitDiffPanelModel) => {
  const lang = h.reads.lang;
  const { connected } = h.props;
  const state = { props: h.props, model, queries: h.queries };
  const sections = sectionsOf(state);
  const listed = listOf(state);
  // All changes have no heading to stand there meanwhile.
  const all = model.view === "all" && sections?.[0] !== undefined ? comparisonOf(sections[0], sourceOf(state)) : null;
  const failed = AsyncResult.isFailure(listed) ? listed : all !== null && AsyncResult.isFailure(all) ? all : null;
  if (failed !== null) {
    return ReadFailure(h, {
      heading: t(lang)("diff.loadFailed"),
      text: failureMessage(failed.cause),
      connected,
      onRetry: GitDiffPanelMessage.ClickedRefresh(),
      language: lang,
    });
  }
  if (sections === null || (all !== null && !AsyncResult.isSuccess(all))) {
    return connected
      ? LoadingState(h, t(lang)("diff.loading"))
      : CenterState(h, { text: t(lang)("common.waitingForServer") });
  }
  const first = all === null ? undefined : firstSection(sourceOf(state));
  const isEmpty =
    first === undefined ? sections.length === 0 : first.files.length === 0 && first.discarded.length === 0;
  if (isEmpty) return NothingChanged(h, model.view, baseBranchOf(state), lang);
  return ChangesList(h, {
    view: model.view,
    list: rowsOf(state),
    scrollTo: model.scrollTo,
    now: model.now,
    atWork: h.props.atWork,
    language: lang,
  });
});

/** By what the view has read, as the other views' are not. */
const baseBranchOf = ({ model, queries: { changes, commits } }: PanelState): string | null => {
  if (model.view === "commits") return AsyncResult.isSuccess(commits) ? commits.value.baseBranch : null;
  return AsyncResult.isSuccess(changes) ? changes.value.baseBranch : null;
};

const NothingChanged = (h: H, view: ChangesView, baseBranch: string | null, language: Language | undefined) => {
  const tr = t(language);
  switch (view) {
    case "all":
      return CenterState(h, {
        heading: tr("diff.noChangesHeading"),
        text: baseBranch === null ? tr("diff.noUncommittedText") : tr("diff.noChangesText", { baseBranch }),
      });
    case "turns":
      return CenterState(h, { heading: tr("diff.noTurnsHeading"), text: tr("diff.noTurnsText") });
    case "commits":
      // Without a base branch only the commits that are not pushed are listed, so there may be others.
      return baseBranch === null
        ? CenterState(h, { heading: tr("diff.noChangesHeading"), text: tr("diff.noUnpushedText") })
        : CenterState(h, { heading: tr("diff.noCommitsHeading"), text: tr("diff.noCommitsText") });
  }
};
