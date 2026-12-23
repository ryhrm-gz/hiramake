import { defineConfig } from "@rsbuild/core";
import { pluginTailwindcss } from "@rsbuild/plugin-tailwindcss";

/** The UI. The server serves what `rsbuild build` makes (`apps/server/src/http/UiFiles.ts`). */
export default defineConfig({
  plugins: [pluginTailwindcss()],
  source: {
    entry: { index: "./src/renderer/index.ts" },
    define: { HIRAMAKE_SERVER_URL: JSON.stringify(process.env.HIRAMAKE_SERVER_URL ?? null) },
  },
  output: {
    target: "web",
    // The server gives out only the page and what is in `static` without a login.
    distPath: { root: "dist/renderer", favicon: "static" },
  },
  html: { title: "hiramake", template: "./src/renderer/index.html", favicon: "./src/renderer/favicon.svg" },
  // The address the server expects its pages from in development (`HIRAMAKE_UI_URL`), so never another port.
  server: { port: 3000, strictPort: true },
});
