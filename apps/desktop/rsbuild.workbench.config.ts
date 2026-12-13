import { defineConfig } from "@rsbuild/core"

/**
 * The component workbench: every `*.cases.ts` in the renderer, mounted in a
 * plain browser tab with fake Layers. No Electron, no server.
 */
export default defineConfig({
  source: { entry: { index: "./src/workbench/index.ts" } },
  output: {
    target: "web",
    distPath: { root: "dist/workbench" },
  },
  html: { title: "ade workbench" },
  server: { port: 4210 },
})
