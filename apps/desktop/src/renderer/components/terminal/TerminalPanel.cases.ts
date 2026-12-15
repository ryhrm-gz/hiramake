import { Layer } from "effect"
import { Case } from "effect/ui/testing"
import {
  longSession,
  makeTerminalInfo,
  terminalsCreateFailingLayer,
  terminalsLayer,
  terminalsLoadingLayer,
  terminalSocketLayer,
} from "../../fixtures/terminal"
import { FIXTURE_CWD } from "../../fixtures/workspace"
import { DEFAULT_TERMINAL_HEIGHT, MAX_TERMINAL_HEIGHT } from "./lib/TerminalMounts"
import { TerminalPanelNoDeps } from "./TerminalPanel"

const props = {
  cwd: FIXTURE_CWD,
  title: "ade · main",
  connected: true,
  height: DEFAULT_TERMINAL_HEIGHT,
  preferredTerminalId: null,
}

const zsh = makeTerminalInfo("term-1")
const node = makeTerminalInfo("term-2", { shell: "/opt/homebrew/bin/node", title: "node" })
const build = makeTerminalInfo("term-3", { title: "bun run build --watch" })

export const TerminalPanelCases = Case.make(TerminalPanelNoDeps, {
  running: {
    props,
    layer: Layer.mergeAll(terminalsLayer([zsh]), terminalSocketLayer()),
  },
  manyTabs: {
    props: { ...props, preferredTerminalId: "term-3" },
    layer: Layer.mergeAll(
      terminalsLayer([zsh, node, build]),
      terminalSocketLayer({ "term-3": { output: longSession } }),
    ),
  },
  tall: {
    props: { ...props, height: MAX_TERMINAL_HEIGHT },
    layer: Layer.mergeAll(terminalsLayer([zsh]), terminalSocketLayer({ "term-1": { output: longSession } })),
  },
  exited: {
    props,
    layer: Layer.mergeAll(terminalsLayer([zsh]), terminalSocketLayer({ "term-1": { output: "logout", exitCode: 130 } })),
  },
  disconnectedSocket: {
    props,
    layer: Layer.mergeAll(terminalsLayer([zsh]), terminalSocketLayer({ "term-1": { refuse: true } })),
  },
  loading: {
    props,
    layer: Layer.mergeAll(terminalsLoadingLayer, terminalSocketLayer()),
  },
  createFailed: {
    props,
    layer: Layer.mergeAll(
      terminalsCreateFailingLayer("posix_spawnp failed: /bin/zsh not found"),
      terminalSocketLayer(),
    ),
  },
  serverOffline: {
    props: { ...props, connected: false },
    layer: Layer.mergeAll(terminalsLayer([zsh]), terminalSocketLayer()),
  },
})
