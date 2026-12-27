import { Layer, Schema } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { AgentSettings, ProviderCatalogEntry, ThreadState } from "@hiramake/protocol";
import { HiramakeClient } from "../../services/HiramakeClient";
import {
  InterruptThread,
  RemoveQueuedMessage,
  RespondToApproval,
  SendFollowUp,
  SendQueuedMessage,
  SendTurn,
  SetEffort,
  SetModel,
} from "../../services/Commands";
import { effortLabel, modelDisplayName, providerLabel } from "../../state/WorkspaceState";
import { FullToolOutput } from "../../services/ToolOutputs";
import { ArtifactUrl } from "../../services/Artifacts";
import { AttachmentUrl } from "../../services/Attachments";
import { ProviderLogo } from "../icon/ProviderLogo";
import { buttonClass } from "../kit/lib/styles";
import { ApprovalCardNoDeps } from "./ApprovalCard";
import { ThreadComposerNoDeps } from "./Composer";
import { ErrorAlert } from "./ErrorAlert";
import { ThreadPanelMessage, ThreadPanelModel } from "./lib/ThreadPanelModel";
import { QueuedMessagesNoDeps } from "./QueuedMessages";
import { ThreadFooter, threadFooterRowClass } from "./ThreadFooter";
import { ThreadPlan } from "./ThreadPlan";
import { ThreadTimeline } from "./Timeline";
import { threadColumnClass, threadPaneClass } from "./lib/styles";

type H = Html.H<ThreadPanelMessage>;

/** What the composer, the queue and the cards tell of goes in the panel's own alert. */
const showErrors = {
  Failed: ({ message }: { readonly message: string }) => ThreadPanelMessage.FailedAction({ message }),
  ClearedError: () => ThreadPanelMessage.DismissedError(),
};

const ThreadPanelDef = Html.component({
  name: "ThreadPanel",
  props: Schema.Struct({
    thread: ThreadState,
    /** The branch the server last reported for the thread's folder. */
    branch: Schema.optional(Schema.NullOr(Schema.String)),
    /** The user's home folder, shown as `~`. */
    homeDir: Schema.optional(Schema.NullOr(Schema.String)),
    connected: Schema.Boolean,
    /** Its worktree was deleted: the history stays readable, but it takes no more messages. */
    archived: Schema.optional(Schema.Boolean),
    agentSettings: AgentSettings,
    providerCatalog: Schema.NullOr(ProviderCatalogEntry),
    modelsLoading: Schema.optional(Schema.Boolean),
  }),
  model: ThreadPanelModel,
  message: ThreadPanelMessage,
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
          connected: $.props.connected,
          agentSettings: $.props.agentSettings,
          providerCatalog: $.props.providerCatalog,
          modelsLoading: $.props.modelsLoading,
        },
        onEmit: { ...showErrors, Commented: () => ThreadPanelMessage.ClosedSubagent() },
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
      keys: $.props.thread.pendingApprovals.map((a) => a.requestId),
      props: (requestId) => ({
        threadId: $.props.thread.threadId,
        cwd: $.props.thread.cwd,
        approval: $.props.thread.pendingApprovals.find((a) => a.requestId === requestId)!,
        connected: $.props.connected,
      }),
      onEmit: showErrors,
    }),
  }),
});

/**
 * ```
 * section panel
 * ├─ ThreadTimeline
 * ├─ section approvals-panel  h.children.approvals(...) (while approvals are pending)
 * ├─ div  h.children.queue() (while messages are queued)
 * ├─ div  ErrorAlert (while there is an error)
 * ├─ ThreadPlan
 * ├─ h.children.composer() | ArchivedNotice
 * └─ ThreadFooter | ArchivedFooter
 * ```
 *
 * While the thread of a subagent is shown, `SubagentNotice` is there in place of the queue, the plan, the composer and
 * the footer, which are all for the thread itself.
 */
