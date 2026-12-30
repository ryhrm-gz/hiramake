import { defineConfig } from "@rsbuild/core";
import { pluginTailwindcss } from "@rsbuild/plugin-tailwindcss";

/** The page. The server serves what `rsbuild build` makes (`apps/server/src/http/WebFiles.ts`). */
export default defineConfig({
  plugins: [pluginTailwindcss()],
  source: {
    entry: { index: "./src/index.ts" },
    define: { HIRAMAKE_SERVER_URL: JSON.stringify(process.env.HIRAMAKE_SERVER_URL ?? null) },
  },
  output: {
    target: "web",
    // The server gives out only the page and what is in `static` without a login.
    distPath: { root: "dist/app", favicon: "static" },
    // Also outside this package, where `apps/macos/dev.ts` puts the phone's page. By default Rsbuild only warns there.
    cleanDistPath: true,
  },
  html: { title: "hiramake", template: "./src/index.html", favicon: "./src/favicon.svg" },
  // The address the server expects its pages from in development (`HIRAMAKE_WEB_URL`), so never another port.
  server: { port: 3000, strictPort: true },
});
