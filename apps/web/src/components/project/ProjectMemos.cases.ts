import { Case } from "effect/ui/testing";
import { projectCommandsLayer, sampleProject, sampleProjectWorkspace } from "../../fixtures/projects";
import { projectMemosProps } from "./lib/projectPanels";
import { ProjectMemosMessage } from "./lib/ProjectMemosModel";
import { ProjectMemosNoDeps } from "./ProjectMemos";

const project = sampleProject();
const props = projectMemosProps(sampleProjectWorkspace(project), project, { connected: true, active: true });
const opened = ProjectMemosMessage.ClickedMemo({ memoId: "m1" });
const edited = ProjectMemosMessage.ClickedEdit({
  draft: { memoId: "m1", title: "部品の対応表", text: "- `ToggleRow` は `SettingRow` にする", base: 42 },
});

export const ProjectMemosCases = Case.make(ProjectMemosNoDeps, {
  list: { props, layer: projectCommandsLayer },
  empty: { props: { ...props, memos: [] }, layer: projectCommandsLayer },
  memo: { props, messages: [opened], layer: projectCommandsLayer },
  earlierVersion: {
    props,
    messages: [opened, ProjectMemosMessage.PickedVersion({ version: 37 })],
    layer: projectCommandsLayer,
  },
  writing: { props, messages: [ProjectMemosMessage.ClickedNew()], layer: projectCommandsLayer },
  outdated: {
    props,
    messages: [opened, edited, ProjectMemosMessage.FoundOutdated()],
    layer: projectCommandsLayer,
  },
});
