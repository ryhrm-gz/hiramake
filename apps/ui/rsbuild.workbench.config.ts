import { defineConfig } from "@rsbuild/core";
import { pluginTailwindcss } from "@rsbuild/plugin-tailwindcss";

/**
 * The component workbench: every `*.cases.ts` in `src`, mounted in a
 * plain browser tab with fake Layers. No server.
 */
export default defineConfig({
  plugins: [pluginTailwindcss()],
  source: { entry: { index: "./workbench/index.ts" } },
  output: {
    target: "web",
    distPath: { root: "dist/workbench" },
  },
  html: { title: "hiramake workbench", template: "./src/index.html" },
  server: { port: 4210 },
});
