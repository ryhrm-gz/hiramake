import { Case } from "effect/ui/testing";
import { makeTerminalInfo, terminalsLayer } from "../../fixtures/terminal";
import { FIXTURE_CWD } from "../../fixtures/workspace";
import { RunningTerminalBadgeNoDeps } from "./RunningTerminalBadge";

const props = { path: FIXTURE_CWD, connected: true };
const exited = makeTerminalInfo("term-1", { status: "exited", exitCode: 0 });

export const RunningTerminalBadgeCases = Case.make(RunningTerminalBadgeNoDeps, {
  running: { props, layer: terminalsLayer([exited, makeTerminalInfo("term-2")]) },
  /** Draws nothing. */
  exited: { props, layer: terminalsLayer([exited]) },
});
