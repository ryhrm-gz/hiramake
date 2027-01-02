import { Layer, Predicate, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import {
  AgentSettings,
  isAtWork,
  ProviderCatalogEntry,
  ThreadState,
  type UsageLine,
  type UsageStop,
} from "@hiramake/protocol";
import { ComposerAgent, TerminalName, ThreadName } from "@hiramake/protocol/window";
import { AppLocale, t } from "../../services/AppLanguage";
import { HiramakeClient } from "../../services/HiramakeClient";
import {
  ClearUsageStop,
  ConfirmRewindThread,
  ContinueStoppedThread,
  InterruptThread,
  RemoveQueuedMessage,
  RespondToApproval,
  RewindThread,
  SendFollowUp,
  SendQueuedMessage,
  SendTurn,
  SetEffort,
  SetModel,
  SetUsageResume,
} from "../../services/Commands";
import { effortLabel, modelDisplayName, providerLabel, threadTitle } from "../../state/WorkspaceState";
import {
  ClearProjectWaits,
  DeclineProjectThread,
  ResumeProject,
  SetProjectUsageResume,
  SettleProjectActions,
  StartProjectThreads,
} from "../../services/ProjectCommands";
import { LiveUsage } from "../../services/ProviderQueries";
import { FullToolOutput } from "../../services/ToolOutputs";
import { ArtifactUrl } from "../../services/Artifacts";
import { AttachmentUrl } from "../../services/Attachments";
import { ForwardTargets } from "../../services/ThreadQueries";
import { AddPassageComment } from "../../services/PassageComments";
import { ProviderLogo } from "../icon/ProviderLogo";
import { buttonClass, subagentBadgeClass } from "../kit/lib/styles";
import { ApprovalCardNoDeps } from "./ApprovalCard";
import { BackBar } from "./BackBar";
import { ThreadComposerNoDeps } from "./Composer";
import { DelegateWait } from "./DelegateWait";
import { ErrorAlert } from "./ErrorAlert";
import { ForwardedReply } from "./lib/forwarding";
import { mentionedName } from "./lib/modelMenu";
import { CARD, MoveCards } from "./lib/MoveCards";
import { FileReference } from "../files/lib/fileReferences";
import { TurnPlace } from "../git/lib/GitDiffPanelModel";
import { ThreadPanelMessage, ThreadPanelModel } from "./lib/ThreadPanelModel";
import { QueuedMessagesNoDeps } from "./QueuedMessages";
import { SubagentName } from "./SubagentName";
import { ThreadFooter, threadFooterRowClass } from "./ThreadFooter";
import { ThreadPlan } from "./ThreadPlan";
import { ThreadTimeline } from "./Timeline";
import { UsageStopCardNoDeps } from "./UsageStopCard";
import { hasProjectCard, ProjectCardNoDeps } from "../project/ProjectCards";
import { type MemberApprovalView, ThreadProjectView } from "../project/lib/threadProject";
import { SlideThreads } from "./lib/SlideThreads";
import { noticeCardClass, THREAD_PANE, threadColumnClass, threadPaneClass } from "./lib/styles";

type H = Html.H<ThreadPanelMessage>;

/** What the composer, the queue and the cards tell of goes in the panel's own alert. */
const showErrors = {
  Failed: ({ message }: { readonly message: string }) => ThreadPanelMessage.FailedAction({ message }),
  ClearedError: () => ThreadPanelMessage.DismissedError(),
};

export const ThreadPanelEvents = UiSchema.TaggedEnum({
  /** One that a message names, or has a reply of. */
  OpenedThread: { threadId: Schema.String },
  /** One of the thread's folder that a reply names, or that a turn changed. */
  OpenedFile: { reference: FileReference },
  /** What a turn of the thread, or of a delegate of it, changed in that one's folder. */
  OpenedChanges: { threadId: Schema.String, ...TurnPlace.fields },
  Forwarded: ForwardedReply.fields,
});

/** The delegate whose thread is shown in place of the thread's own. */
const shownDelegate = (
  { delegates }: { readonly delegates?: ReadonlyArray<ThreadState> | undefined },
  { delegate }: Pick<ThreadPanelModel, "delegate">,
): ThreadState | undefined => delegates?.find(({ threadId }) => threadId === delegate);

/** The subagent whose thread is shown. That of a delegate which is gone, as after a rewind elsewhere, is gone with it. */
const shownSubagent = (
  props: { readonly delegates?: ReadonlyArray<ThreadState> | undefined },
  model: ThreadPanelModel,
): string | null => (model.delegate !== null && shownDelegate(props, model) === undefined ? null : model.subagent);

/** The way back from what is shown in place of the thread's own timeline, one step at a time; undefined while that is shown. */
const wayBack = (
  props: { readonly delegates?: ReadonlyArray<ThreadState> | undefined },
  model: ThreadPanelModel,
): ThreadPanelMessage | undefined => {
  if (shownSubagent(props, model) !== null) return ThreadPanelMessage.ClosedSubagent();
  return shownDelegate(props, model) === undefined ? undefined : ThreadPanelMessage.ReturnedToThread();
};

const ThreadPanelDef = Html.component({
  name: "ThreadPanel",
  props: Schema.Struct({
    thread: ThreadState,
    /** The branch the server last reported for the thread's folder. */
    branch: Schema.optional(Schema.NullOr(Schema.String)),
    /** A model is making another name for the branch. */
    branchNaming: Schema.optional(Schema.Boolean),
    /** The user's home folder, shown as `~`. */
    homeDir: Schema.optional(Schema.NullOr(Schema.String)),
    connected: Schema.Boolean,
    /** Whether the user is in its pane, so that the keys without a place of their own are for it. */
    focused: Schema.optional(Schema.Boolean),
    /** Its worktree was deleted: the history stays readable, but it takes no more messages. */
    archived: Schema.optional(Schema.Boolean),
    agentSettings: AgentSettings,
    providerCatalog: Schema.NullOr(ProviderCatalogEntry),
    modelsLoading: Schema.optional(Schema.Boolean),
    /** The models that a message can name. */
    mentionable: Schema.Array(ComposerAgent),
    /** The threads that a message can name. */
    threads: Schema.optional(Schema.Array(ThreadName)),
    /** The terminals that a message can name. */
    terminals: Schema.optional(Schema.Array(TerminalName)),
    /** The threads that work or have worked for this one's agent (`delegatesOf`). */
    delegates: Schema.optional(Schema.Array(ThreadState)),
    /** Those of them whose worktree was removed. */
    archivedDelegates: Schema.optional(Schema.Array(Schema.String)),
    /** Null for a thread of no project. */
    project: Schema.optional(Schema.NullOr(ThreadProjectView)),
  }),
  model: ThreadPanelModel,
  message: ThreadPanelMessage,
  events: ThreadPanelEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
  children: ($) => ({
    // Bound so drafts, question answers, and in-flight Commands survive tab/worktree switches.
    composer:
      $.props.archived !== true &&
      Component.child<typeof ThreadComposerNoDeps, ThreadPanelMessage>(ThreadComposerNoDeps, {
        key: "composer",
        props: {
          threadId: $.props.thread.threadId,
          cwd: $.props.thread.cwd,
          provider: $.props.thread.provider,
          turnStartedAt: $.props.thread.turnStartedAt,
          model: $.props.thread.model,
          effort: $.props.thread.effort,
          context: $.props.thread.context,
          usageLines: $.props.thread.usageStop?.lines ?? noLines,
          connected: $.props.connected,
          agentSettings: $.props.agentSettings,
          providerCatalog: $.props.providerCatalog,
          modelsLoading: $.props.modelsLoading,
          mentionable: $.props.mentionable,
          threads: $.props.threads,
          terminals: $.props.terminals,
          role: $.props.project?.role ?? null,
        },
        onEmit: { ...showErrors, Commented: () => ThreadPanelMessage.ReturnedToThread() },
      }),
    queue:
      $.props.archived !== true &&
      Component.child<typeof QueuedMessagesNoDeps, ThreadPanelMessage>(QueuedMessagesNoDeps, {
        key: "queue",
        props: {
          threadId: $.props.thread.threadId,
          messages: $.props.thread.queuedMessages,
          running: $.props.thread.status === "running",
          connected: $.props.connected,
        },
        onEmit: showErrors,
      }),
    approvals: Component.childMany<typeof ApprovalCardNoDeps, ThreadPanelMessage>(ApprovalCardNoDeps, {
      keys: pendingApprovals($.props).map(({ approval }) => approval.requestId),
      props: (requestId) => {
        const { threadId, cwd, approval } = pendingApprovals($.props).find(
          ({ approval }) => approval.requestId === requestId,
        )!;
        return { threadId, cwd, approval, connected: $.props.connected };
      },
      onEmit: showErrors,
    }),
  }),
});

/** The same each time, so that the composer is not drawn again for it. */
const noLines: ReadonlyArray<UsageLine> = [];

interface Threads {
  readonly thread: ThreadState;
  readonly delegates?: ReadonlyArray<ThreadState> | undefined;
  readonly project?: ThreadProjectView | null | undefined;
}

/** What the thread, its delegates, and (for a project lead) its member threads wait for the user to allow. */
const pendingApprovals = ({ thread, delegates = [], project = null }: Threads) => [
  ...thread.pendingApprovals.map((approval) => ({
    threadId: thread.threadId,
    cwd: thread.cwd,
    approval,
    source: { _tag: "Own" as const },
  })),
  ...delegates.flatMap((asker) =>
    asker.pendingApprovals.map((approval) => ({
      threadId: asker.threadId,
      cwd: asker.cwd,
      approval,
      source: { _tag: "Delegate" as const, thread: asker },
    })),
  ),
  ...(project?.memberApprovals ?? []).map((member) => ({
    threadId: member.threadId,
    cwd: member.cwd,
    approval: member.approval,
    source: { _tag: "Member" as const, member },
  })),
];

/** The delegates that the thread's agent waits for. */
const delegatesAtWork = ({ thread, delegates = [] }: Threads) =>
  delegates.filter(({ threadId }) => thread.delegates.includes(threadId));

const stopDelegate = (threadId: string) =>
  InterruptThread.make({ threadId }).pipe(
    Command.match({
      onSuccess: () => ThreadPanelMessage.StoppedDelegate(),
      onFailure: (err) => ThreadPanelMessage.FailedAction({ message: err.message }),
    }),
  );

/**
 * ```
 * section panel
 * ├─ div threads  SlideThreads
 * │  ├─ div  ThreadTimeline (hidden while a delegate's is shown)
 * │  └─ ThreadTimeline (of `delegate`)
 * ├─ div cards  MoveCards
 * │  ├─ Approvals (while approvals are pending)
 * │  ├─ div  h.children.queue() (while messages are queued)
 * │  ├─ div  ErrorAlert (while there is an error)
 * │  ├─ ThreadPlan
 * │  ├─ DelegateWait (while the agent only waits for delegates)
 * │  ├─ UsageStopCard (while the thread is to stop before the plan is used up)
 * │  └─ ProjectCard (of a lead, while its project is paused or it waits for something)
 * ├─ h.children.composer() | ArchivedNotice
 * └─ ThreadFooter | ArchivedFooter
 * ```
 *
 * While the thread of a subagent or a delegate is shown, a `BackBar` is there in place of the queue, the plan, the
 * composer and the footer, which are all for the thread itself. Escape goes back too.
 */
export const ThreadPanelNoDeps = ThreadPanelDef.make({
  init: () => ({ error: null, planOpen: true, delegate: null, subagent: null }),
  subscriptions: ({ props, model }) => {
    const back = props.focused === true ? wayBack(props, model) : undefined;
    return [back !== undefined && HtmlSubscription.shortcuts([{ key: "Escape", message: back }])];
  },
  update: {
    FailedAction: ($, { message }) => $.evolve({ error: message }),
    DismissedError: ($) => ($.model.error === null ? $.model : $.evolve({ error: null })),
    ToggledPlan: ($, { open }) => $.evolve({ planOpen: open }),
    OpenedSubagent: ($, { toolUseId }) =>
      $.evolve({ delegate: shownDelegate($.props, $.model)?.threadId ?? null, subagent: toolUseId }),
    ClosedSubagent: ($) => $.evolve({ subagent: null }),
    OpenedDelegate: ($, { threadId }) => $.evolve({ delegate: threadId, subagent: null }),
    ReturnedToThread: ($) =>
      $.model.delegate === null && $.model.subagent === null ? $.model : $.evolve({ delegate: null, subagent: null }),
    ClickedStopDelegate: ($, { threadId }) =>
      $.evolve({ error: null }).run(
        ...delegatesAtWork($.props)
          .filter((delegate) => threadId === null || delegate.threadId === threadId)
          .map((delegate) => stopDelegate(delegate.threadId)),
      ),
    StoppedDelegate: ($) => $.model,
    ClickedThread: ($, { threadId }) => $.emit(ThreadPanelEvents.OpenedThread({ threadId })),
    ClickedFile: ($, { reference }) => $.emit(ThreadPanelEvents.OpenedFile({ reference })),
    ClickedChanges: ($, place) => {
      const { threadId } = shownDelegate($.props, $.model) ?? $.props.thread;
      return $.emit(ThreadPanelEvents.OpenedChanges({ threadId, ...place }));
    },
    Forwarded: ($, reply) => $.emit(ThreadPanelEvents.Forwarded(reply)),
    // The panel runs it, as the message that was pressed is gone before the server has answered.
    ClickedRewind: ($, { turnId, text }) =>
      $.evolve({ error: null }).run(
        ConfirmRewindThread.make({ threadId: $.props.thread.threadId, turnId }).pipe(
          Command.match({
            onSuccess: (confirmed) => ThreadPanelMessage.AnsweredRewind({ turnId, text, confirmed }),
            onFailure: (err) => ThreadPanelMessage.FailedAction({ message: err.message }),
          }),
        ),
      ),
    AnsweredRewind: ($, { turnId, text, confirmed }) =>
      confirmed
        ? $.run(
            RewindThread.make({ threadId: $.props.thread.threadId, turnId }).pipe(
              Command.match({
                onSuccess: () => ThreadPanelMessage.SucceededRewind({ text }),
                onFailure: (err) => ThreadPanelMessage.FailedAction({ message: err.message }),
              }),
            ),
          )
        : $.model,
    // The message is the composer's again, to be changed and sent once more.
    SucceededRewind: ($, { text }) =>
      text.trim() === ""
        ? $.model
        : $.run(
            AddPassageComment.make({
              tabId: $.props.thread.threadId,
              comment: { passage: "", comment: text, send: false },
            }),
          ),
  },
  view: (h, model) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { thread, mentionable, threads, terminals, project = null } = h.props;
    const subagent = shownSubagent(h.props, model);
    const delegate = shownDelegate(h.props, model);
    const back = wayBack(h.props, model);
    const own = back === undefined;
    const approvals = pendingApprovals(h.props);
    const atWork = delegatesAtWork(h.props);
    const stopping = h.isRunning(InterruptThread);
    const path = [delegate?.threadId, subagent].filter(Predicate.isNotNullish);
    const paneClass = "flex-1 min-h-0 flex flex-col overflow-x-clip bg-bg";
    return h.section
      .attr(THREAD_PANE, "")
      .class(paneClass, threadPaneClass)
      .children(
        h.div
          .key("threads")
          .class("flex-1 min-h-0 flex flex-col")
          .onMount(SlideThreads({ path }))
          .children(
            h.div
              .key("own")
              .class(delegate === undefined ? "flex-1 min-h-0 flex flex-col" : "hidden")
              .children(
                ThreadTimeline(h, {
                  key: "own",
                  props: {
                    ...timelineProps(thread),
                    subagent: delegate === undefined ? subagent : null,
                    mentionable,
                    threads,
                    terminals,
                    shown: delegate === undefined,
                    archived: h.props.archived,
                    rewindable:
                      h.props.archived !== true &&
                      h.props.connected &&
                      !h.isRunning(ConfirmRewindThread) &&
                      !h.isRunning(RewindThread),
                    project: project?.timeline,
                  },
                  onEmit: timelineEvents,
                }),
              ),
            delegate !== undefined &&
              ThreadTimeline(h, {
                key: `delegate:${delegate.threadId}`,
                props: {
                  ...timelineProps(delegate),
                  subagent,
                  mentionable,
                  threads,
                  terminals,
                  shown: true,
                  archived: h.props.archivedDelegates?.includes(delegate.threadId),
                },
                onEmit: timelineEvents,
              }),
          ),
        // Another thread brings its own cards at once, so each has a stack of its own.
        h.div
          .key(`cards:${path.join(":")}`)
          .class("shrink-0 flex flex-col")
          .onMount(MoveCards())
          .children(
            approvals.length > 0 &&
              h.div
                .key("approvals")
                .attr(CARD, "")
                .class("shrink-0 mb-2.5")
                .children(
                  h.section
                    .attr("aria-label", tr("approval.waitingLabel"))
                    .class("max-h-[55vh] overflow-y-auto")
                    .children(
                      h.div.class("flex flex-col gap-2.5", threadColumnClass).children(
                        approvals.map(({ approval, source }) =>
                          h.div
                            .key(approval.requestId)
                            .attr(CARD, "")
                            .class("shrink-0 flex flex-col gap-1.5")
                            .children(
                              source._tag === "Delegate" && DelegateAsks(h, source.thread, mentionable, lang),
                              source._tag === "Member" && MemberAsks(h, source.member, lang),
                              h.children.approvals(approval.requestId),
                            ),
                        ),
                      ),
                    ),
                ),
            own &&
              h.props.archived !== true &&
              thread.queuedMessages.length > 0 &&
              h.div
                .key("queue")
                .attr(CARD, "")
                .class("shrink-0 mb-2.5", threadColumnClass)
                .children(h.children.queue()),
            model.error !== null &&
              h.div
                .key("error")
                .attr(CARD, "")
                .class("shrink-0 mb-2", threadColumnClass)
                .children(ErrorAlert(h, model.error, ThreadPanelMessage.DismissedError(), lang)),
            // Right before the composer, which it goes on behind.
            own &&
              ThreadPlan(h, {
                key: "plan",
                props: { threadId: thread.threadId, activeTurnId: thread.activeTurnId, open: model.planOpen },
                onEmit: { Toggled: ({ open }) => ThreadPanelMessage.ToggledPlan({ open }) },
              }),
            own &&
              h.props.archived !== true &&
              thread.status === "idle" &&
              atWork.length > 0 &&
              DelegateWait(h, {
                models: atWork.map((other) => mentionedName(mentionable, other)),
                agent: modelDisplayName(thread.model, h.props.providerCatalog) ?? providerLabel(thread.provider),
                disabled: stopping || !h.props.connected,
                onStop: ThreadPanelMessage.ClickedStopDelegate({ threadId: null }),
                language: lang,
              }),
            own &&
              h.props.archived !== true &&
              thread.usageStop !== null &&
              (thread.usageStop.reached !== null || thread.usageStop.lines.length > 0) &&
              !isToldByProject(project, thread.usageStop) &&
              UsageStopCardNoDeps(h, {
                key: "usage-stop",
                props: {
                  threadId: thread.threadId,
                  provider: thread.provider,
                  model: thread.model,
                  stop: thread.usageStop,
                  atWork: isAtWork(thread),
                  connected: h.props.connected,
                },
                onEmit: showErrors,
              }),
            own &&
              project !== null &&
              hasProjectCard(project) &&
              // What it works on now is above.
              (project.paused !== null || thread.status === "idle") &&
              ProjectCardNoDeps(h, { key: "project", props: project, onEmit: showErrors }),
          ),
        back !== undefined &&
          BackBar(h, {
            onBack: back,
            agent:
              subagent !== null
                ? SubagentName(h, {
                    key: `name:${path.join(":")}`,
                    props: { threadId: (delegate ?? thread).threadId, toolUseId: subagent },
                  })
                : delegate !== undefined && DelegateName(h, delegate, mentionedName(mentionable, delegate), lang),
            end:
              subagent === null && delegate !== undefined && atWork.includes(delegate)
                ? StopDelegate(h, delegate, { disabled: stopping || !h.props.connected, language: lang })
                : undefined,
            language: lang,
          }),
        own && (h.props.archived === true ? ArchivedNotice(h, lang) : h.children.composer()),
        own &&
          h.div.class("shrink-0", threadColumnClass).children(
            h.props.archived === true
              ? ArchivedFooter(h, thread, h.props.providerCatalog, lang)
              : ThreadFooter(h, {
                  ...h.props,
                  composer: thread.threadId,
                  // The lead has no folder of the user's.
                  path: project?.role === "lead" ? null : thread.cwd,
                }),
          ),
      );
  },
});

