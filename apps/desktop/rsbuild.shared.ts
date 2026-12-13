import stylex from "@stylexjs/unplugin/rspack"

/** The StyleX compiler for a renderer bundle: the app and the workbench use the same settings. */
export const stylexPlugin = (isDev: boolean) =>
  stylex({
    dev: isDev,
    useCSSLayers: true,
    runtimeInjection: false,
    treeshakeCompensation: true,
    unstable_moduleResolution: {
      type: "commonJS",
      rootDir: import.meta.dirname,
    },
  })
