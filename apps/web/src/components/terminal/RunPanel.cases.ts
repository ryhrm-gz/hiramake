import { Layer } from "effect";
import { Case } from "effect/ui/testing";
import { longSession, makeTerminalInfo, terminalsLayer, terminalSocketLayer } from "../../fixtures/terminal";
import { FIXTURE_CWD } from "../../fixtures/workspace";
import { RunPanelNoDeps } from "./RunPanel";

const server = { runId: "server", name: "開発サーバー" };
const workbench = { runId: "workbench", name: "workbench" };
const props = { path: FIXTURE_CWD, connected: true, commands: [server], picked: null, starting: [], composer: "t1" };
const several = { ...props, commands: [server, workbench, { runId: "tests", name: "bun test --watch" }] };
const withRun = (overrides: Parameters<typeof makeTerminalInfo>[1] = {}) =>
  Layer.mergeAll(
    terminalsLayer([makeTerminalInfo("run-1", { run: server, ...overrides })]),
    terminalSocketLayer({ "run-1": { output: longSession } }),
  );
const withoutRun = Layer.mergeAll(terminalsLayer([]), terminalSocketLayer());

export const RunPanelCases = Case.make(RunPanelNoDeps, {
  running: { props, layer: withRun() },
  stopped: { props, layer: withRun({ status: "exited" }) },
  failed: { props, layer: withRun({ status: "exited", exitCode: 1 }) },
  several: { props: several, layer: withRun() },
  severalOneNotStarted: { props: { ...several, picked: "tests" }, layer: withRun() },
  severalFailed: { props: several, layer: withRun({ status: "exited", exitCode: 1 }) },
  disconnected: {
    props,
    layer: Layer.mergeAll(
      terminalsLayer([makeTerminalInfo("run-1", { run: server })]),
      terminalSocketLayer({ "run-1": { refuse: true } }),
    ),
  },
  notStarted: { props, layer: withoutRun },
  noCommand: { props: { ...props, commands: [] }, layer: withoutRun },
  serverOffline: { props: { ...props, connected: false }, layer: withoutRun },
});
