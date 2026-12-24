import { ComposerAction } from "@hiramake/protocol/window";
import { defaultSettings } from "@hiramake/protocol";
import { Layer } from "effect";
import { Case } from "effect/ui/testing";
import { startThreadFailingLayer, startThreadLayer } from "../../fixtures/commands";
import { gitLayer, makeGitStatus } from "../../fixtures/git";
import { FEAT_WORKTREE, FIXTURE_CWD, sampleProviderCatalog } from "../../fixtures/workspace";
import { NewThreadPanelMessage, NewThreadPanelNoDeps } from "./NewThreadPanel";

const props = {
  id: "new-1",
  cwd: FIXTURE_CWD,
  branch: "main",
  connected: true,
  agentsSettings: defaultSettings.agents,
  providerCatalog: sampleProviderCatalog,
};
const git = gitLayer({ status: makeGitStatus(FIXTURE_CWD) });
const acted = (action: ComposerAction) => NewThreadPanelMessage.Acted({ action });

/** Without the composer, which the app draws. */
export const NewThreadPanelCases = Case.make(NewThreadPanelNoDeps, {
  empty: { props, layer: Layer.merge(startThreadLayer, git) },
  worktree: {
    props: { ...props, cwd: FEAT_WORKTREE, branch: "feat/sidebar-ellipsis" },
    layer: Layer.merge(
      startThreadLayer,
      gitLayer({ status: makeGitStatus(FEAT_WORKTREE, { branch: "feat/sidebar-ellipsis" }) }),
    ),
  },
  failed: {
    props,
    messages: [
      acted(ComposerAction.Edited({ text: "サイドバーのブランチ名を省略表示にして", edit: 1 })),
      acted(ComposerAction.Submitted({ followUp: "steer" })),
    ],
    layer: Layer.merge(startThreadFailingLayer("claude: command not found. Install Claude Code and try again."), git),
  },
});
