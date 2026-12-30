import { Schema } from "effect";
import { Command, Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { type Language } from "@hiramake/i18n";
import { AgentSettingsMap, ModelChoice, ProviderCatalogEntry, ProviderKind } from "@hiramake/protocol";
import { ProjectFormAction, type ProjectFormState } from "@hiramake/protocol/window";
import { AppLocale } from "../../services/AppLanguage";
import { CreateProject } from "../../services/ProjectCommands";
import { ShowProjectForm } from "../app/lib/windowParts";
import { modelsToStart } from "../thread/lib/modelMenu";
import { defaultChoice, withEffort, withModel } from "./lib/modelChoice";
import { PickableRepository } from "./RepositoryList";

const ProjectFormModel = Schema.Struct({
  name: Schema.String,
  goal: Schema.String,
  /** Null until the user has picked any. Until then it is those they are in, or the only one there is. */
  picked: Schema.NullOr(Schema.Array(Schema.String)),
  lead: ModelChoice,
  /** It is on its way. */
  creating: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});
type ProjectFormModel = typeof ProjectFormModel.Type;

export const ProjectFormMessage = UiSchema.TaggedEnum({
  Acted: { action: ProjectFormAction },
  AddedRepository: { repositoryId: Schema.String },
  SucceededCreate: { folder: Schema.String, seq: Schema.Int },
  FailedCreate: { message: Schema.String },
});

export const ProjectFormEvents = UiSchema.TaggedEnum({
  Created: { folder: Schema.String, seq: Schema.Int },
  Closed: {},
  /** One that is not on the list yet. */
  ClickedAddRepository: {},
});

const ProjectFormProps = Schema.Struct({
  repositories: Schema.Array(PickableRepository),
  /** The repository of the worktree that the user has before them, or those of the project. */
  current: Schema.Array(Schema.String),
  /** The repository that was added last for this project. */
  added: Schema.NullOr(Schema.String),
  agentsSettings: AgentSettingsMap,
  providerCatalog: Schema.optional(Schema.Array(ProviderCatalogEntry)),
  /** The agents whose models are being read. */
  modelsLoading: Schema.optional(Schema.Array(ProviderKind)),
  connected: Schema.Boolean,
});
type ProjectFormProps = typeof ProjectFormProps.Type;

const pickedIn = ({ repositories, current }: ProjectFormProps, { picked }: ProjectFormModel): ReadonlyArray<string> => {
  const known = repositories.map(({ repositoryId }) => repositoryId);
  if (picked !== null) return known.filter((id) => picked.includes(id));
  return known.length === 1 ? known : known.filter((id) => current.includes(id));
};

/** All that are picked once `repositoryId` is, or is not any more. */
const withRepository = (
  props: ProjectFormProps,
  model: ProjectFormModel,
  repositoryId: string,
  isPicked: boolean,
): ReadonlyArray<string> => {
  const others = pickedIn(props, model).filter((id) => id !== repositoryId);
  return isPicked ? [...others, repositoryId] : others;
};

const isReady = (props: ProjectFormProps, model: ProjectFormModel): boolean =>
  props.connected && !model.creating && model.name.trim() !== "" && pickedIn(props, model).length > 0;

const formState = (props: ProjectFormProps, model: ProjectFormModel, language?: Language): ProjectFormState => {
  const { name, goal, lead, creating, error } = model;
  const picked = pickedIn(props, model);
  return {
    name,
    goal,
    repositories: props.repositories.map((repository) => ({
      ...repository,
      picked: picked.includes(repository.repositoryId),
    })),
    ...modelsToStart(props, { ...lead, model: lead.model ?? "", effort: lead.effort ?? "" }, language),
    connected: props.connected,
    creating,
    error,
  };
};

/**
 * Where the user makes a project, in a dialog that the app draws (`ProjectDialog.swift`) for as long as this is drawn.
 *
 * ```
 * div (shows nothing)  ShowProjectForm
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
  onPropsChange: ({ added }, previous) =>
    added !== null && added !== previous.added
      ? ProjectFormMessage.AddedRepository({ repositoryId: added })
      : undefined,
  update: {
    Acted: ($, { action }) => {
      // What is typed as the project is made is there again if that fails.
      if (action._tag === "Edited") return $.evolve({ name: action.name, goal: action.goal });
      if ($.model.creating) return $.model;
      const { lead } = $.model;
      switch (action._tag) {
        case "ToggledRepository":
          return $.evolve({ picked: withRepository($.props, $.model, action.repositoryId, action.picked) });
        case "ClickedAddRepository":
          return $.emit(ProjectFormEvents.ClickedAddRepository());
        case "PickedModel":
          return $.evolve({ lead: withModel($.props, lead, action.provider, action.value) });
        case "PickedEffort":
          return $.evolve({ lead: withEffort(lead, action.value) });
        case "Submitted": {
          if (!isReady($.props, $.model)) return $.model;
          return $.evolve({ creating: true, error: null }).run(
            CreateProject.make({
              name: $.model.name.trim(),
              goal: $.model.goal.trim(),
              repositoryIds: pickedIn($.props, $.model),
              lead,
            }).pipe(
              Command.match({
                onSuccess: ({ folder, seq }) => ProjectFormMessage.SucceededCreate({ folder, seq }),
                onFailure: (err) => ProjectFormMessage.FailedCreate({ message: err.message }),
              }),
            ),
          );
        }
        case "Closed":
          return $.evolve({ error: null }).emit(ProjectFormEvents.Closed());
      }
    },
    AddedRepository: ($, { repositoryId }) =>
      $.evolve({ picked: withRepository($.props, $.model, repositoryId, true) }),
    SucceededCreate: ($, { folder, seq }) => $.emit(ProjectFormEvents.Created({ folder, seq })),
    FailedCreate: ($, { message }) => $.evolve({ creating: false, error: message }),
  },
  view: (h, model) =>
    h.div
      .class("hidden")
      .onMount(
        ShowProjectForm({ state: formState(h.props, model, h.reads.lang) }).pipe(
          Mount.map((action) => ProjectFormMessage.Acted({ action })),
        ),
      ),
});
