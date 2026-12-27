import { Case } from "effect/ui/testing";
import { resourcesFailingLayer, resourcesLayer, resourcesLoadingLayer } from "../../fixtures/resources";
import { FIXTURE_CWD, sampleWorkspace } from "../../fixtures/workspace";
import { buildResourcePanelProps, ResourcePanelMessage } from "./lib/ResourcePanelModel";
import { ResourcePanelNoDeps } from "./ResourcePanel";

const tabs = { [FIXTURE_CWD]: { items: ["terminal-1"], active: "terminal-1" } } as const;
const props = buildResourcePanelProps(sampleWorkspace(), tabs, true);

export const ResourcePanelCases = Case.make(ResourcePanelNoDeps, {
  tabs: { props, layer: resourcesLayer() },
  processes: {
    props,
    layer: resourcesLayer(),
    messages: ["thread:t-feat", "thread:t-main", "terminal:terminal-1", "app"].map((key) =>
      ResourcePanelMessage.ToggledRow({ key }),
    ),
  },
  sorted: { props, layer: resourcesLayer(), messages: [ResourcePanelMessage.ClickedSort({ sort: "memory" })] },
  loading: { props, layer: resourcesLoadingLayer },
  failed: { props, layer: resourcesFailingLayer("サーバーに接続できません") },
  disconnected: { props: { ...props, connected: false }, layer: resourcesLoadingLayer },
});
