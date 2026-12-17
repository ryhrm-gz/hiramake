import { defaultSettings } from "@hiramake/protocol"
import { Case } from "effect/ui/testing"
import { sampleAttachedFiles } from "../../fixtures/attachments"
import {
  startThreadFailingLayer,
  startThreadLayer,
  startThreadPendingLayer,
  startThreadUploadingLayer,
} from "../../fixtures/commands"
import { FEAT_WORKTREE, FIXTURE_CWD, sampleProviderCatalog } from "../../fixtures/workspace"
import { NewThreadPanelMessage, NewThreadPanelNoDeps } from "./NewThreadPanel"

const props = {
  cwd: FIXTURE_CWD,
  title: "hiramake · main",
  connected: true,
  agentsSettings: defaultSettings.agents,
  providerCatalog: sampleProviderCatalog,
}
const draft = NewThreadPanelMessage.UpdatedDraft({ value: "サイドバーのブランチ名を省略表示にして" })

export const NewThreadPanelCases = Case.make(NewThreadPanelNoDeps, {
  empty: { props, layer: startThreadLayer },
  worktree: {
    props: { ...props, cwd: FEAT_WORKTREE, title: "hiramake · feat/sidebar-ellipsis" },
    layer: startThreadLayer,
  },
  drafted: {
    props,
    messages: [
      NewThreadPanelMessage.UpdatedModel({ value: "opus" }),
      draft,
    ],
    layer: startThreadLayer,
  },
  attached: {
    props,
    messages: [draft, NewThreadPanelMessage.AddedFiles({ files: sampleAttachedFiles() })],
    layer: startThreadLayer,
  },
  uploading: {
    props,
    messages: [draft, NewThreadPanelMessage.AddedFiles({ files: sampleAttachedFiles() })],
    layer: startThreadUploadingLayer,
  },
  filteredModels: {
    props: {
      ...props,
      agentsSettings: {
        claude: {
          permissionMode: "acceptEdits",
          defaultModel: "sonnet",
          defaultEffort: "high",
          visibleModels: ["sonnet", "haiku"],
        },
        antigravity: {
          permissionMode: "auto",
          defaultModel: null,
          defaultEffort: "medium",
          visibleModels: ["gemini-pro-orchestrator-neon"],
        },
      },
    },
    messages: [draft],
    layer: startThreadLayer,
  },
  loadingModels: {
    props: {
      cwd: FIXTURE_CWD,
      title: "hiramake · main",
      connected: true,
      modelsLoading: true,
    },
    layer: startThreadLayer,
  },
  antigravity: {
    props,
    messages: [NewThreadPanelMessage.UpdatedProvider({ provider: "antigravity" }), draft],
    layer: startThreadLayer,
  },
  starting: {
    props,
    messages: [draft, NewThreadPanelMessage.SubmittedNewThread()],
    layer: startThreadPendingLayer,
  },
  failed: {
    props,
    messages: [draft, NewThreadPanelMessage.SubmittedNewThread()],
    layer: startThreadFailingLayer("claude: command not found. Install Claude Code and try again."),
  },
  disconnected: {
    props: { ...props, connected: false },
    messages: [draft],
    layer: startThreadLayer,
  },
})
