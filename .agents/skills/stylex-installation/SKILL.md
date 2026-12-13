---
name: stylex-installation
description: Install and configure the StyleX build-time compiler in React projects using Vite, Next.js, Webpack, Rspack, esbuild, Rollup, or the CLI. Use when adding StyleX to a project, configuring bundler/Babel/PostCSS integration, creating the @stylex CSS entrypoint, adding TypeScript or ESLint support, or diagnosing missing generated styles and build precedence.
---

# StyleX Installation

Set up StyleX as a build-time compiler and verify that generated atomic CSS is emitted. Inspect the existing framework and package manager first; preserve project conventions and unrelated Babel, PostCSS, or bundler configuration.

When the request also creates or modifies StyleX component code, load `$stylex-authoring` before writing that code. Use this skill for build integration; use the authoring skill for `stylex.create`, `stylex.props`, selectors, responsive values, themes, and other StyleX APIs.

## Install and configure

Install the runtime and the adapter required by the build tool:

```bash
npm install @stylexjs/stylex
# Vite, Webpack, Rspack, esbuild, or Rollup
npm install --save-dev @stylexjs/unplugin
# Next.js
npm install --save-dev @stylexjs/babel-plugin @stylexjs/postcss-plugin
```

Add `@stylexjs/cli` only when processing files outside a bundler.

- Vite: add `stylex.vite({useCSSLayers: true})` before `@vitejs/plugin-react` to preserve Fast Refresh.
- Webpack/Rspack/esbuild/Rollup: use the matching `stylex.webpack`, `stylex.rspack`, `stylex.esbuild`, or `stylex.rollup` adapter from `@stylexjs/unplugin`.
- Next.js: add `@stylexjs/babel-plugin` to `babel.config.js`, preserving project aliases and using `unstable_moduleResolution` when themes require it. Add `@stylexjs/postcss-plugin` to `postcss.config.js` and process JS/JSX/TS/TSX source.

Keep aliases aligned with the bundler. Important Babel options include `dev`, `runtimeInjection` (normally false for production), `treeshakeCompensation`, `aliases`, `classNamePrefix`, `importSources`, and `styleResolution`. Set `treeshakeCompensation: true` if production builds remove needed styles. Narrow `include` and `exclude` patterns for performance.

Use `useCSSLayers: true` for explicit cascade layers. If StyleX must override legacy CSS, use `false` deliberately and document the precedence decision.

## CSS entrypoint

Create or update an app-root CSS file containing:

```css
@stylex;
```

Import that CSS file from the application entrypoint. The import is required for the plugin to append aggregated StyleX output.

## Tooling

StyleX ships TypeScript definitions. For linting, install `@stylexjs/eslint-plugin` and enable `valid-styles`, `no-unused`, `valid-shorthands`, and `sort-keys`; enable `enforce-extension` when `.stylex.js` theme files are required.

For standalone processing, run `npx stylex --input ./src --output ./dist`.

## Verify and troubleshoot

Run the project's typecheck, lint, and production build. Confirm the CSS entrypoint is imported, source files match `include`, the StyleX transform runs before conflicting transforms, and generated CSS contains expected rules. If styles are absent, check those four conditions in that order. Do not claim setup is complete until the actual project build succeeds.

Reference: https://stylexjs.com/docs/llm-resources
