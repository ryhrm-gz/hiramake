import path from "node:path"
import { transformSync } from "@babel/core"
import typescriptSyntaxPlugin from "@babel/plugin-syntax-typescript"
import stylexBabelPlugin from "@stylexjs/babel-plugin"
import { plugin } from "bun"

const desktopRoot = path.resolve(import.meta.dirname, "..")

plugin({
  name: "ade-stylex-test-transform",
  setup(build) {
    build.onLoad({ filter: /apps\/desktop\/src\/(renderer|workbench)\/.*\.ts$/ }, async (args) => {
      const source = await Bun.file(args.path).text()
      if (!source.includes("@stylexjs/stylex")) {
        return { contents: source, loader: "ts" }
      }

      const result = transformSync(source, {
        babelrc: false,
        filename: args.path,
        plugins: [
          [typescriptSyntaxPlugin, { isTSX: false }],
          [
            stylexBabelPlugin,
            {
              dev: false,
              test: true,
              runtimeInjection: false,
              unstable_moduleResolution: {
                type: "commonJS",
                rootDir: desktopRoot,
              },
            },
          ],
        ],
      })

      return { contents: result?.code ?? source, loader: "ts" }
    })
  },
})