export const ThreadPanelNoDeps = ThreadPanelDef.make({
  init: () => ({ error: null, planOpen: true, subagent: null }),
  update: {
    FailedAction: ($, { message }) => $.evolve({ error: message }),
    DismissedError: ($) => ($.model.error === null ? $.model : $.evolve({ error: null })),
    ToggledPlan: ($, { open }) => $.evolve({ planOpen: open }),
    OpenedSubagent: ($, { toolUseId }) => $.evolve({ subagent: toolUseId }),
    ClosedSubagent: ($) => ($.model.subagent === null ? $.model : $.evolve({ subagent: null })),
  },
  view: (h, model) => {
    const { thread } = h.props;
    const { subagent } = model;
    return h.section.class("flex-1 min-h-0 flex flex-col bg-bg", threadPaneClass).children(
      ThreadTimeline(h, {
        props: {
          threadId: thread.threadId,
          provider: thread.provider,
          cwd: thread.cwd,
          activeTurnId: thread.activeTurnId,
          subagent,
        },
        onEmit: { OpenedSubagent: ({ toolUseId }) => ThreadPanelMessage.OpenedSubagent({ toolUseId }) },
      }),
      thread.pendingApprovals.length > 0 &&
        h.section
          .attr("aria-label", "承認待ち")
          .class("shrink-0 mb-2.5 max-h-[55vh] overflow-y-auto")
          .children(
            h.div
              .class("flex flex-col gap-2.5", threadColumnClass)
              .children(thread.pendingApprovals.map((a) => h.children.approvals(a.requestId))),
          ),
      subagent === null &&
        h.props.archived !== true &&
        thread.queuedMessages.length > 0 &&
        h.div.key("queue").class("shrink-0 mb-2.5", threadColumnClass).children(h.children.queue()),
      model.error !== null &&
        h.div
          .class("shrink-0 pb-2", threadColumnClass)
          .children(ErrorAlert(h, model.error, ThreadPanelMessage.DismissedError())),
      subagent !== null && SubagentNotice(h),
      // Right before the composer, which it goes on behind.
      subagent === null &&
        ThreadPlan(h, {
          key: "plan",
          props: { threadId: thread.threadId, activeTurnId: thread.activeTurnId, open: model.planOpen },
          onEmit: { Toggled: ({ open }) => ThreadPanelMessage.ToggledPlan({ open }) },
        }),
      subagent === null && (h.props.archived === true ? ArchivedNotice(h) : h.children.composer()),
      subagent === null &&
        h.div
          .class("shrink-0", threadColumnClass)
          .children(
            h.props.archived === true
              ? ArchivedFooter(h, thread, h.props.providerCatalog)
              : ThreadFooter(h, { ...h.props, path: thread.cwd }),
          ),
    );
  },
});

/** Takes the composer's place while the thread of a subagent is shown, which only the agent writes to. */
const SubagentNotice = (h: H) =>
  h.div
    .key("subagent-notice")
    .class("shrink-0 pb-4", threadColumnClass)
    .children(
      h.div
        .attr("role", "note")
        .class("flex items-center gap-3 py-2.5 pl-4 pr-3 rounded-2xl border border-ui bg-bg-2 text-tx-2 text-sm")
        .children(
          h.span.class("min-w-0").children("サブエージェントには返信できません。"),
          Button(h, { onPress: ThreadPanelMessage.ClosedSubagent() })
            .class("ml-auto", buttonClass("secondary", "xs"))
            .children("元のスレッドに戻る"),
        ),
    );

/** Takes the composer's place once the thread's worktree is deleted. */
const ArchivedNotice = (h: H) =>
  h.div
    .class("shrink-0", threadColumnClass)
    .children(
      h.p
        .attr("role", "note")
        .class("py-3 px-4 rounded-2xl border border-ui bg-bg-2 text-tx-2 text-sm")
        .children("このスレッドの Worktree は削除されています。履歴は読み取り専用です。"),
    );

/** `footer`: what an archived thread ran with, as it has neither a branch nor a composer any more. */
const ArchivedFooter = (h: H, thread: ThreadState, catalog: ProviderCatalogEntry | null) =>
  h.footer.class("shrink-0").children(h.div.class(threadFooterRowClass).children(ThreadModel(h, thread, catalog)));

/** `span`: the provider's logo, the model and its effort, as the app shows them in the composer. */
const ThreadModel = (h: H, thread: ThreadState, catalog: ProviderCatalogEntry | null) =>
  h.span
    .class("ml-auto shrink-0 inline-flex items-center gap-1.5")
    .children(
      ProviderLogo(h, thread.provider, { size: "1.2em", label: providerLabel(thread.provider) }),
      h.span.class("text-tx").children(modelDisplayName(thread.model, catalog) ?? "モデル不明"),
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
      RespondToApproval.layer,
      SetModel.layer,
      SetEffort.layer,
      FullToolOutput.layer,
      ArtifactUrl.layer,
      AttachmentUrl.layer,
    ).pipe(Layer.provide(HiramakeClient.layer)),
  ),
);