/** The line is that of the thread's project, whose lead has a card of the project itself once it is reached. */
const isToldByProject = (project: ThreadProjectView | null, { reached }: UsageStop): boolean =>
  project !== null &&
  ((project.limited && (project.role === "lead" || reached === null)) ||
    (project.role === "lead" && project.paused === "usage" && reached !== null));

const timelineEvents = {
  OpenedSubagent: ({ toolUseId }: { readonly toolUseId: string }) => ThreadPanelMessage.OpenedSubagent({ toolUseId }),
  OpenedDelegate: ({ threadId }: { readonly threadId: string }) => ThreadPanelMessage.OpenedDelegate({ threadId }),
  OpenedThread: ({ threadId }: { readonly threadId: string }) => ThreadPanelMessage.ClickedThread({ threadId }),
  OpenedFile: ({ reference }: { readonly reference: FileReference }) => ThreadPanelMessage.ClickedFile({ reference }),
  OpenedChanges: (place: TurnPlace) => ThreadPanelMessage.ClickedChanges(place),
  Forwarded: (reply: ForwardedReply) => ThreadPanelMessage.Forwarded(reply),
  RequestedRewind: (turn: { readonly turnId: string; readonly text: string }) => ThreadPanelMessage.ClickedRewind(turn),
};

const timelineProps = ({ threadId, provider, cwd, activeTurnId }: ThreadState) => ({
  threadId,
  provider,
  cwd,
  activeTurnId,
});

