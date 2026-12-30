import { Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { ProjectState, type ProjectThreadStatus, ProjectThreadStatuses } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import {
  CompleteProjectThread,
  DeclineProjectThread,
  PauseProject,
  ResumeProject,
  StartProjectThreads,
} from "../../services/ProjectCommands";
import { paneErrorClass, paneHeaderClass } from "../files/lib/styles";
import arrowBackSvg from "@hiramake/design/icons/arrow-back.svg" with { type: "text" };
import checkSvg from "@hiramake/design/icons/check.svg" with { type: "text" };
import playSvg from "@hiramake/design/icons/play.svg" with { type: "text" };
import { defineIcon, type IconView } from "../icon/Icon";
import { CloseIcon } from "../icon/glyphs";
import { CenterState } from "../kit/CenterState";
import { buttonClass, iconButtonClass, insetFocusRingClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { projectStatusLabel } from "./lib/projectStatus";
import { ProjectRow, rowNoteLabel } from "./lib/projectRows";
import { ThreadStandingNoDeps } from "./ThreadStanding";
import { ThreadStatusMark } from "./ThreadStatusMark";

const StartIcon = defineIcon(playSvg, { size: 14 });
const CompleteIcon = defineIcon(checkSvg, { size: 14 });
const ReopenIcon = defineIcon(arrowBackSvg, { size: 14 });

export const ProjectThreadsMessage = UiSchema.TaggedEnum({
  ClickedThread: { threadId: Schema.String },
  ClickedStart: { itemId: Schema.String },
  ClickedDecline: { itemId: Schema.String },
  ClickedComplete: { itemId: Schema.String, completed: Schema.Boolean },
  ClickedPause: {},
  ClickedResume: {},
  SucceededChange: {},
  FailedChange: { message: Schema.String },
});
type ProjectThreadsMessage = typeof ProjectThreadsMessage.Type;

export const ProjectThreadsEvents = UiSchema.TaggedEnum({ OpenedThread: { threadId: Schema.String } });

type H = Html.H<ProjectThreadsMessage>;

const settled = Command.match({
  onSuccess: () => ProjectThreadsMessage.SucceededChange(),
  onFailure: (err: { readonly message: string }) => ProjectThreadsMessage.FailedChange({ message: err.message }),
});

/**
 * All threads of a project by how they stand, those first that the user has to see to. A press on one opens it.
 *
 * ```
 * section
 * ├─ header
 * │  ├─ span  how many work
 * │  └─ button  pause | resume
 * ├─ p  (that it is paused)
 * ├─ p  (what went wrong)
 * └─ CenterState (no threads) | div  scrolls
 *    └─ StatusGroup (one per status)
 * ```
 */
export const ProjectThreadsNoDeps = Html.component({
  name: "ProjectThreads",
  props: Schema.Struct({
    projectId: Schema.String,
    paused: ProjectState.fields.paused,
    connected: Schema.Boolean,
    /** Its tab is shown. */
    active: Schema.Boolean,
    rows: Schema.Array(ProjectRow),
  }),
  model: Schema.Struct({ error: Schema.NullOr(Schema.String) }),
  message: ProjectThreadsMessage,
  events: ProjectThreadsEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ error: null }),
  update: {
    ClickedThread: ($, { threadId }) => $.emit(ProjectThreadsEvents.OpenedThread({ threadId })),
    ClickedStart: ($, { itemId }) =>
      $.evolve({ error: null }).run(
        StartProjectThreads.make({ projectId: $.props.projectId, itemIds: [itemId] }).pipe(settled),
      ),
    ClickedDecline: ($, { itemId }) =>
      $.evolve({ error: null }).run(DeclineProjectThread.make({ projectId: $.props.projectId, itemId }).pipe(settled)),
    ClickedComplete: ($, { itemId, completed }) =>
      $.evolve({ error: null }).run(
        CompleteProjectThread.make({ projectId: $.props.projectId, itemId, completed }).pipe(settled),
      ),
    ClickedPause: ($) =>
      $.evolve({ error: null }).run(PauseProject.make({ projectId: $.props.projectId }).pipe(settled)),
    ClickedResume: ($) =>
      $.evolve({ error: null }).run(ResumeProject.make({ projectId: $.props.projectId }).pipe(settled)),
    SucceededChange: ($) => $.model,
    FailedChange: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, { error }) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { paused, connected, active, rows } = h.props;
    const busy =
      h.isRunning(StartProjectThreads) ||
      h.isRunning(DeclineProjectThread) ||
      h.isRunning(CompleteProjectThread) ||
      h.isRunning(PauseProject) ||
      h.isRunning(ResumeProject);
    const context = { disabled: !connected || busy, active: active && connected, language: lang };
    return h.section
      .attr("aria-label", tr("common.toolProjectThreads"))
      .class("flex-1 min-h-0 flex flex-col overflow-hidden")
      .children(
        h.header.class(paneHeaderClass).children(
          h.span
            .class("min-w-0 truncate text-xs text-tx-2 tabular-nums")
            .children(tr("project.threadCount", { count: rows.length })),
          Button(h, {
            props: { disabled: context.disabled },
            onPress: paused === null ? ProjectThreadsMessage.ClickedPause() : ProjectThreadsMessage.ClickedResume(),
          })
            .class("shrink-0", buttonClass(paused === null ? "secondary" : "primary", "xs"))
            .children(paused === null ? tr("project.pause") : tr("project.resume")),
        ),
        paused !== null &&
          h.p
            .class("shrink-0 py-1.75 px-3 bg-bg-2 border-b border-ui text-xs text-tx-2")
            .children(paused === "usage" ? tr("project.pausedByUsage") : tr("project.pausedByUser")),
        error !== null && h.p.attr("role", "alert").class(paneErrorClass).children(error),
        rows.length === 0
          ? CenterState(h, { text: tr("project.noThreads") })
          : h.div.class("flex-1 min-h-0 overflow-y-auto px-2 py-2 flex flex-col gap-3").children(
              ProjectThreadStatuses.map((status) => ({
                status,
                rows: rows.filter((row) => row.status === status),
              }))
                .filter((group) => group.rows.length > 0)
                .map((group) => StatusGroup(h, group, context)),
            ),
      );
  },
});

