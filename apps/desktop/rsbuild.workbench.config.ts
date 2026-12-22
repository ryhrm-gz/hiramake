import { defineConfig } from "@rsbuild/core";
import { pluginTailwindcss } from "@rsbuild/plugin-tailwindcss";

/**
 * The component workbench: every `*.cases.ts` in the renderer, mounted in a
 * plain browser tab with fake Layers. No Electron, no server.
 */
export default defineConfig({
  plugins: [pluginTailwindcss()],
  source: { entry: { index: "./src/workbench/index.ts" } },
  output: {
    target: "web",
    distPath: { root: "dist/workbench" },
  },
  html: { title: "hiramake workbench", template: "./src/renderer/index.html" },
  server: { port: 4210 },
});
