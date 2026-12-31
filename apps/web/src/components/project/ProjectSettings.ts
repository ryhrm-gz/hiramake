import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button, Input } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import {
  AgentSettingsMap,
  MAX_RUNNING_THREADS,
  ModelChoice,
  PatrolInterval,
  ProjectPatch,
  ProjectSettings,
  type ProjectThreadUsage,
  ProviderCatalogEntry,
  UsageWindowKinds,
} from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { SetEffort, SetModel } from "../../services/Commands";
import { ProjectUsage, UpdateProject } from "../../services/ProjectCommands";
import { paneErrorClass } from "../files/lib/styles";
import { durationLabel } from "../kit/lib/durationLabel";
import { buttonClass, inputClass } from "../kit/lib/styles";
import { selectMenu } from "../kit/SelectMenu";
import { usageWindowName } from "../thread/lib/usageStop";
import { fieldHintClass, fieldLabelClass, textareaClass } from "./lib/styles";
import { ModelFields } from "./ModelFields";
import { PickableRepository, RepositoryList } from "./RepositoryList";

/** How much of the user's plan can be left over for other work. */
const REMAINING_PERCENTS = [5, 10, 20, 30, 40, 50, 60, 70, 80, 90];
const DEFAULT_REMAINING = 20;

const ProjectSettingsProps = Schema.Struct({
  projectId: Schema.String,
  connected: Schema.Boolean,
  /** Its tab is shown. */
  active: Schema.Boolean,
  goal: Schema.String,
  instructions: Schema.String,
  repositoryIds: Schema.Array(Schema.String),
  settings: ProjectSettings,
  /** All on the list. */
  repositories: Schema.Array(PickableRepository),
  lead: Schema.Struct({
    threadId: Schema.String,
    choice: ModelChoice,
    /** Its model stays what it is while it works. */
    running: Schema.Boolean,
  }),
  agentsSettings: AgentSettingsMap,
  providerCatalog: Schema.optional(Schema.Array(ProviderCatalogEntry)),
  /** Its threads that were started, but for the lead. */
  threads: Schema.Array(Schema.Struct({ threadId: Schema.String, title: Schema.String })),
  /** When any of them was last at work. */
  lastActiveAt: Schema.String,
  deleting: Schema.Boolean,
});
type ProjectSettingsProps = typeof ProjectSettingsProps.Type;

const ProjectSettingsModel = Schema.Struct({
  /** What the user has written but not saved; null while it is as the project has it. */
  goal: Schema.NullOr(Schema.String),
  instructions: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
});
type ProjectSettingsModel = typeof ProjectSettingsModel.Type;

const TextField = Schema.Literals(["goal", "instructions"]);
type TextField = typeof TextField.Type;

export const ProjectSettingsMessage = UiSchema.TaggedEnum({
  UpdatedText: { field: TextField, value: Schema.String },
  ClickedRevert: { field: TextField },
  ClickedSave: { field: TextField },
  SucceededSave: { field: TextField, saved: Schema.String },
  Changed: { patch: ProjectPatch },
  PickedLeadModel: { choice: ModelChoice },
  SucceededChange: {},
  FailedChange: { message: Schema.String },
  ClickedDelete: {},
});
type ProjectSettingsMessage = typeof ProjectSettingsMessage.Type;

export const ProjectSettingsEvents = UiSchema.TaggedEnum({ ClickedDelete: {} });

type H = Html.H<ProjectSettingsMessage>;

const settled = Command.match({
  onSuccess: () => ProjectSettingsMessage.SucceededChange(),
  onFailure: (err: { readonly message: string }) => ProjectSettingsMessage.FailedChange({ message: err.message }),
});

const changed = (settings: NonNullable<ProjectPatch["settings"]>) =>
  ProjectSettingsMessage.Changed({ patch: { settings } });

/**
 * What the user sets of a project. The texts are saved with a button, and all else as it is picked.
 *
 * ```
 * section
 * ├─ p  (what went wrong)
 * └─ div  scrolls
 *    ├─ TextSetting  the goal
 *    ├─ TextSetting  the instructions
 *    ├─ Setting  the repositories
 *    ├─ WorkSettings
 *    ├─ ModelSettings
 *    ├─ UsageSettings
 *    └─ button  deletes the project
 * ```
 */
