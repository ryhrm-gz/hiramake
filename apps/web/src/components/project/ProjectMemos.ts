import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { AppLocale, t } from "../../services/AppLanguage";
import { failureMessage } from "../../services/Commands";
import {
  ConfirmDeleteMemo,
  DeleteProjectMemo,
  ProjectMemoVersions,
  RefreshProjectMemos,
  SavedMemo,
  SaveProjectMemo,
} from "../../services/ProjectCommands";
import { paneErrorClass, paneHeaderClass } from "../files/lib/styles";
import { CenterState, LoadingState, ReadFailure } from "../kit/CenterState";
import { dateTimeLabel } from "../kit/lib/dateTimeLabel";
import { buttonClass, insetFocusRingClass } from "../kit/lib/styles";
import { type MemoDraft, MemoRow, ProjectMemosMessage, ProjectMemosModel } from "./lib/ProjectMemosModel";
import { MemoEditor } from "./MemoEditor";
import { MemoView } from "./MemoView";

type H = Html.H<ProjectMemosMessage>;

const ProjectMemosProps = Schema.Struct({
  projectId: Schema.String,
  connected: Schema.Boolean,
  /** Its tab is shown. */
  active: Schema.Boolean,
  memos: Schema.Array(MemoRow),
  leadId: Schema.String,
  /** The titles of the other threads, by their ids. */
  authors: Schema.Record(Schema.String, Schema.String),
});
type ProjectMemosProps = typeof ProjectMemosProps.Type;

const openMemo = ({ memos }: ProjectMemosProps, { open }: ProjectMemosModel): MemoRow | undefined =>
  memos.find(({ memoId }) => memoId === open);

const save = (projectId: string, draft: MemoDraft) =>
  SaveProjectMemo.make({ projectId, ...draft }).pipe(
    Command.match({
      onSuccess: SavedMemo.match({
        Saved: ({ memoId }) => ProjectMemosMessage.SucceededSave({ memoId }),
        Outdated: () => ProjectMemosMessage.FoundOutdated(),
      }),
      onFailure: (err) => ProjectMemosMessage.FailedChange({ message: err.message }),
    }),
  );

/**
 * What the agents of a project share, for the user to read and to change: the list of the memos, or in its place one of
 * them, with its earlier versions, or a form to write one in.
 *
 * ```
 * section
 * ├─ p  (what went wrong)
 * └─ MemoEditor | MemoView | MemoList
 * ```
 */
