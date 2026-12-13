# Learning more about Effect

This repository uses the Effect TypeScript library (including `effect/ui`).

- Effect のコードは `effect-ts` スキルに従う。
- `effect/ui`（`effect/ui/html`・`effect/ui/kit`・`effect/ui/testing` を含む）のコードは `effect-ui` スキルに従う。

Before writing any Effect code, first read `node_modules/effect/AGENTS.md`
**completely**, and follow the links in the file when required.

- `effect/ui` のガイドは `node_modules/effect/AGENTS.md` の `Building user interfaces with effect/ui` セクションおよび `node_modules/effect/ai-docs/src/90_ui/` にある。
- If you need to learn more about particular Effect APIs and concepts that the
  guide doesn't cover, search through the source code in `node_modules/effect/src`
  (and `node_modules/effect/src/ui` for Effect UI).

# Styling with StyleX

This repository uses StyleX (`@stylexjs/stylex`) compiled via `@stylexjs/unplugin/rspack` for `@ade/desktop` renderer styling.

- スタイリングの記述・変更・ビルド設定は `stylex-authoring` および `stylex-installation` スキルに従う。
- Because `apps/desktop` uses `effect/ui/html` (not React), apply StyleX styles with `h.<tag>.attrs(stylex.attrs(...))`, **NOT** `stylex.props(...)`. Never combine `.class(...)` and `.attrs(stylex.attrs(...))` on the same element (`.attrs()` replaces the `class` attribute).
- Put design tokens (`stylex.defineVars` / `stylex.defineConsts`) in `apps/desktop/src/renderer/tokens.stylex.ts` with named exports only.
- Keep minimal document-level resets in `apps/desktop/src/renderer/global.css` (imported in `apps/desktop/src/renderer/index.ts`; do **not** put `@stylex;` in it because `@stylexjs/unplugin/rspack` appends compiled CSS directly to the extracted `.css` asset).
- Keep `@stylexjs/stylex`, `@stylexjs/unplugin`, and `@stylexjs/babel-plugin` pinned to the exact same version (`0.19.2`, no `^`).
- `bun test` compiles StyleX files through the `bunfig.toml` preload (`apps/desktop/test/stylex-preload.ts`).
- Because `@stylexjs/unplugin` parses `.ts` files with Babel's `isTSX: true`, avoid bare `<T>(...) =>` generic arrow functions in files importing `@stylexjs/stylex` (use `function foo<T>(...)` or `<T,>(...) =>`).
- Keep `treeshakeCompensation: true` on `@stylexjs/unplugin/rspack` in `apps/desktop/rsbuild.config.ts` so SWC's TypeScript import elision does not strip `tokens.stylex.ts` and drop `:root` CSS variables.
