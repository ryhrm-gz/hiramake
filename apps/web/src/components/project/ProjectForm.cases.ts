import { defaultSettings } from "@hiramake/protocol";
import { Case } from "effect/ui/testing";
import {
  projectCommandsFailingLayer,
  projectCommandsLayer,
  projectCommandsPendingLayer,
} from "../../fixtures/projects";
import { FIXTURE_HOME, makeWorkspace, sampleProviderCatalog, sampleWorkspace } from "../../fixtures/workspace";
import { pickableRepositories } from "./lib/repositories";
import { ProjectFormMessage, ProjectFormNoDeps } from "./ProjectForm";

const props = {
  repositories: pickableRepositories(sampleWorkspace(), FIXTURE_HOME),
  agentsSettings: defaultSettings.agents,
  providerCatalog: sampleProviderCatalog,
  connected: true,
};

const filledIn = [
  ProjectFormMessage.UpdatedName({ value: "設定画面の作り直し" }),
  ProjectFormMessage.PickedRepositories({ picked: props.repositories.map(({ repositoryId }) => repositoryId) }),
  ProjectFormMessage.UpdatedGoal({ value: "設定画面を新しい部品だけで書く" }),
  ProjectFormMessage.PickedLead({ lead: { provider: "claude", model: "claude-opus-4-7", effort: "high" } }),
];

export const ProjectFormCases = Case.make(ProjectFormNoDeps, {
  empty: { props, layer: projectCommandsLayer },
  withoutRepositories: {
    props: { ...props, repositories: pickableRepositories(makeWorkspace(), FIXTURE_HOME) },
    layer: projectCommandsLayer,
  },
  filledIn: { props, messages: filledIn, layer: projectCommandsLayer },
  creating: {
    props,
    messages: [...filledIn, ProjectFormMessage.Submitted()],
    layer: projectCommandsPendingLayer,
  },
  failed: {
    props,
    messages: [...filledIn, ProjectFormMessage.Submitted()],
    layer: projectCommandsFailingLayer("Claude Code が見つかりません"),
  },
});
