import { Case } from "effect/ui/testing";
import { filesFailureLayer, filesLayer, filesLoadingLayer } from "../../fixtures/files";
import { FIXTURE_CWD } from "../../fixtures/workspace";
import { FileTree, FileTreeMessage } from "./FileTree";
import { FilesPanelNoDeps } from "./FilesPanel";
import { FilesPanelMessage } from "./lib/FilesPanelModel";

const props = { path: FIXTURE_CWD, connected: true, active: true };
const picked = (file: string) => [FilesPanelMessage.SelectedFile({ file })];

const longFile = "src/generated/values.ts";

export const FilesPanelCases = Case.make(FilesPanelNoDeps, {
  nothingPicked: { props, layer: filesLayer() },
  code: { props, messages: picked("apps/server/src/Git.ts"), layer: filesLayer() },
  json: { props, messages: picked("package.json"), layer: filesLayer() },
  markdown: { props, messages: picked("AGENTS.md"), layer: filesLayer() },
  binary: { props, messages: picked("apps/desktop/assets/icon.png"), layer: filesLayer() },
  empty: { props, messages: picked("packages/protocol/src/empty.ts"), layer: filesLayer() },
  /** The file was deleted after it was picked. */
  missing: { props, messages: picked("src/gone.ts"), layer: filesLayer() },
  longFile: {
    props,
    messages: picked(longFile),
    layer: filesLayer({
      contents: {
        [longFile]: Array.from(
          { length: 12_000 },
          (_, i) => `export const value${i}: number = ${i} // ${"x".repeat(i % 160)}`,
        ).join("\n"),
      },
      truncated: [longFile],
    }),
  },
  treeHidden: {
    props,
    messages: [...picked("apps/server/src/Git.ts"), FilesPanelMessage.ToggledTree()],
    layer: filesLayer(),
  },
  slowNetwork: { props, messages: picked("package.json"), layer: filesLayer({ latency: "1500 millis" }) },
  loading: { props, layer: filesLoadingLayer },
  failed: { props, layer: filesFailureLayer("fatal: not a git repository (or any of the parent directories): .git") },
  disconnected: { props: { ...props, connected: false }, layer: filesLayer() },
});

const manyFiles = Array.from({ length: 20_000 }, (_, i) => `packages/group-${i % 200}/src/module-${i}.ts`);

export const FileTreeCases = Case.make(FileTree, {
  filtered: {
    props: { files: manyFiles, selected: null },
    messages: [FileTreeMessage.UpdatedFilter({ filter: "module-42" })],
  },
  openFolders: {
    props: { files: manyFiles, selected: "packages/group-0/src/module-0.ts" },
    messages: [
      FileTreeMessage.ToggledFolder({ path: "packages" }),
      FileTreeMessage.ToggledFolder({ path: "packages/group-0/src" }),
    ],
  },
});
