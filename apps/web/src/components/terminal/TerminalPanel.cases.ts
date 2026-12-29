import { Layer } from "effect";
import { Case } from "effect/ui/testing";
import {
  longSession,
  makeTerminalInfo,
  terminalsFailingLayer,
  terminalsLayer,
  terminalsLoadingLayer,
  terminalSocketLayer,
} from "../../fixtures/terminal";
import { FIXTURE_CWD } from "../../fixtures/workspace";
import { TerminalPanelNoDeps } from "./TerminalPanel";

const props = {
  terminalId: "terminal-1",
  cwd: FIXTURE_CWD,
  title: "ターミナル",
  composer: "t1",
  connected: true,
  takesKeyboard: false,
};
const running = terminalsLayer([makeTerminalInfo("terminal-1")]);

export const TerminalPanelCases = Case.make(TerminalPanelNoDeps, {
  running: { props, layer: Layer.mergeAll(running, terminalSocketLayer()) },
  longOutput: {
    props,
    layer: Layer.mergeAll(running, terminalSocketLayer({ "terminal-1": { output: longSession } })),
  },
  disconnected: {
    props,
    layer: Layer.mergeAll(running, terminalSocketLayer({ "terminal-1": { refuse: true } })),
  },
  starting: { props, layer: Layer.mergeAll(terminalsLoadingLayer, terminalSocketLayer()) },
  failed: {
    props,
    layer: Layer.mergeAll(terminalsFailingLayer("posix_spawnp failed: /bin/zsh not found"), terminalSocketLayer()),
  },
  serverOffline: { props: { ...props, connected: false }, layer: Layer.mergeAll(running, terminalSocketLayer()) },
});
