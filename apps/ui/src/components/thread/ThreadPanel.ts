import { Layer, Schema } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { AgentSettings, ProviderCatalogEntry, ThreadState } from "@hiramake/protocol";
import { HiramakeClient } from "../../services/HiramakeClient";
import { InterruptThread, RespondToApproval, SendTurn, SetEffort, SetModel } from "../../services/Commands";
import { effortLabel, modelDisplayName, providerLabel, threadStatusLabel, tildePath } from "../../state/WorkspaceState";
import { FullToolOutput } from "../../services/ToolOutputs";
import { AttachmentUrl } from "../../services/Attachments";
import { WorktreeBranchNoDeps } from "../git/WorktreeBranch";
import { ProviderLogo } from "../icon/ProviderLogo";
import { ApprovalCardNoDeps } from "./ApprovalCard";
import { ThreadComposerNoDeps } from "./Composer";
import { ThreadPanelMessage, ThreadPanelModel } from "./lib/ThreadPanelModel";
import { ThreadTimeline } from "./Timeline";
import { CloseIcon } from "../icon/glyphs";
import { defineIcon } from "../icon/Icon";
import { threadAlertClass, threadColumnClass, threadPaneClass } from "./lib/styles";
import folderSvg from "@tabler/icons/outline/folder.svg" with { type: "text" };

const FolderIcon = defineIcon(folderSvg, { size: 12 });

type H = Html.H<ThreadPanelMessage>;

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
    agentSettings: Schema.optional(AgentSettings),
    providerCatalog: Schema.optional(Schema.NullOr(ProviderCatalogEntry)),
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
          status: $.props.thread.status,
          model: $.props.thread.model,
          effort: $.props.thread.effort,
          connected: $.props.connected,
          ...($.props.agentSettings !== undefined ? { agentSettings: $.props.agentSettings } : {}),
          ...($.props.providerCatalog !== undefined ? { providerCatalog: $.props.providerCatalog } : {}),
          ...($.props.modelsLoading !== undefined ? { modelsLoading: $.props.modelsLoading } : {}),
        },
        onEmit: {
          Failed: ({ message }) => ThreadPanelMessage.FailedAction({ message }),
          ClearedError: () => ThreadPanelMessage.DismissedError(),
        },
      }),
    approvals: Component.childMany<typeof ApprovalCardNoDeps, ThreadPanelMessage>(ApprovalCardNoDeps, {
      keys: $.props.thread.pendingApprovals.map((a) => a.requestId),
      props: (requestId) => ({
        threadId: $.props.thread.threadId,
        cwd: $.props.thread.cwd,
        approval: $.props.thread.pendingApprovals.find((a) => a.requestId === requestId)!,
        connected: $.props.connected,
      }),
      onEmit: {
        Failed: ({ message }) => ThreadPanelMessage.FailedAction({ message }),
        ClearedError: () => ThreadPanelMessage.DismissedError(),
      },
    }),
  }),
});

/**
 * ```
 * section panel
 * ├─ ThreadTimeline
 * ├─ section approvals-panel  h.children.approvals(...) (while approvals are pending)
 * ├─ ThreadAlert (while there is an error)
 * ├─ h.children.composer() | ArchivedNotice
 * └─ ThreadFooter
 * ```
 */
export const ThreadPanelNoDeps = ThreadPanelDef.make({
  init: () => ({ error: null }),
  update: {
    FailedAction: ($, { message }) => $.evolve({ error: message }),
    DismissedError: ($) => ($.model.error === null ? $.model : $.evolve({ error: null })),
  },
  view: (h, model) => {
    const { thread } = h.props;
    return h.section.class("flex-1 min-h-0 flex flex-col bg-bg", threadPaneClass).children(
      ThreadTimeline(h, {
        props: {
          threadId: thread.threadId,
          provider: thread.provider,
          cwd: thread.cwd,
          pendingApprovalsCount: thread.pendingApprovals.length,
          activeTurnId: thread.activeTurnId,
        },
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
      model.error !== null && ThreadAlert(h, model.error),
      h.props.archived === true ? ArchivedNotice(h) : h.children.composer(),
      ThreadFooter(h, h.props),
    );
  },
});

/** `div`: the last action's error, dismissable. */
const ThreadAlert = (h: H, error: string) =>
  h.div.class("shrink-0 pb-2", threadColumnClass).children(
    h.div
      .attr("role", "alert")
      .class(threadAlertClass)
      .children(
        h.span.class("min-w-0 wrap-anywhere").children(error),
        Button(h, { onPress: ThreadPanelMessage.DismissedError() })
          .class("shrink-0 inline-flex p-0.5 cursor-pointer")
          .attr("aria-label", "エラーを閉じる")
          .children(CloseIcon(h)),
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

/**
 * `footer`: the folder the thread runs in, its branch and the thread's status. An archived thread has neither a branch
 * nor a composer any more, and shows what it ran with.
 */
const ThreadFooter = (
  h: H,
  props: {
    readonly thread: ThreadState;
    readonly branch?: string | null | undefined;
    readonly homeDir?: string | null | undefined;
    readonly connected: boolean;
    readonly archived?: boolean | undefined;
    readonly providerCatalog?: ProviderCatalogEntry | null | undefined;
  },
) => {
  const { thread } = props;
  return h.footer.class("shrink-0", threadColumnClass).children(
    h.div.class("flex items-center gap-3 h-8 px-2 text-2xs text-tx-2").children(
      h.span
        .attr("title", thread.cwd)
        .class("min-w-0 flex items-center gap-1.5")
        .children(
          FolderIcon(h).class("shrink-0"),
          h.span.class("truncate").children(tildePath(thread.cwd, props.homeDir ?? null)),
        ),
      props.archived !== true &&
        WorktreeBranchNoDeps(h, {
          key: "branch",
          props: { path: thread.cwd, branch: props.branch ?? null, connected: props.connected },
        }),
      h.span
        .class("ml-auto shrink-0 flex items-center gap-3")
        .children(
          props.archived === true && [
            ThreadModel(h, thread, props.providerCatalog),
          ],
          h.span(threadStatusLabel(thread.status)),
        ),
    ),
  );
};

/** `span`: the provider's logo, the model and its effort, as the app shows them in the composer. */
const ThreadModel = (h: H, thread: ThreadState, catalog: ProviderCatalogEntry | null | undefined) =>
  h.span
    .class("inline-flex items-center gap-1.5")
    .children(
      ProviderLogo(h, thread.provider, { size: "1.2em", label: providerLabel(thread.provider) }),
      h.span.class("text-tx").children(modelDisplayName(thread.model, catalog) ?? "モデル不明"),
      thread.effort !== null && h.span(effortLabel(thread.effort)),
    );

export const ThreadPanel = ThreadPanelNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      SendTurn.layer,
      InterruptThread.layer,
      RespondToApproval.layer,
      SetModel.layer,
      SetEffort.layer,
      FullToolOutput.layer,
      AttachmentUrl.layer,
    ).pipe(Layer.provide(HiramakeClient.layer)),
  ),
);
