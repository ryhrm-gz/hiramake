import { Schema } from "effect";
import { Command, UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button, Input } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { AgentSettingsMap, ModelChoice, ProviderCatalogEntry } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { CreateProject } from "../../services/ProjectCommands";
import { buttonClass, inputClass } from "../kit/lib/styles";
import { ErrorAlert } from "../thread/ErrorAlert";
import { defaultChoice } from "./lib/modelChoice";
import { fieldHintClass, fieldLabelClass } from "./lib/styles";
import { ModelFields } from "./ModelFields";
import { PickableRepository, RepositoryList } from "./RepositoryList";

const ProjectFormModel = Schema.Struct({
  name: Schema.String,
  goal: Schema.String,
  /** Null until the user has picked any: the only one there is needs no picking. */
  picked: Schema.NullOr(Schema.Array(Schema.String)),
  lead: ModelChoice,
  /** It is on its way. */
  creating: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});
type ProjectFormModel = typeof ProjectFormModel.Type;

export const ProjectFormMessage = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  UpdatedGoal: { value: Schema.String },
  PickedRepositories: { picked: Schema.Array(Schema.String) },
  ClickedAddRepository: {},
  PickedLead: { lead: ModelChoice },
  DismissedError: {},
  Submitted: {},
  ClickedCancel: {},
  SucceededCreate: { folder: Schema.String, seq: Schema.Int },
  FailedCreate: { message: Schema.String },
});
type ProjectFormMessage = typeof ProjectFormMessage.Type;

export const ProjectFormEvents = UiSchema.TaggedEnum({
  Created: { folder: Schema.String, seq: Schema.Int },
  Cancelled: {},
  /** One that is not on the list yet. */
  ClickedAddRepository: {},
});

type H = Html.H<ProjectFormMessage>;

const ProjectFormProps = Schema.Struct({
  repositories: Schema.Array(PickableRepository),
  agentsSettings: AgentSettingsMap,
  providerCatalog: Schema.optional(Schema.Array(ProviderCatalogEntry)),
  connected: Schema.Boolean,
});
type ProjectFormProps = typeof ProjectFormProps.Type;

const pickedIn = ({ repositories }: ProjectFormProps, { picked }: ProjectFormModel): ReadonlyArray<string> => {
  const known = repositories.map(({ repositoryId }) => repositoryId);
  return picked === null ? (known.length === 1 ? known : []) : known.filter((id) => picked.includes(id));
};

const isReady = (props: ProjectFormProps, model: ProjectFormModel): boolean =>
  props.connected && !model.creating && model.name.trim() !== "" && pickedIn(props, model).length > 0;

/**
 * Where the user makes a project, in the place of the panes.
 *
 * ```
 * section
 * └─ form column
 *    ├─ header
 *    ├─ Field  the name
 *    ├─ RepositoryField
 *    ├─ Field  the goal
 *    ├─ Field  the lead's model
 *    ├─ ErrorAlert (while there is an error)
 *    └─ div  the buttons
 * ```
 */
