import { ComposerAction } from "@hiramake/protocol/window";
import { defaultSettings } from "@hiramake/protocol";
import { Case } from "effect/ui/testing";
import { startThreadFailingLayer, startThreadLayer } from "../../fixtures/commands";
import { FEAT_WORKTREE, FIXTURE_CWD, sampleProviderCatalog } from "../../fixtures/workspace";
import { NewThreadPanelMessage, NewThreadPanelNoDeps } from "./NewThreadPanel";

const props = {
  id: "new-1",
  cwd: FIXTURE_CWD,
  title: "hiramake · main",
  connected: true,
  agentsSettings: defaultSettings.agents,
  providerCatalog: sampleProviderCatalog,
};
const acted = (action: ComposerAction) => NewThreadPanelMessage.Acted({ action });

/** Without the composer, which the app draws. */
export const NewThreadPanelCases = Case.make(NewThreadPanelNoDeps, {
  empty: { props, layer: startThreadLayer },
  worktree: {
    props: { ...props, cwd: FEAT_WORKTREE, title: "hiramake · feat/sidebar-ellipsis" },
    layer: startThreadLayer,
  },
  failed: {
    props,
    messages: [
      acted(ComposerAction.Edited({ text: "サイドバーのブランチ名を省略表示にして", edit: 1 })),
      acted(ComposerAction.Submitted()),
    ],
    layer: startThreadFailingLayer("claude: command not found. Install Claude Code and try again."),
  },
});
