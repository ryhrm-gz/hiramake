import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { ProviderKind } from "@hiramake/protocol";
import { ComposerAgent, TerminalName, ThreadName } from "@hiramake/protocol/window";
import { AppLocale, t } from "../../services/AppLanguage";
import { WorktreeFileList } from "../../services/FileQueries";
import { LiveThread } from "../../state/LiveThread";
import { TimelineItem, type UserMessageItem } from "../../state/Timeline";
import { FileReference } from "../files/lib/fileReferences";
import { TurnPlace } from "../git/lib/GitDiffPanelModel";
import { defineIcon } from "../icon/Icon";
import { CenterState, LoadingState } from "../kit/CenterState";
import { floatingIconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { ActivityGroup } from "./ActivityGroup";
import { CodeCopyTip } from "./CodeCopyTip";
import { isActiveEntry, isNote, type TimelineEntry, timelineEntries } from "./lib/activity";
import { anyMayNameFiles, filesNamedInReply } from "./lib/fileNames";
import { ForwardedReply } from "./lib/forwarding";
import { KeepAtEnd } from "./lib/KeepAtEnd";
import { ObserveNearViewport } from "./lib/ObserveNearViewport";
import { isSubagentAtWork, ownItems, subagentItems, subagentSteps } from "./lib/subagents";
import { arrivingCardClass, risingEntriesClass, threadColumnClass, timelineId } from "./lib/styles";
import { threadsNamedIn } from "./lib/threadNames";
import { terminalsNamedIn } from "../terminal/lib/terminalNames";
import { projectPartOf, TimelineProject } from "../project/lib/threadProject";
import { TimelineItemView } from "./TimelineItem";
import arrowDownSvg from "@hiramake/design/icons/arrow-down.svg" with { type: "text" };

const DownIcon = defineIcon(arrowDownSvg);

const noFiles: ReadonlyArray<string> = [];

/** Number of trailing timeline entries rendered initially so long threads stay light in DOM memory. */
export const INITIAL_VISIBLE_ENTRIES = 40;
/** Number of additional earlier entries revealed each time the user scrolls near the top. */
const LOAD_MORE_ENTRIES = 30;
/** Extra entries kept before trimming when scrolling back to the bottom, so small streams don't thrash. */
const TRIM_BUFFER = 20;

/** The entry id to begin rendering from so only the trailing `INITIAL_VISIBLE_ENTRIES` are mounted. */
const trailingStartId = (entries: ReadonlyArray<TimelineEntry>): string | null =>
  entries.length > INITIAL_VISIBLE_ENTRIES ? entries[entries.length - INITIAL_VISIBLE_ENTRIES]!.id : null;

/** The index in `entries` corresponding to `startId`, falling back cleanly if that entry was rewound or merged. */
const startIndexOf = (entries: ReadonlyArray<TimelineEntry>, startId: string | null): number => {
  if (startId === null) return 0;
  const index = entries.findIndex((entry) => entry.id === startId);
  return index >= 0 ? index : Math.max(0, entries.length - INITIAL_VISIBLE_ENTRIES);
};

const TimelineListMessage = UiSchema.TaggedEnum({
  /** `sent`: with a message of the user's own among what came. */
  AppendedTimeline: { sent: Schema.Boolean },
  /** Another thread is shown in its place, as that of a subagent. */
  HidTimeline: {},
  ReachedEnd: {},
  LeftEnd: {},
  ClickedLatest: {},
  SawEarlierSentinel: { near: Schema.Boolean },
  ClickedSubagent: { toolUseId: Schema.String },
  ClickedDelegate: { threadId: Schema.String },
  ClickedThread: { threadId: Schema.String },
  ClickedFile: { reference: FileReference },
  ClickedChanges: TurnPlace.fields,
  Forwarded: ForwardedReply.fields,
  ClickedRewind: { turnId: Schema.String, text: Schema.String },
});
type TimelineListMessage = typeof TimelineListMessage.Type;

export const TimelineEvents = UiSchema.TaggedEnum({
  OpenedSubagent: { toolUseId: Schema.String },
  OpenedDelegate: { threadId: Schema.String },
  /** One that a message names, or has a reply of. */
  OpenedThread: { threadId: Schema.String },
  /** One that a reply names, or that a turn changed. */
  OpenedFile: { reference: FileReference },
  /** What a turn changed, or one file of it. */
  OpenedChanges: TurnPlace.fields,
  Forwarded: ForwardedReply.fields,
  /** The thread is to go back to before the turn `turnId`, which began with the message `text`. */
  RequestedRewind: { turnId: Schema.String, text: Schema.String },
});

/**
 * Whether a thread can go back to before the message: one that the user wrote, and that began its turn. The server
 * keeps what the folder was only then.
 */
const beganTurn = ({ steered, fromThread, delegated, gitAction, request }: UserMessageItem): boolean =>
  steered !== true &&
  fromThread === undefined &&
  delegated !== true &&
  gitAction === undefined &&
  request === undefined;

const countSent = (items: ReadonlyArray<TimelineItem>): number =>
  items.reduce((count, item) => (item._tag === "UserMessage" ? count + 1 : count), 0);

/**
 * The thread's items, opened at the last one and kept there as more come (`KeepAtEnd`), unless the user reads something
 * further up. They stand on the composer: few of them leave the room above them empty, and a new one rises from below
 * and pushes the others up. What the agent does and says on its way to a reply is one entry, which grows in place.
 *
 * ```
 * div
 * ├─ div timeline  KeepAtEnd
 * │  └─ div
 * │     └─ div column
 * │        └─ TimelineItemView | ActivityGroup (one per entry) | div timeline-empty (not in a project)
 * ├─ EdgeFade (top, bottom)
 * ├─ LatestButton (while the end is out of view)
 * └─ CodeCopyTip (while it is on screen)
 * ```
 */
export const TimelineList = Html.component({
  name: "TimelineList",
  props: Schema.Struct({
    /** The thread they are in. Without one, a reply can't be forwarded. */
    threadId: Schema.optional(Schema.String),
    items: Schema.Array(TimelineItem),
    /** What each subagent at work does right now (`subagentSteps`). */
    steps: Schema.Record(Schema.String, Schema.String),
    provider: ProviderKind,
    cwd: Schema.String,
    /** The turn that runs in the thread, if one does. */
    activeTurnId: Schema.NullOr(Schema.String),
    /** The models that a message can name. */
    mentionable: Schema.Array(ComposerAgent),
    /** The threads that a message can name. */
    threads: Schema.optional(Schema.Array(ThreadName)),
    /** The terminals that a message can name. */
    terminals: Schema.optional(Schema.Array(TerminalName)),
    /** The files in `cwd`, which a reply can name. */
    files: Schema.optional(Schema.Array(Schema.String)),
    /** Whether it is the one on screen, which alone has the `timelineId` of its thread. */
    shown: Schema.Boolean,
    /** Whether the thread can go back to before one of its messages, while no turn runs. */
    rewindable: Schema.optional(Schema.Boolean),
    /** Whether its worktree was removed, so that what a turn changed there can't be opened. */
    archived: Schema.optional(Schema.Boolean),
    /** What the thread shows of the project it is of. */
    project: Schema.optional(TimelineProject),
  }),
  model: Schema.Struct({
    /** Whether entries rise into place as they are drawn: not those of a conversation that is only opened. */
    rising: Schema.Boolean,
    atEnd: Schema.Boolean,
    /** How many times the timeline was sent back to its end. */
    returns: Schema.Int,
    /** First rendered entry id (null renders from the beginning). Anchored by id so appends never shift reading position. */
    startId: Schema.NullOr(Schema.String),
  }),
  message: TimelineListMessage,
  events: TimelineEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  // A thread is first shown once its first message is sent, so that one has only just arrived.
  init: ($) => {
    const entries = timelineEntries($.props.items, $.props.activeTurnId);
    return {
      rising: entries.length <= 1,
      atEnd: true,
      returns: 0,
      startId: trailingStartId(entries),
    };
  },
  onPropsChange: (props, prev) =>
    prev.shown && !props.shown
      ? TimelineListMessage.HidTimeline()
      : timelineEntries(props.items, props.activeTurnId).length > timelineEntries(prev.items, prev.activeTurnId).length
        ? TimelineListMessage.AppendedTimeline({ sent: countSent(props.items) > countSent(prev.items) })
        : undefined,
  update: {
    // All of them would rise once it is shown again. Leave `startId` intact so nothing the user reads ever shifts.
    AppendedTimeline: ($, { sent }) => $.evolve({ rising: $.props.shown, returns: $.model.returns + (sent ? 1 : 0) }),
    // Keep `startId` when hiding for a subagent or delegate so returning restores the user's exact reading position.
    HidTimeline: ($) => $.evolve({ rising: false }),
    ReachedEnd: ($) => {
      const entries = timelineEntries($.props.items, $.props.activeTurnId);
      const rendered = entries.length - startIndexOf(entries, $.model.startId);
      return $.evolve({
        atEnd: true,
        ...(rendered > INITIAL_VISIBLE_ENTRIES + TRIM_BUFFER ? { startId: trailingStartId(entries) } : {}),
      });
    },
    LeftEnd: ($) => $.evolve({ atEnd: false }),
    ClickedLatest: ($) => {
      const entries = timelineEntries($.props.items, $.props.activeTurnId);
      return $.evolve({ returns: $.model.returns + 1, startId: trailingStartId(entries) });
    },
    SawEarlierSentinel: ($, { near }) => {
      if (!near) return $.model;
      const entries = timelineEntries($.props.items, $.props.activeTurnId);
      const current = startIndexOf(entries, $.model.startId);
      if (current === 0) return $.model;
      const next = Math.max(0, current - LOAD_MORE_ENTRIES);
      return $.evolve({ rising: false, startId: next === 0 ? null : entries[next]!.id });
    },
    ClickedSubagent: ($, { toolUseId }) => $.emit(TimelineEvents.OpenedSubagent({ toolUseId })),
    ClickedDelegate: ($, { threadId }) => $.emit(TimelineEvents.OpenedDelegate({ threadId })),
    ClickedThread: ($, { threadId }) => $.emit(TimelineEvents.OpenedThread({ threadId })),
    ClickedFile: ($, { reference }) => $.emit(TimelineEvents.OpenedFile({ reference })),
    ClickedChanges: ($, place) => $.emit(TimelineEvents.OpenedChanges(place)),
    Forwarded: ($, reply) => $.emit(TimelineEvents.Forwarded(reply)),
    ClickedRewind: ($, turn) => $.emit(TimelineEvents.RequestedRewind(turn)),
  },
  view: (h, { rising, atEnd, returns, startId }) => {
    const lang = h.reads.lang;
    const allEntries = h.props.items.length === 0 ? [] : timelineEntries(h.props.items, h.props.activeTurnId);
    const hiddenCount = startIndexOf(allEntries, startId);
    const visibleEntries = hiddenCount > 0 ? allEntries.slice(hiddenCount) : allEntries;
    return h.div.class("relative flex-1 min-h-0 flex flex-col").children(
      h.div
        .attrs({ id: h.props.shown && h.props.threadId !== undefined ? timelineId(h.props.threadId) : undefined })
        .class("relative flex-1 min-h-0 flex flex-col overflow-y-auto")
        .onMount(
          KeepAtEnd({ returns }).pipe(
            Mount.map((atEnd) => (atEnd ? TimelineListMessage.ReachedEnd() : TimelineListMessage.LeftEnd())),
          ),
        )
        .children(
          h.div.class("grow shrink-0 flex flex-col overflow-clip").children(
            h.div
              .class("mt-auto shrink-0 flex flex-col gap-2.5 py-6", threadColumnClass, rising && risingEntriesClass)
              .children(
                h.props.items.length === 0
                  ? // A project's threads begin by themselves, so there is nothing for the user to do.
                    h.props.project === undefined &&
                      h.div.class("px-2 py-6 text-sm text-tx-2").children(t(lang)("thread.emptyHint"))
                  : [
                      hiddenCount > 0 &&
                        h.div
                          .key("earlier-sentinel")
                          .attr("data-earlier-sentinel", "")
                          .class("h-1 shrink-0")
                          .onMount(
                            ObserveNearViewport({ rootMargin: "400px 0px" }).pipe(
                              Mount.map((near) => TimelineListMessage.SawEarlierSentinel({ near })),
                            ),
                          ),
                      ...visibleEntries.map((entry, index) =>
                        TimelineEntryView(h, entry, {
                          steps: h.props.steps,
                          provider: h.props.provider,
                          cwd: h.props.cwd,
                          mentionable: h.props.mentionable,
                          threads: h.props.threads ?? [],
                          terminals: h.props.terminals ?? [],
                          files: h.props.files ?? noFiles,
                          threadId: h.props.threadId,
                          rewindable: h.props.rewindable === true && h.props.activeTurnId === null,
                          archived: h.props.archived,
                          project: h.props.project,
                          active: isActiveEntry(entry, index === visibleEntries.length - 1, h.props.activeTurnId),
                        }),
                      ),
                    ],
              ),
          ),
        ),
      EdgeFade(h, "top"),
      EdgeFade(h, "bottom"),
      !atEnd && LatestButton(h, lang),
      h.props.shown && CodeCopyTip(h, { key: "code-copy" }),
    );
  },
});

/**
 * `div`: what goes out of view at an edge of the timeline fades into the pane's ground. It lies over the timeline, as with
 * a mask on that WebKit would keep up to three pictures of all of it, of some 30 MB each on a large screen.
 */
const EdgeFade = (h: Html.H<TimelineListMessage>, edge: "top" | "bottom") =>
  h.div.class(
    "absolute inset-x-0 h-5 from-bg to-transparent pointer-events-none",
    edge === "top" ? "top-0 bg-linear-to-b" : "bottom-0 bg-linear-to-t",
  );

/** `div`: the button over the timeline's end that goes back there. */
const LatestButton = (h: Html.H<TimelineListMessage>, language?: Language) => {
  const label = t(language)("thread.scrollToLatest");
  return h.div
    .key("latest")
    .class("absolute bottom-3 inset-x-0 mx-auto w-fit", arrivingCardClass)
    .children(
      withTip(h, {
        key: "latest",
        label,
        side: "top",
        trigger: Button(h, { onPress: TimelineListMessage.ClickedLatest() })
          .attr("aria-label", label)
          .class(floatingIconButtonClass)
          .children(DownIcon(h)),
      }),
    );
};

const ThreadTimelineMessage = UiSchema.TaggedEnum({
  ClickedSubagent: { toolUseId: Schema.String },
  ClickedDelegate: { threadId: Schema.String },
  ClickedThread: { threadId: Schema.String },
  ClickedFile: { reference: FileReference },
  ClickedChanges: TurnPlace.fields,
  Forwarded: ForwardedReply.fields,
  ClickedRewind: { turnId: Schema.String, text: Schema.String },
});

const passOn = {
  OpenedSubagent: ({ toolUseId }: { readonly toolUseId: string }) =>
    ThreadTimelineMessage.ClickedSubagent({ toolUseId }),
  OpenedDelegate: ({ threadId }: { readonly threadId: string }) => ThreadTimelineMessage.ClickedDelegate({ threadId }),
  OpenedThread: ({ threadId }: { readonly threadId: string }) => ThreadTimelineMessage.ClickedThread({ threadId }),
  OpenedFile: ({ reference }: { readonly reference: FileReference }) =>
    ThreadTimelineMessage.ClickedFile({ reference }),
  OpenedChanges: (place: TurnPlace) => ThreadTimelineMessage.ClickedChanges(place),
  Forwarded: (reply: ForwardedReply) => ThreadTimelineMessage.Forwarded(reply),
  RequestedRewind: (turn: { readonly turnId: string; readonly text: string }) =>
    ThreadTimelineMessage.ClickedRewind(turn),
};

/**
 * Follows the thread while it is on screen, once its items are loaded. The thread's own timeline is only hidden while
 * that of a subagent is shown, so that the user comes back to where they were in it.
 *
 * ```
 * div
 * ├─ div  TimelineList (hidden while a subagent's is shown)
 * └─ TimelineList (of `subagent`)
 * ```
 */
export const ThreadTimeline = Html.component({
  name: "ThreadTimeline",
  props: Schema.Struct({
    threadId: Schema.String,
    provider: ProviderKind,
    cwd: Schema.String,
    /** The turn that runs in the thread, if one does. */
    activeTurnId: Schema.NullOr(Schema.String),
    /** The subagent whose thread is shown in place of the thread's own. */
    subagent: Schema.NullOr(Schema.String),
    /** The models that a message can name. */
    mentionable: Schema.Array(ComposerAgent),
    /** The threads that a message can name. */
    threads: Schema.optional(Schema.Array(ThreadName)),
    /** The terminals that a message can name. */
    terminals: Schema.optional(Schema.Array(TerminalName)),
    /** Whether the thread is on screen, and not hidden while that of a delegate is shown. */
    shown: Schema.Boolean,
    /** Whether the thread can go back to before one of its messages. */
    rewindable: Schema.optional(Schema.Boolean),
    /** Whether its worktree was removed, so that what a turn changed there can't be opened. */
    archived: Schema.optional(Schema.Boolean),
    /** What the thread shows of the project it is of. */
    project: Schema.optional(TimelineProject),
  }),
  model: Schema.Null,
  message: ThreadTimelineMessage,
  events: TimelineEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    items: { query: LiveThread, args: ({ props }) => ({ threadId: props.threadId }) },
    files: {
      query: WorktreeFileList,
      args: ({ props, queries }) =>
        props.shown && AsyncResult.isSuccess(queries.items) && anyMayNameFiles(queries.items.value)
          ? { path: props.cwd }
          : undefined,
    },
  },
}).make({
  init: () => null,
  update: {
    ClickedSubagent: ($, { toolUseId }) => $.emit(TimelineEvents.OpenedSubagent({ toolUseId })),
    ClickedDelegate: ($, { threadId }) => $.emit(TimelineEvents.OpenedDelegate({ threadId })),
    ClickedThread: ($, { threadId }) => $.emit(TimelineEvents.OpenedThread({ threadId })),
    ClickedFile: ($, { reference }) => $.emit(TimelineEvents.OpenedFile({ reference })),
    ClickedChanges: ($, place) => $.emit(TimelineEvents.OpenedChanges(place)),
    Forwarded: ($, reply) => $.emit(TimelineEvents.Forwarded(reply)),
    ClickedRewind: ($, turn) => $.emit(TimelineEvents.RequestedRewind(turn)),
  },
  view: (h) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    return AsyncResult.match(h.queries.items, {
      onInitial: () => LoadingState(h, tr("thread.loading")),
      onFailure: () => CenterState(h, { text: tr("thread.loadFailed"), alert: true }),
      onSuccess: ({ value: items }) => {
        const { threadId, provider, cwd, activeTurnId, subagent, shown, rewindable, archived, project } = h.props;
        const { mentionable, threads, terminals } = h.props;
        const steps = subagentSteps(items, cwd, lang);
        const files = AsyncResult.isSuccess(h.queries.files) ? h.queries.files.value.files : noFiles;
        const shared = { threadId, steps, provider, cwd, activeTurnId, mentionable, threads, terminals, files };
        const inSubagent = subagent === null ? null : subagentItems(items, subagent, lang);
        // By a key, or it would be the element of the loading state, which is still about to fade in.
        return h.div
          .key("timeline")
          .class("flex-1 min-h-0 flex flex-col")
          .children(
            h.div
              .key("own")
              .class(inSubagent === null ? "flex-1 min-h-0 flex flex-col" : "hidden")
              .children(
                TimelineList(h, {
                  key: "own",
                  props: {
                    ...shared,
                    items: ownItems(items),
                    shown: shown && inSubagent === null,
                    rewindable,
                    archived,
                    project,
                  },
                  onEmit: passOn,
                }),
              ),
            inSubagent !== null &&
              TimelineList(h, {
                key: `subagent:${subagent}`,
                props: {
                  ...shared,
                  items: inSubagent,
                  // It may be done long before the turn is, and what it said last is its reply then.
                  activeTurnId: isSubagentAtWork(items, subagent!) ? activeTurnId : null,
                  shown,
                },
                onEmit: passOn,
              }),
          );
      },
    });
  },
});

