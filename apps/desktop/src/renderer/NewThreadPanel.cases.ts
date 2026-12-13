import { Case } from "effect/ui/testing"
import { startThreadFailingLayer, startThreadLayer, startThreadPendingLayer } from "./fixtures/commands"
import { FEAT_WORKTREE, FIXTURE_CWD } from "./fixtures/workspace"
import { NewThreadPanelMessage, NewThreadPanelNoDeps } from "./NewThreadPanel"

const props = { cwd: FIXTURE_CWD, title: "ade · main", connected: true }
const draft = NewThreadPanelMessage.UpdatedDraft({ value: "サイドバーのブランチ名を省略表示にして" })

export const NewThreadPanelCases = Case.make(NewThreadPanelNoDeps, {
  empty: { props, layer: startThreadLayer },
  worktree: {
    props: { cwd: FEAT_WORKTREE, title: "ade · feat/sidebar-ellipsis", connected: true },
    layer: startThreadLayer,
  },
  drafted: {
    props,
    messages: [
      NewThreadPanelMessage.UpdatedModel({ value: "claude-opus-4-5" }),
      NewThreadPanelMessage.UpdatedPermissionMode({ permissionMode: "acceptEdits" }),
      draft,
    ],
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