export const ProjectSettingsNoDeps = Html.component({
  name: "ProjectSettings",
  props: ProjectSettingsProps,
  model: ProjectSettingsModel,
  message: ProjectSettingsMessage,
  events: ProjectSettingsEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    usage: {
      query: ProjectUsage,
      args: ({ props: { active, connected, projectId, lastActiveAt } }) =>
        active && connected ? { projectId, after: lastActiveAt } : undefined,
    },
  },
}).make({
  init: () => ({ goal: null, instructions: null, error: null }),
  update: {
    UpdatedText: ($, { field, value }) => $.evolve({ [field]: value === $.props[field] ? null : value }),
    ClickedRevert: ($, { field }) => $.evolve({ [field]: null }),
    ClickedSave: ($, { field }) => {
      const written = $.model[field];
      if (written === null || !$.props.connected) return $.model;
      return $.evolve({ error: null }).run(
        UpdateProject.make({ projectId: $.props.projectId, patch: { [field]: written.trim() } }).pipe(
          Command.match({
            onSuccess: () => ProjectSettingsMessage.SucceededSave({ field, saved: written }),
            onFailure: (err) => ProjectSettingsMessage.FailedChange({ message: err.message }),
          }),
        ),
      );
    },
    // What was written since then is not saved yet.
    SucceededSave: ($, { field, saved }) => ($.model[field] === saved ? $.evolve({ [field]: null }) : $.model),
    Changed: ($, { patch }) =>
      $.evolve({ error: null }).run(UpdateProject.make({ projectId: $.props.projectId, patch }).pipe(settled)),
    PickedLeadModel: ($, { choice }) => {
      const { threadId, choice: current } = $.props.lead;
      const cleared = $.evolve({ error: null });
      if (choice.model !== current.model && choice.model !== null) {
        return cleared.run(SetModel.make({ threadId, model: choice.model }).pipe(settled));
      }
      return choice.effort !== null && choice.effort !== current.effort
        ? cleared.run(SetEffort.make({ threadId, effort: choice.effort }).pipe(settled))
        : cleared;
    },
    SucceededChange: ($) => $.model,
    FailedChange: ($, { message }) => $.evolve({ error: message }),
    ClickedDelete: ($) => $.emit(ProjectSettingsEvents.ClickedDelete()),
  },
  view: (h, model) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { connected, repositories, repositoryIds, deleting } = h.props;
    const changingLead = h.isRunning(SetModel) || h.isRunning(SetEffort);
    return h.section
      .attr("aria-label", tr("common.toolProjectSettings"))
      .class("flex-1 min-h-0 flex flex-col overflow-hidden")
      .children(
        model.error !== null && h.p.attr("role", "alert").class(paneErrorClass).children(model.error),
        h.div.class("flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-6 flex flex-col gap-5").children(
          TextSetting(h, "goal", model, h.props, lang),
          TextSetting(h, "instructions", model, h.props, lang),
          Setting(h, {
            label: tr("project.repositories"),
            control: RepositoryList(h, {
              repositories,
              picked: repositoryIds,
              // Without any there is nothing that the project is about.
              isDisabled: (repositoryId) =>
                !connected || (repositoryIds.length === 1 && repositoryIds.includes(repositoryId)),
              onPick: (picked) => ProjectSettingsMessage.Changed({ patch: { repositoryIds: picked } }),
            }),
          }),
          WorkSettings(h, h.props, lang),
          ModelSettings(h, h.props, changingLead, lang),
          UsageSettings(h, h.props, AsyncResult.isSuccess(h.queries.usage) ? h.queries.usage.value : [], lang),
          Button(h, {
            props: { disabled: !connected || deleting },
            onPress: ProjectSettingsMessage.ClickedDelete(),
          })
            .class("self-start", buttonClass("danger", "xs"))
            .children(tr("project.delete")),
        ),
      );
  },
});

/** `div`: a setting with its label above it and, below, what it does. */
const Setting = (
  h: H,
  {
    label,
    hint,
    control,
  }: { readonly label: string; readonly hint?: string; readonly control: View.Content<ProjectSettingsMessage, never> },
) =>
  h.div
    .class("flex flex-col gap-1.5")
    .children(
      h.span.class(fieldLabelClass).children(label),
      control,
      hint !== undefined && h.span.class(fieldHintClass).children(hint),
    );

/**
 * ```
 * form
 * ├─ label  its name
 * ├─ input | textarea
 * └─ div  what it is for, or the buttons while it is not saved
 * ```
 */