const stepOf = (item: TimelineItem, steps: { readonly [toolUseId: string]: string }): string | undefined =>
  item._tag === "ToolCall" ? steps[item.toolUseId] : undefined;

/** An item by itself, or a run of activity folded into a line. */
const TimelineEntryView = (
  h: Html.H<TimelineListMessage>,
  entry: TimelineEntry,
  {
    steps,
    provider,
    cwd,
    mentionable,
    threads,
    terminals,
    files,
    threadId,
    rewindable,
    archived,
    project,
    active,
  }: {
    readonly steps: { readonly [toolUseId: string]: string };
    readonly provider: ProviderKind;
    readonly cwd: string;
    readonly mentionable: ReadonlyArray<ComposerAgent>;
    readonly threads: ReadonlyArray<ThreadName>;
    readonly terminals: ReadonlyArray<TerminalName>;
    readonly files: ReadonlyArray<string>;
    readonly threadId: string | undefined;
    readonly rewindable: boolean;
    readonly archived: boolean | undefined;
    readonly project: TimelineProject | undefined;
    readonly active: boolean;
  },
) =>
  entry._tag === "Single"
    ? TimelineItemView(h, {
        key: entry.id,
        props: {
          item: entry.item,
          provider,
          cwd,
          step: stepOf(entry.item, steps),
          summary: entry.summary,
          mentionable,
          // Only those, or a thread that gets a title would have every item drawn again.
          threads: entry.item._tag === "UserMessage" ? threadsNamedIn(entry.item.text, threads) : undefined,
          terminals: entry.item._tag === "UserMessage" ? terminalsNamedIn(entry.item.text, terminals) : undefined,
          files: entry.item._tag === "AssistantMessage" ? filesNamedInReply(entry.item, cwd, files) : undefined,
          threadId,
          ofLead: project !== undefined && project.leadId === threadId ? true : undefined,
          // Only where it shows, or the end of a turn would have every item drawn again.
          rewindable: entry.item._tag === "UserMessage" && beganTurn(entry.item) ? rewindable : undefined,
          archived,
          project: project === undefined ? undefined : projectPartOf(project, entry.item),
        },
        onEmit: {
          OpenedSubagent: ({ toolUseId }) => TimelineListMessage.ClickedSubagent({ toolUseId }),
          OpenedDelegate: ({ threadId }) => TimelineListMessage.ClickedDelegate({ threadId }),
          OpenedThread: ({ threadId }) => TimelineListMessage.ClickedThread({ threadId }),
          OpenedFile: ({ reference }) => TimelineListMessage.ClickedFile({ reference }),
          OpenedChanges: (place) => TimelineListMessage.ClickedChanges(place),
          Forwarded: (reply) => TimelineListMessage.Forwarded(reply),
          RequestedRewind: (turn) => TimelineListMessage.ClickedRewind(turn),
        },
      })
    : ActivityGroup(h, {
        key: entry.id,
        props: {
          items: entry.items,
          startedAt: entry.startedAt,
          active,
          provider,
          cwd,
          files: entry.items.filter(isNote).flatMap((note) => filesNamedInReply(note, cwd, files)),
        },
        onEmit: { OpenedFile: ({ reference }) => TimelineListMessage.ClickedFile({ reference }) },
      });
