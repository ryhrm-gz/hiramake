import { Layer } from "effect";
import { Case } from "effect/ui/testing";
import { gitLayer, makeGitStatus } from "../../fixtures/git";
import {
  projectCommandsFailingLayer,
  projectCommandsLayer,
  sampleProject,
  sampleProjectWorkspace,
} from "../../fixtures/projects";
import { makePullRequest } from "../../fixtures/pullRequest";
import { projectThreadsProps } from "./lib/projectPanels";
import { ProjectThreadsMessage, ProjectThreadsNoDeps } from "./ProjectThreads";

const status = makeGitStatus("/wt/t-general", { branch: "project/t-general", upstream: "origin/project/t-general" });

const reads = gitLayer({
  status,
  pullRequest: {
    pullRequest: makePullRequest({ number: 41, branch: "project/t-general", mergeState: "ready", checks: [] }),
    problem: null,
  },
});
const layer = Layer.mergeAll(projectCommandsLayer, reads);

const project = sampleProject();
const props = projectThreadsProps(sampleProjectWorkspace(project), project, { connected: true, active: true });

export const ProjectThreadsCases = Case.make(ProjectThreadsNoDeps, {
  everyStatus: { props, layer },
  paused: { props: { ...props, paused: "user" }, layer },
  pausedByUsage: { props: { ...props, paused: "usage" }, layer },
  empty: { props: { ...props, rows: [] }, layer },
  failed: {
    props,
    messages: [ProjectThreadsMessage.ClickedStart({ itemId: "i-docs" })],
    layer: Layer.mergeAll(projectCommandsFailingLayer("スレッドを開始できませんでした"), reads),
  },
});