const TextSetting = (
  h: H,
  field: TextField,
  model: ProjectSettingsModel,
  props: ProjectSettingsProps,
  language?: Language,
) => {
  const tr = t(language);
  const label = field === "goal" ? tr("project.goal") : tr("project.instructions");
  const value = model[field] ?? props[field];
  const onUpdate = ({ value }: { readonly value: string }) => ProjectSettingsMessage.UpdatedText({ field, value });
  return h.form
    .key(field)
    .attr("novalidate", "")
    .on("submit", ProjectSettingsMessage.ClickedSave({ field }))
    .class("flex flex-col gap-1.5")
    .children(
      h.span.class(fieldLabelClass).children(label),
      field === "goal"
        ? Input(h, { props: { value }, onUpdate }).attr("aria-label", label).class(inputClass)
        : h.textarea
            .attr("aria-label", label)
            .class("min-h-24 max-h-80", textareaClass)
            .value(value)
            .on("input", onUpdate),
      model[field] === null
        ? h.span
            .class(fieldHintClass)
            .children(field === "goal" ? tr("project.goalHint") : tr("project.instructionsHint"))
        : h.div.class("flex justify-end gap-2").children(
            Button(h, { onPress: ProjectSettingsMessage.ClickedRevert({ field }) })
              .class(buttonClass("secondary", "xs"))
              .children(tr("common.cancel")),
            Button(h, { props: { disabled: !props.connected, type: "submit" } })
              .class(buttonClass("primary", "xs"))
              .children(tr("project.save")),
          ),
    );
};

/** `div`: a setting on one line, its label at the start and what is picked at the end. */
const PickSetting = (
  h: H,
  {
    key,
    label,
    hint,
    value,
    options,
    disabled,
    onPick,
  }: {
    readonly key: string;
    readonly label: string;
    readonly hint: string;
    readonly value: string;
    readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
    readonly disabled: boolean;
    readonly onPick: (value: string) => ProjectSettingsMessage;
  },
) =>
  h.div
    .key(key)
    .class("flex items-center justify-between gap-3")
    .children(
      h.span
        .class("min-w-0 flex flex-col gap-0.5")
        .children(h.span.class("text-sm").children(label), h.span.class(fieldHintClass).children(hint)),
      selectMenu(h, { key, label, value, options, disabled, fieldClass: "shrink-0", onPick }),
    );

/** `div`: how the threads start, and what the project does by itself. */
const WorkSettings = (h: H, { settings, connected }: ProjectSettingsProps, language?: Language) => {
  const tr = t(language);
  const disabled = !connected;
  return h.div.class("flex flex-col gap-3").children(
    h.span.class(fieldLabelClass).children(tr("project.workHeading")),
    PickSetting(h, {
      key: "newThreads",
      label: tr("project.newThreads"),
      hint: tr("project.newThreadsHint"),
      value: settings.newThreads,
      options: [
        { value: "propose", label: tr("project.newThreadsPropose") },
        { value: "start", label: tr("project.newThreadsStart") },
      ],
      disabled,
      onPick: (value) => changed({ newThreads: value === "start" ? "start" : "propose" }),
    }),
    PickSetting(h, {
      key: "maxRunning",
      label: tr("project.maxRunning"),
      hint: tr("project.maxRunningHint"),
      value: String(settings.maxRunning),
      options: Array.from({ length: MAX_RUNNING_THREADS }, (_, index) => String(index + 1)).map((count) => ({
        value: count,
        label: count,
      })),
      disabled,
      onPick: (value) => changed({ maxRunning: Number(value) }),
    }),
    PickSetting(h, {
      key: "autoFix",
      label: tr("project.autoFix"),
      hint: tr("project.autoFixHint"),
      value: settings.autoFix ? "auto" : "manual",
      options: [
        { value: "auto", label: tr("project.autoFixAuto") },
        { value: "manual", label: tr("project.autoFixManual") },
      ],
      disabled,
      onPick: (value) => changed({ autoFix: value === "auto" }),
    }),
    PickSetting(h, {
      key: "memberApprovals",
      label: tr("project.memberApprovals"),
      hint: tr("project.memberApprovalsHint"),
      value: settings.memberApprovals,
      options: [
        { value: "user", label: tr("project.memberApprovalsUser") },
        { value: "lead", label: tr("project.memberApprovalsLead") },
      ],
      disabled,
      onPick: (value) => changed({ memberApprovals: value === "lead" ? "lead" : "user" }),
    }),
    PickSetting(h, {
      key: "patrol",
      label: tr("project.patrol"),
      hint: tr("project.patrolHint"),
      value: settings.patrol,
      options: [
        { value: "off", label: tr("project.patrolOff") },
        { value: "fourHours", label: tr("project.patrolFourHours") },
        { value: "daily", label: tr("project.patrolDaily") },
      ],
      disabled,
      onPick: (value) => changed({ patrol: PatrolInterval.literals.find((interval) => interval === value) ?? "off" }),
    }),
  );
};

