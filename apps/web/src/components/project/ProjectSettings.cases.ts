import { Case } from "effect/ui/testing";
import { projectCommandsLayer, sampleProject, sampleProjectWorkspace } from "../../fixtures/projects";
import { FIXTURE_HOME, sampleProviderCatalog } from "../../fixtures/workspace";
import { projectSettingsProps } from "./lib/projectPanels";
import { ProjectSettingsMessage, ProjectSettingsNoDeps } from "./ProjectSettings";

const project = sampleProject();
const propsOf = (shown: typeof project) =>
  projectSettingsProps(sampleProjectWorkspace(shown), shown, {
    connected: true,
    active: true,
    deleting: false,
    homeDir: FIXTURE_HOME,
    providerCatalog: sampleProviderCatalog,
  });

export const ProjectSettingsCases = Case.make(ProjectSettingsNoDeps, {
  defaults: { props: propsOf(project), layer: projectCommandsLayer },
  changed: {
    props: propsOf({
      ...project,
      settings: {
        ...project.settings,
        newThreads: "start",
        maxRunning: 5,
        autoFix: false,
        memberApprovals: "lead",
        patrol: "daily",
        usageLine: { window: "fiveHour", remaining: 20 },
      },
    }),
    layer: projectCommandsLayer,
  },
  unsaved: {
    props: propsOf(project),
    messages: [
      ProjectSettingsMessage.UpdatedText({ field: "goal", value: "設定画面を、新しい部品だけで書き直す" }),
      ProjectSettingsMessage.UpdatedText({ field: "instructions", value: "コンポーネントは小さく分ける。" }),
    ],
    layer: projectCommandsLayer,
  },
});