/** `div`: which delegate asks for what the card below it says. */
const DelegateAsks = (h: H, delegate: ThreadState, mentionable: ReadonlyArray<ComposerAgent>, language?: Language) =>
  h.div
    .class("flex items-center gap-2 px-2 text-xs text-tx-2")
    .children(
      ProviderLogo(h, delegate.provider, { size: "12px", label: providerLabel(delegate.provider) }),
      h.span
        .class("min-w-0 truncate")
        .children(`${mentionedName(mentionable, delegate)} · ${threadTitle(delegate, language)}`),
    );

/** `div`: which member thread of the project asks for what the card below it says. */
const MemberAsks = (h: H, member: MemberApprovalView, language?: Language) => {
  const tr = t(language);
  return h.div.class("flex items-center gap-2 px-2 text-xs text-tx-2").children(
    ProviderLogo(h, member.provider, { size: "12px", label: providerLabel(member.provider) }),
    Button(h, { onPress: ThreadPanelMessage.ClickedThread({ threadId: member.threadId }) })
      .attr("aria-label", tr("project.memberApprovalOpen", { title: member.title }))
      .class("min-w-0 truncate cursor-pointer hover:text-tx")
      .children(member.title),
  );
};

/** `span`: what a delegate does, and the model that it is. */
const DelegateName = (h: H, delegate: ThreadState, model: string, language?: Language) => {
  const title = threadTitle(delegate, language);
  return h.span
    .class("min-w-0 flex items-center gap-2")
    .children(
      ProviderLogo(h, delegate.provider, { size: "14px", label: providerLabel(delegate.provider) }),
      h.span.attr("title", title).class("min-w-0 truncate").children(title),
      h.span.class("shrink-0 @max-md:hidden", subagentBadgeClass).children(model),
    );
};

