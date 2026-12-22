import { Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import type { Html as HtmlNS } from "effect/ui/html";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import folderSvg from "@tabler/icons/outline/folder.svg" with { type: "text" };
import { ProjectState, WorktreeSetup } from "@hiramake/protocol";
import { UpdateProjectWorktreeSetup } from "../../services/Commands";
import { basenameOf, tildePath } from "../../state/WorkspaceState";
import { defineIcon } from "../icon/Icon";
import { buttonClass, inputClass } from "../kit/lib/styles";
import { SettingsGroup } from "./SettingsRow";

const FolderIcon = defineIcon(folderSvg);

const formatCopyFiles = (files: ReadonlyArray<string>): string => files.join("\n");

const parseCopyFiles = (text: string): ReadonlyArray<string> =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");

const textareaClass = `${inputClass("sm")} font-mono leading-relaxed resize-y min-h-18`;
const alertClass = "py-2 px-3 rounded-lg bg-re-bg border border-re-ui text-re-tx text-xs";

const ProjectSetupCardModel = Schema.Struct({
  copyFilesDraft: Schema.String,
  setupCommandDraft: Schema.String,
  savedSetup: WorktreeSetup,
  error: Schema.NullOr(Schema.String),
  saved: Schema.Boolean,
});

const ProjectSetupCardMessage = UiSchema.TaggedEnum({
  UpdatedCopyFiles: { value: Schema.String },
  UpdatedSetupCommand: { value: Schema.String },
  Submitted: {},
  ClickedReset: {},
  SyncedSetup: { worktreeSetup: WorktreeSetup },
  SucceededSave: { worktreeSetup: WorktreeSetup },
  FailedSave: { message: Schema.String },
});

const ProjectSetupCardDef = Html.component({
  name: "ProjectSetupCard",
  props: Schema.Struct({
    project: ProjectState,
    homeDir: Schema.optional(Schema.NullOr(Schema.String)),
    connected: Schema.Boolean,
  }),
  model: ProjectSetupCardModel,
  message: ProjectSetupCardMessage,
});

/**
 * Per-project card for configuring files copied and command run automatically when a worktree is created.
 *
 * ```
 * section <project>
 * └─ form
 *    ├─ label "コピーするファイル / フォルダ"  textarea
 *    ├─ label "セットアップコマンド"           textarea
 *    ├─ div alert (when save fails)
 *    └─ div actions  Save, Reset, "保存しました"
 * ```
 */
export const ProjectSetupCardNoDeps = ProjectSetupCardDef.make({
  init: ($) => ({
    copyFilesDraft: formatCopyFiles($.props.project.worktreeSetup.copyFiles),
    setupCommandDraft: $.props.project.worktreeSetup.setupCommand,
    savedSetup: $.props.project.worktreeSetup,
    error: null,
    saved: false,
  }),
  onPropsChange: (props, previous) => {
    const prev = previous.project.worktreeSetup;
    const next = props.project.worktreeSetup;
    const same =
      prev.setupCommand === next.setupCommand &&
      prev.copyFiles.length === next.copyFiles.length &&
      prev.copyFiles.every((file, idx) => file === next.copyFiles[idx]);
    return same ? undefined : ProjectSetupCardMessage.SyncedSetup({ worktreeSetup: next });
  },
  update: {
    UpdatedCopyFiles: ($, { value }) => $.evolve({ copyFilesDraft: value, error: null, saved: false }),
    UpdatedSetupCommand: ($, { value }) => $.evolve({ setupCommandDraft: value, error: null, saved: false }),
    Submitted: ($) => {
      if (!$.props.connected) return $.model;
      const worktreeSetup: WorktreeSetup = {
        copyFiles: parseCopyFiles($.model.copyFilesDraft),
        setupCommand: $.model.setupCommandDraft,
      };
      return $.evolve({ error: null, saved: false }).run(
        UpdateProjectWorktreeSetup.make({ cwd: $.props.project.cwd, worktreeSetup }).pipe(
          Command.match({
            onSuccess: ({ worktreeSetup: normalized }) =>
              ProjectSetupCardMessage.SucceededSave({ worktreeSetup: normalized }),
            onFailure: (err) => ProjectSetupCardMessage.FailedSave({ message: err.message }),
          }),
        ),
      );
    },
    ClickedReset: ($) =>
      $.evolve({
        copyFilesDraft: formatCopyFiles($.model.savedSetup.copyFiles),
        setupCommandDraft: $.model.savedSetup.setupCommand,
        error: null,
        saved: false,
      }),
    SyncedSetup: ($, { worktreeSetup }) =>
      $.evolve({
        copyFilesDraft: formatCopyFiles(worktreeSetup.copyFiles),
        setupCommandDraft: worktreeSetup.setupCommand,
        savedSetup: worktreeSetup,
      }),
    SucceededSave: ($, { worktreeSetup }) =>
      $.evolve({
        copyFilesDraft: formatCopyFiles(worktreeSetup.copyFiles),
        setupCommandDraft: worktreeSetup.setupCommand,
        savedSetup: worktreeSetup,
        error: null,
        saved: true,
      }),
    FailedSave: ($, { message }) => $.evolve({ error: message, saved: false }),
  },
  view: (h, model) => {
    const { project, connected } = h.props;
    const saving = h.isRunning(UpdateProjectWorktreeSetup);
    const savedCopyFiles = formatCopyFiles(model.savedSetup.copyFiles);
    const unchanged =
      model.copyFilesDraft === savedCopyFiles && model.setupCommandDraft === model.savedSetup.setupCommand;
    const name = basenameOf(project.cwd);
    const shownPath = tildePath(project.cwd, h.props.homeDir ?? null);
    return SettingsGroup(
      h,
      {
        label: name,
        heading: h.span
          .class("flex items-center gap-2 min-w-0")
          .children(
            FolderIcon(h).class("shrink-0 text-tx-2"),
            h.span.class("shrink-0 font-medium text-tx").children(name),
            h.span
              .attr("title", project.cwd)
              .class("min-w-0 truncate font-mono text-2xs text-tx-2")
              .children(shownPath),
          ),
      },
      h.form
        .class("flex flex-col gap-4 py-4")
        .on("submit", ProjectSetupCardMessage.Submitted())
        .children(
          h.label.class("flex flex-col gap-1.5").children(
            h.span.class("text-sm").children("コピーするファイル / フォルダ"),
            h.span
              .class("text-xs text-tx-2")
              .children(
                "新しい Worktree を作成したときに、プロジェクトフォルダからコピーする相対パスを 1 行につき 1 つ入力します。存在しないパスはスキップされます。",
              ),
            h.textarea
              .attrs({
                rows: "3",
                placeholder: ".env\n.env.local",
                spellcheck: "false",
                "aria-label": `${name} でコピーするファイル / フォルダ`,
              })
              .disabled(saving)
              .value(model.copyFilesDraft)
              .on("input", ({ value }) => ProjectSetupCardMessage.UpdatedCopyFiles({ value }))
              .class(textareaClass),
          ),
          h.label.class("flex flex-col gap-1.5").children(
            h.span.class("text-sm").children("セットアップコマンド"),
            h.span
              .class("text-xs text-tx-2")
              .children(
                "ファイルのコピー後に、新しい Worktree のフォルダで実行するシェルコマンドです。環境変数 ",
                h.span.class("font-mono text-2xs").children("HIRAMAKE_PROJECT_DIR"),
                "・",
                h.span.class("font-mono text-2xs").children("HIRAMAKE_WORKTREE_DIR"),
                "・",
                h.span.class("font-mono text-2xs").children("HIRAMAKE_WORKTREE_BRANCH"),
                " が使えます。",
              ),
            h.textarea
              .attrs({
                rows: "3",
                placeholder: "bun install",
                spellcheck: "false",
                "aria-label": `${name} のセットアップコマンド`,
              })
              .disabled(saving)
              .value(model.setupCommandDraft)
              .on("input", ({ value }) => ProjectSetupCardMessage.UpdatedSetupCommand({ value }))
              .class(textareaClass),
          ),
          model.error !== null && h.div.attr("role", "alert").class(alertClass).children(model.error),
          h.div.class("flex items-center gap-2").children(
            Button(h, { props: { type: "submit", disabled: !connected || saving || unchanged } })
              .class(buttonClass("primary"))
              .children(saving ? "保存中…" : "保存"),
            Button(h, {
              props: { disabled: saving || unchanged },
              onPress: ProjectSetupCardMessage.ClickedReset(),
            })
              .class(buttonClass("secondary"))
              .children("元に戻す"),
            model.saved &&
              model.error === null &&
              unchanged &&
              h.span.attr("role", "status").class("ml-1 text-xs text-tx-2").children("保存しました"),
          ),
        ),
    );
  },
});

const ProjectsSectionDef = Html.component({
  name: "ProjectsSection",
  props: Schema.Struct({
    projects: Schema.Array(ProjectState),
    homeDir: Schema.optional(Schema.NullOr(Schema.String)),
    connected: Schema.Boolean,
  }),
  model: Schema.Null,
  message: Schema.Never,
  children: ($) => ({
    cards: Component.childMany(ProjectSetupCardNoDeps, {
      keys: $.props.projects.map((project) => project.projectId),
      props: (projectId) => ({
        project: $.props.projects.find((project) => project.projectId === projectId)!,
        ...($.props.homeDir !== undefined ? { homeDir: $.props.homeDir } : {}),
        connected: $.props.connected,
      }),
    }),
  }),
});

/**
 * Per-project automatic worktree setup configuration.
 *
 * ```
 * div projects-section
 * ├─ p intro
 * └─ h.children.cards(...) (one per project) | SettingsGroup empty
 * ```
 */
export const ProjectsSectionNoDeps = ProjectsSectionDef.make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div
      .class("flex flex-col gap-7")
      .children(
        h.p
          .class("px-2 text-xs text-tx-2")
          .children(
            "プロジェクトごとに、Worktree を作成した直後に自動でコピーするファイルや実行するセットアップコマンドを設定できます。",
          ),
        h.props.projects.length === 0
          ? EmptyProjects(h)
          : h.props.projects.map((project) => h.children.cards(project.projectId)),
      ),
});

const EmptyProjects = (h: HtmlNS.H<never>) =>
  SettingsGroup(
    h,
    {},
    h.p
      .class("py-6 text-center text-xs text-tx-2")
      .children(
        "プロジェクトがまだ追加されていません。サイドバーから Git リポジトリを追加すると、ここで自動セットアップを設定できます。",
      ),
  );
