import { defineConfig } from "@rsbuild/core"
import { stylexPlugin } from "./rsbuild.shared"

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
  tools: {
    rspack: (config, { isDev }) => {
      config.plugins ??= []
      config.plugins.push(stylexPlugin(isDev))
    },
  },
})
