import { Case } from "effect/ui/testing";
import { filesFailureLayer, filesLayer, filesLoadingLayer } from "../../fixtures/files";
import { FIXTURE_CWD } from "../../fixtures/workspace";
import { FilePanelNoDeps } from "./FilePanel";
import { FilePanelMessage } from "./lib/FilePanelModel";

const open = (file: string, target: { readonly from: number; readonly to: number } | null = null) => ({
  path: FIXTURE_CWD,
  file,
  connected: true,
  active: true,
  composer: "t1",
  target: target === null ? null : { ...target, count: 1 },
});

const longFile = "src/generated/values.ts";
const longLayer = filesLayer({
  contents: {
    [longFile]: Array.from(
      { length: 12_000 },
      (_, i) => `export const value${i}: number = ${i} // ${"x".repeat(i % 160)}`,
    ).join("\n"),
  },
  truncated: [longFile],
});

export const FilePanelCases = Case.make(FilePanelNoDeps, {
  /** Changed since the last commit. */
  code: { props: open("apps/server/src/Git.ts"), layer: filesLayer() },
  /** As from a reply that names `Git.ts:14-16`. */
  atLines: { props: open("apps/server/src/Git.ts", { from: 14, to: 16 }), layer: filesLayer() },
  pickedLine: {
    props: open("package.json"),
    messages: [FilePanelMessage.PickedLine({ line: 3, extend: false })],
    layer: filesLayer(),
  },
  untracked: { props: open("mise.toml"), layer: filesLayer() },
  markdown: { props: open("AGENTS.md"), layer: filesLayer() },
  markdownHtml: { props: open("README.md"), layer: filesLayer() },
  markdownFrontmatter: { props: open(".agents/skills/effect-ui/SKILL.md"), layer: filesLayer() },
  markdownSource: { props: open("AGENTS.md"), messages: [FilePanelMessage.ToggledSource()], layer: filesLayer() },
  image: { props: open("apps/desktop/assets/icon.png"), layer: filesLayer() },
  svg: { props: open("apps/desktop/assets/logo.svg"), layer: filesLayer() },
  binary: { props: open("apps/desktop/assets/icon.icns"), layer: filesLayer() },
  empty: { props: open("packages/protocol/src/empty.ts"), layer: filesLayer() },
  /** The file was deleted after its tab was opened. */
  missing: { props: open("src/gone.ts"), layer: filesLayer() },
  longPath: {
    props: open("apps/desktop/src/renderer/components/app/a-component-with-quite-a-long-file-name.cases.ts"),
    layer: filesLayer(),
  },
  longFile: { props: open(longFile), layer: longLayer },
  farDown: { props: open(longFile, { from: 9000, to: 9000 }), layer: longLayer },
  slowNetwork: { props: open("package.json"), layer: filesLayer({ latency: "1500 millis" }) },
  loading: { props: open("package.json"), layer: filesLoadingLayer },
  failed: { props: open("package.json"), layer: filesFailureLayer("EACCES: permission denied, open 'package.json'") },
  disconnected: { props: { ...open("package.json"), connected: false }, layer: filesLayer() },
});