export const ProjectFormNoDeps = Html.component({
  name: "ProjectForm",
  props: ProjectFormProps,
  model: ProjectFormModel,
  message: ProjectFormMessage,
  events: ProjectFormEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ name: "", goal: "", picked: null, lead: defaultChoice, creating: false, error: null }),
  update: {
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    UpdatedGoal: ($, { value }) => $.evolve({ goal: value }),
    PickedRepositories: ($, { picked }) => $.evolve({ picked }),
    ClickedAddRepository: ($) => $.emit(ProjectFormEvents.ClickedAddRepository()),
    PickedLead: ($, { lead }) => $.evolve({ lead }),
    DismissedError: ($) => $.evolve({ error: null }),
    Submitted: ($) => {
      if (!isReady($.props, $.model)) return $.model;
      const { name, goal, lead } = $.model;
      return $.evolve({ creating: true, error: null }).run(
        CreateProject.make({
          name: name.trim(),
          goal: goal.trim(),
          repositoryIds: pickedIn($.props, $.model),
          lead,
        }).pipe(
          Command.match({
            onSuccess: ({ folder, seq }) => ProjectFormMessage.SucceededCreate({ folder, seq }),
            onFailure: (err) => ProjectFormMessage.FailedCreate({ message: err.message }),
          }),
        ),
      );
    },
    ClickedCancel: ($) => $.emit(ProjectFormEvents.Cancelled()),
    SucceededCreate: ($, { folder, seq }) => $.emit(ProjectFormEvents.Created({ folder, seq })),
    FailedCreate: ($, { message }) => $.evolve({ creating: false, error: message }),
  },
  view: (h, model) => {
    const lang = h.reads.lang;
    const tr = t(lang);
    const { creating } = model;
    return h.section
      .attr("aria-label", tr("project.create"))
      .class("flex-1 min-h-0 overflow-y-auto flex flex-col bg-bg")
      .children(
        h.form
          .attr("novalidate", "")
          .on("submit", ProjectFormMessage.Submitted())
          .class("w-full max-w-130 m-auto px-6.5 py-6 flex flex-col gap-5")
          .children(
            h.header.class("flex flex-col gap-1").children(
              h.h1.class("text-md font-semibold").children(tr("project.create")),
              h.p.class("text-sm text-tx-2").children(tr("project.createHint")),
            ),
            Field(h, {
              label: tr("project.name"),
              control: Input(h, {
                props: { value: model.name, disabled: creating },
                onUpdate: ({ value }) => ProjectFormMessage.UpdatedName({ value }),
              })
                .attrs({ "aria-label": tr("project.name"), autofocus: "" })
                .class(inputClass),
            }),
            RepositoryField(h, h.props.repositories, pickedIn(h.props, model), creating, lang),
            Field(h, {
              label: tr("project.goalOptional"),
              hint: tr("project.goalHint"),
              control: Input(h, {
                props: { value: model.goal, disabled: creating },
                onUpdate: ({ value }) => ProjectFormMessage.UpdatedGoal({ value }),
              })
                .attr("aria-label", tr("project.goal"))
                .class(inputClass),
            }),
            Field(h, {
              label: tr("common.projectLead"),
              hint: tr("project.leadHint"),
              control: ModelFields(h, {
                id: "lead",
                label: tr("project.leadModel"),
                choice: model.lead,
                models: h.props,
                disabled: creating,
                onPick: (lead) => ProjectFormMessage.PickedLead({ lead }),
                language: lang,
              }),
            }),
            model.error !== null && ErrorAlert(h, model.error, ProjectFormMessage.DismissedError(), lang),
            h.div.class("flex justify-end gap-2").children(
              Button(h, { onPress: ProjectFormMessage.ClickedCancel() })
                .class(buttonClass("secondary"))
                .children(tr("common.cancel")),
              Button(h, { props: { disabled: !isReady(h.props, model), type: "submit" } })
                .class(buttonClass("primary"))
                .children(creating ? tr("project.creating") : tr("project.createButton")),
            ),
          ),
      );
  },
});

/** `div`: a field with its label above it and, below, what it is for. */
const Field = <M>(
  h: Html.H<M>,
  {
    label,
    hint,
    control,
  }: { readonly label: string; readonly hint?: string; readonly control: View.Content<M, never> },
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
 * fieldset
 * ├─ legend
 * ├─ RepositoryList (with any)
 * └─ button  adds another one
 * ```
 */
const RepositoryField = (
  h: H,
  repositories: ReadonlyArray<PickableRepository>,
  picked: ReadonlyArray<string>,
  disabled: boolean,
  language?: Language,
) => {
  const tr = t(language);
  return h.fieldset.class("min-w-0 flex flex-col gap-1.5").children(
    h.legend.class(fieldLabelClass, "mb-1.5").children(tr("project.repositories")),
    repositories.length > 0 &&
      RepositoryList(h, {
        repositories,
        picked,
        isDisabled: () => disabled,
        onPick: (picked) => ProjectFormMessage.PickedRepositories({ picked }),
      }),
    Button(h, { props: { disabled }, onPress: ProjectFormMessage.ClickedAddRepository() })
      .class("self-start", buttonClass("secondary", "xs"))
      .children(tr("project.addRepository")),
  );
};