interface RowContext {
  readonly disabled: boolean;
  /** Whether to read how the pull requests are. */
  readonly active: boolean;
  readonly language: Language | undefined;
}

/**
 * ```
 * section
 * ├─ h3  the status, and how many there are
 * └─ ul
 *    └─ ThreadRow (one per thread)
 * ```
 */
const StatusGroup = (
  h: H,
  { status, rows }: { readonly status: ProjectThreadStatus; readonly rows: ReadonlyArray<ProjectRow> },
  context: RowContext,
) => {
  const label = projectStatusLabel(status, context.language);
  return h.section
    .key(status)
    .attr("aria-label", label)
    .children(
      h.h3
        .class("flex items-center gap-1.5 h-7 px-2.5 text-xs font-normal text-tx-2")
        .children(label, h.span.class("tabular-nums text-tx-3").children(String(rows.length))),
      h.ul.class("flex flex-col gap-px").children(rows.map((row) => ThreadRow(h, row, context))),
    );
};

/**
 * ```
 * li
 * ├─ button | div  the title over the repository and how it is, then the mark
 * └─ RowActions, on hover
 * ```
 */
const ThreadRow = (h: H, row: ProjectRow, context: RowContext) => {
  const { threadId } = row;
  const shape = "flex-1 min-w-0 flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left";
  return h.li
    .key(row.itemId)
    .class("group/thread relative flex items-center rounded-lg hover:bg-bg-2 focus-within:bg-bg-2")
    .children(
      threadId === null
        ? h.div.class(shape).children(...RowContent(h, row, context))
        : Button(h, { onPress: ProjectThreadsMessage.ClickedThread({ threadId }) })
            .class(shape, "cursor-pointer", insetFocusRingClass)
            .children(...RowContent(h, row, context)),
      RowActions(h, row, context),
    );
};

const RowContent = (h: H, row: ProjectRow, { active, language }: RowContext) => {
  const mark = ThreadStatusMark(h, row.status);
  return [
    h.span.class("flex-1 min-w-0 flex flex-col").children(
      h.span
        .attr("title", row.title)
        .class("truncate text-sm leading-4.5", row.status === "completed" ? "text-tx-2" : "text-tx")
        .children(row.title),
      h.span
        .class("flex items-center gap-1.5 text-2xs leading-4.5 text-tx-2")
        .children(
          h.span.class("min-w-0 truncate").children(row.repository),
          row.note !== null &&
            h.span.class("shrink-0 before:content-['·'] before:mr-1.5").children(rowNoteLabel(row.note, language)),
          active &&
            row.reviewPath !== null &&
            ThreadStandingNoDeps(h, { key: row.itemId, props: { path: row.reviewPath } }),
        ),
    ),
    mark !== false && h.span.class("shrink-0 inline-flex items-center").children(mark),
  ];
};

/** `span`: what the user can do with a thread besides opening it. */
const RowActions = (h: H, { itemId, title, status, threadId }: ProjectRow, { disabled, language }: RowContext) => {
  const tr = t(language);
  const action = (key: string, label: string, named: string, icon: IconView, onPress: ProjectThreadsMessage) =>
    withTip(h, {
      key: `${key}:${itemId}`,
      label,
      trigger: Button(h, { props: { disabled }, onPress })
        .attr("aria-label", named)
        .class(iconButtonClass())
        .children(icon(h)),
    });
  const canStart = status === "proposed" || (status === "needsYou" && threadId === null);
  const canDecline = canStart || (status === "waiting" && threadId === null);
  const canComplete = threadId !== null && (status === "needsYou" || status === "review");
  const canReopen = threadId !== null && status === "completed";
  if (!canStart && !canDecline && !canComplete && !canReopen) return false;
  return h.span
    .class(
      "absolute right-1.5 flex items-center gap-0.5 rounded-lg bg-bg-2 pl-1 pointer-fine:opacity-0 group-hover/thread:opacity-100 group-focus-within/thread:opacity-100",
    )
    .children(
      canDecline &&
        action(
          "decline",
          tr("project.decline"),
          tr("project.declineNamed", { title }),
          CloseIcon,
          ProjectThreadsMessage.ClickedDecline({ itemId }),
        ),
      canStart &&
        action(
          "start",
          tr("project.start"),
          tr("project.startNamed", { title }),
          StartIcon,
          ProjectThreadsMessage.ClickedStart({ itemId }),
        ),
      canComplete &&
        action(
          "complete",
          tr("project.complete"),
          tr("project.completeNamed", { title }),
          CompleteIcon,
          ProjectThreadsMessage.ClickedComplete({ itemId, completed: true }),
        ),
      canReopen &&
        action(
          "reopen",
          tr("project.reopen"),
          tr("project.reopenNamed", { title }),
          ReopenIcon,
          ProjectThreadsMessage.ClickedComplete({ itemId, completed: false }),
        ),
    );
};
