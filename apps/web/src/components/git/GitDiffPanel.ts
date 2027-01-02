import { DateTime, Effect, Option, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Subscription } from "effect/ui";
import { Html } from "effect/ui/html";
import { Tabs, VirtualListScrollTarget, type VirtualListScrollTo } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import type { FileContent } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { highlightUpdates } from "../../services/CodeHighlight";
import { type CommandError, CopyText, failureMessage, ShowToast } from "../../services/Commands";
import {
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
import {
  type ChangesPlace,
  ChangesTarget,
  ChangesView,
  GitDiffPanelEvents,
  GitDiffPanelMessage,
  GitDiffPanelModel,
} from "./lib/GitDiffPanelModel";
import { lineTotals } from "./lib/lineTotals";
import {
  aloneComparisons,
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
  sectionsOf,
  type ShownFile,
  turnKey,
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

/** The files of the first section, once they were compared. */
const firstFiles = (source: FilesSource): ReadonlyArray<ShownFile> => {
  const section = sectionsOf(source.model.view, source.queries)?.[0];
  if (section === undefined) return [];
  const comparison = comparisonOf(section, source);
  return AsyncResult.isSuccess(comparison) ? filesOf(section, comparison.value, source) : [];
};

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
  return changesRows(sectionsOf(state.model.view, state.queries) ?? [], {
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

const atFirst: GitDiffPanelModel = {
  view: "all",
  sections: {},
  files: {},
  gaps: [],
  whole: [],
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
  const section = sectionsOf("turns", queries)?.find((section) => section.key === key);
  if (section !== undefined && !isCompared(section, sourceOf(state))) return model;
  return goTo(sectionRowKey(key)) ?? { ...model, target: null };
};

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
  onPropsChange: ({ active, target }, previous) => {
    if (target !== null && target.count !== previous.target?.count) {
      return GitDiffPanelMessage.ReceivedTarget({ target });
    }
    return previous.active && !active ? GitDiffPanelMessage.LeftScreen() : undefined;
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
      const { model } = $;
      const files = Object.keys(opened).length === 0 ? model.files : { ...model.files, ...opened };
      return $.set(atTarget(withModel($, files === model.files ? model : { ...model, files })));
    },
    ToggledSection: ($, { key }) => {
      const source = sourceOf($);
      const section = sectionsOf($.model.view, $.queries)?.find((section) => section.key === key);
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
      const sections = sectionsOf($.model.view, $.queries) ?? [];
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
    OpenedGap: ($, { key }) => $.evolve({ gaps: (gaps) => [...gaps, key] }),
    Scrolled: ($, { place }) => $.evolve({ places: { ...$.model.places, [$.model.view]: place } }),
    LeftScreen: ($) => $.evolve({ scrollTo: backToPlace($.model, $.model.view), target: null }),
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
    const [section] = sectionsOf("all", state.queries) ?? [];
    const comparison = section === undefined ? undefined : comparisonOf(section, source);
    const compared = comparison !== undefined && AsyncResult.isSuccess(comparison) ? comparison.value.files : [];
    return {
      _tag: "Review",
      reviewed: files.filter(({ review }) => review === "reviewed").length,
      files: files.length,
      ...lineTotals(compared),
    };
  }
  const sections = sectionsOf(state.model.view, state.queries) ?? [];
  return sections.length === 0
    ? null
    : { _tag: "Sections", allOpen: sections.every((section) => isSectionOpen(section, source)) };
};

/** The list of the view that is shown, once what is in it is read. */
const shownView = GitDiffPanelDef.fragment((h, model: GitDiffPanelModel) => {
  const lang = h.reads.lang;
  const { connected } = h.props;
  const state = { props: h.props, model, queries: h.queries };
  const sections = sectionsOf(model.view, h.queries);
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
  const isEmpty = all !== null ? firstFiles(sourceOf(state)).length === 0 : sections.length === 0;
  if (isEmpty) return NothingChanged(h, model.view, baseBranchOf(state), lang);
  return ChangesList(h, {
    view: model.view,
    list: rowsOf(state),
    scrollTo: model.scrollTo,
    now: model.now,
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
