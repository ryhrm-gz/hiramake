import { type ChildProcess, spawn } from "node:child_process"
import { createRequire } from "node:module"
import { defineConfig, type RsbuildPlugin } from "@rsbuild/core"
import stylex from "@stylexjs/unplugin/rspack"

const require = createRequire(import.meta.url)

/**
 * Dev only: start Electron once the first build is done, and restart it
 * whenever the main or preload bundle is rebuilt. The renderer uses HMR.
 */
const electronDev = (): RsbuildPlugin => ({
  name: "ade:electron-dev",
  apply: "serve",
  setup(api) {
    let child: ChildProcess | undefined
    let restarting = false

    const start = () => {
      const { port } = api.context.devServer!
      // In Node, `require("electron")` returns the path to the Electron binary.
      const electron = require("electron") as string
      child = spawn(electron, ["."], {
        stdio: "inherit",
        env: { ...process.env, ADE_RENDERER_URL: `http://localhost:${port}` },
      })
      child.on("exit", () => {
        if (!restarting) process.exit(0) // closing the app ends `rsbuild dev`
      })
    }

    const restart = () => {
      if (!child) return start()
      restarting = true
      child.once("exit", () => {
        restarting = false
        start()
      })
      child.kill()
    }

    api.onAfterDevCompile(({ isFirstCompile }) => {
      if (isFirstCompile) start()
    })
    api.onAfterEnvironmentCompile(({ environment, isFirstCompile }) => {
      if (!isFirstCompile && environment.name !== "renderer") restart()
    })
    api.onCloseDevServer(() => {
      restarting = true
      child?.kill()
    })
  },
})

export default defineConfig({
  plugins: [electronDev()],
  environments: {
    main: {
      source: { entry: { index: "./src/main/index.ts" } },
      output: {
        target: "node",
        module: false, // CommonJS
        distPath: { root: "dist/main" },
        filename: { js: "[name].cjs" },
      },
      tools: { rspack: { target: "electron-main" } },
      dev: { writeToDisk: true },
    },
    preload: {
      source: { entry: { index: "./src/preload/index.ts" } },
      output: {
        target: "node",
        module: false, // sandboxed preloads must be CommonJS
        distPath: { root: "dist/preload" },
        filename: { js: "[name].cjs" },
      },
      tools: { rspack: { target: "electron-preload" } },
      dev: { writeToDisk: true },
    },
    renderer: {
      source: { entry: { index: "./src/renderer/index.ts" } },
      output: {
        target: "web",
        distPath: { root: "dist/renderer" },
      },
      html: { title: "ade" },
      tools: {
        rspack: (config, { isDev }) => {
          config.plugins ??= []
          config.plugins.push(
            stylex({
              dev: isDev,
              useCSSLayers: true,
              runtimeInjection: false,
              treeshakeCompensation: true,
              unstable_moduleResolution: {
                type: "commonJS",
                rootDir: import.meta.dirname,
              },
            }),
          )
        },
      },
    },
  },
})