export const ProjectMemosNoDeps = Html.component({
  name: "ProjectMemos",
  props: ProjectMemosProps,
  model: ProjectMemosModel,
  message: ProjectMemosMessage,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    versions: {
      query: ProjectMemoVersions,
      args: ({ model, props }) => {
        const memo = props.active && props.connected ? openMemo(props, model) : undefined;
        return memo === undefined
          ? undefined
          : { projectId: props.projectId, memoId: memo.memoId, version: memo.version };
      },
    },
  },
}).make({
  init: () => ({ open: null, version: null, draft: null, saving: false, error: null }),
  update: {
    ClickedMemo: ($, { memoId }) => $.evolve({ open: memoId, version: null, error: null }),
    ClickedBack: ($) => $.evolve({ open: null, version: null, error: null }),
    ClickedNew: ($) => $.evolve({ draft: { memoId: null, title: "", text: "", base: null }, error: null }),
    ClickedEdit: ($, { draft }) => $.evolve({ draft, error: null }),
    UpdatedTitle: ($, { title }) =>
      $.model.draft === null ? $.model : $.evolve({ draft: { ...$.model.draft, title } }),
    UpdatedText: ($, { text }) => ($.model.draft === null ? $.model : $.evolve({ draft: { ...$.model.draft, text } })),
    ClickedCancel: ($) => $.evolve({ draft: null, error: null }),
    ClickedSave: ($) => {
      const { draft } = $.model;
      return draft === null || draft.title.trim() === "" || !$.props.connected || $.model.saving
        ? $.model
        : $.evolve({ saving: true, error: null }).run(save($.props.projectId, draft));
    },
    PickedVersion: ($, { version }) => $.evolve({ version }),
    ClickedRestore: ($, { draft }) =>
      $.model.saving ? $.model : $.evolve({ saving: true, error: null }).run(save($.props.projectId, draft)),
    SucceededSave: ($, { memoId }) => $.evolve({ open: memoId, version: null, draft: null, saving: false }),
    FoundOutdated: ($) => {
      const { draft } = $.model;
      const current = $.props.memos.find(({ memoId }) => memoId === (draft?.memoId ?? $.model.open));
      return $.evolve({
        // Saving once more is then meant to take the place of what the other wrote, which its versions still have.
        draft: draft === null || current === undefined ? draft : { ...draft, base: current.version },
        saving: false,
        error: t()("project.memoOutdated"),
      });
    },
    FailedChange: ($, { message }) => $.evolve({ saving: false, error: message }),
    ClickedDelete: ($, { memoId, title }) =>
      $.run(
        ConfirmDeleteMemo.make({ title }).pipe(
          Command.map((confirmed) => ProjectMemosMessage.CompletedConfirmDelete({ memoId, confirmed })),
        ),
      ),
    CompletedConfirmDelete: ($, { memoId, confirmed }) =>
      confirmed
        ? $.evolve({ error: null }).run(
            DeleteProjectMemo.make({ projectId: $.props.projectId, memoId }).pipe(
              Command.match({
                onSuccess: () => ProjectMemosMessage.SucceededDelete(),
                onFailure: (err) => ProjectMemosMessage.FailedChange({ message: err.message }),
              }),
            ),
          )
        : $.model,
    SucceededDelete: ($) => $.evolve({ open: null, version: null }),
    ClickedRetry: ($) => $.run(RefreshProjectMemos.make()),
  },
  view: (h, model) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { connected, memos, leadId, authors } = h.props;
    const memo = openMemo(h.props, model);
    const busy = model.saving || h.isRunning(DeleteProjectMemo) || h.isRunning(ConfirmDeleteMemo);
    const authorOf = (threadId: string | null) => {
      if (threadId === null) return tr("thread.you");
      return threadId === leadId ? tr("common.projectLead") : (authors[threadId] ?? tr("common.thread"));
    };
    const context = { disabled: !connected || busy, authorOf, language: lang };
    const content = () => {
      if (model.draft !== null) return [MemoEditor(h, model.draft, context)];
      if (memo === undefined) return MemoList(h, memos, context);
      return AsyncResult.match(h.queries.versions, {
        onInitial: () => [LoadingState(h, tr("common.loading"))],
        onFailure: ({ cause }) => [
          ReadFailure(h, {
            heading: tr("project.memoLoadFailed"),
            text: failureMessage(cause),
            connected,
            onRetry: ProjectMemosMessage.ClickedRetry(),
            language: lang,
          }),
        ],
        onSuccess: ({ value }) => MemoView(h, { memo, versions: value, version: model.version }, context),
      });
    };
    return h.section
      .attr("aria-label", tr("common.toolProjectMemos"))
      .class("flex-1 min-h-0 flex flex-col overflow-hidden")
      .children(
        model.error !== null && h.p.attr("role", "alert").class(paneErrorClass).children(model.error),
        ...content(),
      );
  },
});

/** What every part of the panel needs. */
export interface MemoContext {
  readonly disabled: boolean;
  readonly authorOf: (threadId: string | null) => string;
  readonly language: Language | undefined;
}

/**
 * ```
 * header
 * ├─ span  what the memos are for
 * └─ button  adds one
 * CenterState (no memos) | ul
 * └─ li > button (one per memo)
 * ```
 */
const MemoList = (h: H, memos: ReadonlyArray<MemoRow>, { disabled, authorOf, language }: MemoContext) => {
  const tr = t(language);
  return [
    h.header
      .class(paneHeaderClass)
      .children(
        h.span.class("min-w-0 truncate text-xs text-tx-2").children(tr("project.memosHint")),
        Button(h, { props: { disabled }, onPress: ProjectMemosMessage.ClickedNew() })
          .class("shrink-0", buttonClass("secondary", "xs"))
          .children(tr("project.newMemo")),
      ),
    memos.length === 0
      ? CenterState(h, { text: tr("project.noMemos") })
      : h.ul.class("flex-1 min-h-0 overflow-y-auto px-2 py-2 flex flex-col gap-px").children(
          memos.map(({ memoId, title, updatedAt, updatedBy }) =>
            h.li.key(memoId).children(
              Button(h, { onPress: ProjectMemosMessage.ClickedMemo({ memoId }) })
                .class(
                  "w-full min-w-0 flex flex-col px-2.5 py-1.5 rounded-lg text-left cursor-pointer hover:bg-bg-2",
                  insetFocusRingClass,
                )
                .children(
                  h.span.attr("title", title).class("max-w-full truncate text-sm leading-4.5").children(title),
                  h.span
                    .class("max-w-full truncate text-2xs leading-4.5 text-tx-2 tabular-nums")
                    .children(`${dateTimeLabel(updatedAt, language)} · ${authorOf(updatedBy)}`),
                ),
            ),
          ),
        ),
  ];
};