/** `button`: stops the delegate whose thread is shown. */
const StopDelegate = (
  h: H,
  { threadId }: ThreadState,
  { disabled, language }: { readonly disabled: boolean; readonly language?: Language | undefined },
) =>
  Button(h, { props: { disabled }, onPress: ThreadPanelMessage.ClickedStopDelegate({ threadId }) })
    .class(buttonClass("secondary", "xs"))
    .children(t(language)("common.stop"));

/** Takes the composer's place once the thread's worktree is deleted. */
const ArchivedNotice = (h: H, language?: Language) =>
  h.div
    .class("shrink-0", threadColumnClass)
    .children(
      h.p.attr("role", "note").class("py-3 px-4", noticeCardClass).children(t(language)("thread.archivedReadOnly")),
    );

/** `footer`: what an archived thread ran with, as it has neither a branch nor a composer any more. */
const ArchivedFooter = (h: H, thread: ThreadState, catalog: ProviderCatalogEntry | null, language?: Language) =>
  h.footer
    .class("shrink-0")
    .children(h.div.class(threadFooterRowClass).children(ThreadModel(h, thread, catalog, language)));

/** `span`: the provider's logo, the model and its effort, as the app shows them in the composer. */
const ThreadModel = (h: H, thread: ThreadState, catalog: ProviderCatalogEntry | null, language?: Language) =>
  h.span
    .class("ml-auto shrink-0 inline-flex items-center gap-1.5")
    .children(
      ProviderLogo(h, thread.provider, { size: "1.2em", label: providerLabel(thread.provider) }),
      h.span.class("text-tx").children(modelDisplayName(thread.model, catalog) ?? t(language)("thread.unknownModel")),
      thread.effort !== null && h.span(effortLabel(thread.effort)),
    );

export const ThreadPanel = ThreadPanelNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      SendTurn.layer,
      SendFollowUp.layer,
      SendQueuedMessage.layer,
      RemoveQueuedMessage.layer,
      InterruptThread.layer,
      ClearUsageStop.layer,
      SetUsageResume.layer,
      ContinueStoppedThread.layer,
      LiveUsage.layer,
      RespondToApproval.layer,
      ConfirmRewindThread.layer,
      RewindThread.layer,
      SetModel.layer,
      SetEffort.layer,
      FullToolOutput.layer,
      ArtifactUrl.layer,
      AttachmentUrl.layer,
      ForwardTargets.layer,
      StartProjectThreads.layer,
      DeclineProjectThread.layer,
      SettleProjectActions.layer,
      ClearProjectWaits.layer,
      ResumeProject.layer,
      SetProjectUsageResume.layer,
    ).pipe(Layer.provide(HiramakeClient.layer)),
  ),
);