/** `div`: what the lead and the new threads run with. */
const ModelSettings = (h: H, props: ProjectSettingsProps, changingLead: boolean, language?: Language) => {
  const tr = t(language);
  const { connected, lead, settings } = props;
  return h.div.class("flex flex-col gap-5").children(
    Setting(h, {
      label: tr("project.leadModel"),
      hint: tr("project.leadModelHint"),
      control: ModelFields(h, {
        id: "lead",
        label: tr("project.leadModel"),
        choice: lead.choice,
        models: props,
        providers: [lead.choice.provider],
        withDefaults: false,
        disabled: !connected || lead.running || changingLead,
        onPick: (choice) => ProjectSettingsMessage.PickedLeadModel({ choice }),
        language,
      }),
    }),
    Setting(h, {
      label: tr("project.threadModel"),
      hint: tr("project.threadModelHint"),
      control: ModelFields(h, {
        id: "threads",
        label: tr("project.threadModel"),
        choice: settings.threadModel,
        models: props,
        disabled: !connected,
        onPick: (threadModel) => changed({ threadModel }),
        language,
      }),
    }),
  );
};

/**
 * ```
 * div
 * ├─ PickSetting  the window of the plan that counts
 * ├─ PickSetting  how much of it is left over (with a window)
 * └─ UsageList
 * ```
 */
const UsageSettings = (
  h: H,
  props: ProjectSettingsProps,
  usage: ReadonlyArray<ProjectThreadUsage>,
  language?: Language,
) => {
  const tr = t(language);
  const { connected } = props;
  const { usageLine } = props.settings;
  const percents = [...new Set([...REMAINING_PERCENTS, usageLine?.remaining ?? DEFAULT_REMAINING])].toSorted(
    (a, b) => a - b,
  );
  return h.div.class("flex flex-col gap-3").children(
    h.span.class(fieldLabelClass).children(tr("project.usageHeading")),
    PickSetting(h, {
      key: "usageWindow",
      label: tr("project.usageLimit"),
      hint: tr("project.usageLimitHint"),
      value: usageLine?.window ?? "none",
      options: [
        { value: "none", label: tr("project.usageLimitNone") },
        ...UsageWindowKinds.map((window) => ({ value: window, label: usageWindowName(window, language) })),
      ],
      disabled: !connected,
      onPick: (value) => {
        const window = UsageWindowKinds.find((kind) => kind === value);
        return changed({
          usageLine: window === undefined ? null : { window, remaining: usageLine?.remaining ?? DEFAULT_REMAINING },
        });
      },
    }),
    usageLine !== null &&
      PickSetting(h, {
        key: "usageRemaining",
        label: tr("project.usageRemaining"),
        hint: tr("project.usageRemainingHint"),
        value: String(usageLine.remaining),
        options: percents.map((percent) => ({ value: String(percent), label: `${percent}%` })),
        disabled: !connected,
        onPick: (value) => changed({ usageLine: { window: usageLine.window, remaining: Number(value) } }),
      }),
    usage.length > 0 && UsageList(h, props, usage, language),
  );
};

/** `ul > li`: how long each thread has worked and what that would have cost without a plan. */
const UsageList = (
  h: H,
  { lead: { threadId: leadId }, threads }: ProjectSettingsProps,
  usage: ReadonlyArray<ProjectThreadUsage>,
  language?: Language,
) => {
  const tr = t(language);
  const of = (threadId: string) => usage.find((thread) => thread.threadId === threadId);
  return h.ul
    .attr("aria-label", tr("project.usageByThread"))
    .class("rounded-xl border border-ui py-1")
    .children(
      [{ threadId: leadId, title: tr("common.projectLead") }, ...threads].flatMap(({ threadId, title }) => {
        const used = of(threadId);
        if (used === undefined || used.turns === 0) return [];
        return [
          h.li
            .key(threadId)
            .class("flex items-center gap-3 min-h-7 px-2.5 text-xs")
            .children(
              h.span.attr("title", title).class("flex-1 min-w-0 truncate").children(title),
              h.span
                .class("shrink-0 tabular-nums text-tx-2")
                .children(durationLabel(Math.round(used.durationMs / 1000))),
              h.span
                .class("shrink-0 min-w-14 text-end tabular-nums text-tx-2")
                .children(used.costUsd === null ? "—" : `$${used.costUsd.toFixed(2)}`),
            ),
        ];
      }),
    );
};
