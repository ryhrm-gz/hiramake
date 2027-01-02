import { Case } from "effect/ui/testing";
import { filesFailureLayer, filesLayer, filesLoadingLayer } from "../../fixtures/files";
import { FIXTURE_CWD } from "../../fixtures/workspace";
import { FilesPanelNoDeps } from "./FilesPanel";
import { FilesPanelMessage, filesTop } from "./lib/FilesPanelModel";

const props = { path: FIXTURE_CWD, name: "hiramake", location: filesTop, connected: true, active: true };
const inFolder = (folder: string, at: string | null = null) => ({ ...props, location: { folder, at, count: 1 } });
const searched = (filter: string) => FilesPanelMessage.UpdatedFilter({ filter });

const manyFiles = Object.fromEntries(
  Array.from({ length: 20_000 }, (_, i) => [`packages/group-${i % 200}/src/module-${i}.ts`, ""]),
);

export const FilesPanelCases = Case.make(FilesPanelNoDeps, {
  top: { props, layer: filesLayer() },
  folder: { props: inFolder("apps/server"), layer: filesLayer() },
  /** Out of a folder, the user is at it again. */
  cameBack: { props: inFolder("", "apps/server"), layer: filesLayer() },
  deepFolder: { props: inFolder("apps/desktop/src/renderer/components/app"), layer: filesLayer() },
  /** Git leaves the folder out, so it is read by itself. */
  outsideFolder: { props: inFolder("node_modules"), layer: filesLayer() },
  searched: { props, messages: [searched("gts")], layer: filesLayer() },
  nothingFound: { props, messages: [searched("zzz")], layer: filesLayer() },
  manyFiles: { props: inFolder("packages", "packages/group-150/src"), layer: filesLayer({ contents: manyFiles }) },
  manyFound: { props, messages: [searched("mod42")], layer: filesLayer({ contents: manyFiles }) },
  noFiles: { props, layer: filesLayer({ contents: {} }) },
  slowNetwork: { props, layer: filesLayer({ latency: "1500 millis" }) },
  loading: { props, layer: filesLoadingLayer },
  failed: { props, layer: filesFailureLayer("fatal: not a git repository (or any of the parent directories): .git") },
  disconnected: { props: { ...props, connected: false }, layer: filesLayer() },
});
