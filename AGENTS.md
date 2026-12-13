# Backward compatibility

このプロジェクトはまだ本番運用も公開もしていない。後方互換を考えた実装は不要。

- プロトコル・スキーマ・設定・保存データの形式は、古い形式への互換レイヤー、マイグレーション、フォールバック、非推奨エイリアスを作らずに直接変えてよい。
- 名前や API を変えるときは、古い名前を残さずすべての呼び出し元を書き換える。
- 使われなくなったコード・フィールド・オプションは残さず削除する。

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

# UI workbench (component cases)

`bun run workbench` opens a browser page (http://localhost:4210) that shows `@ade/desktop` renderer components with mock data, without Electron or the server.

- Put a component's states in `<Component>.cases.ts` next to it, built with `Case.make(<Component>NoDeps, { ... })` from `effect/ui/testing`. The workbench (`apps/desktop/src/workbench/`) and `apps/desktop/test/cases.test.ts` find every `*.cases.ts` on their own.
- Every case must bring all the Layers it needs: fake Commands and Queries from `apps/desktop/src/renderer/fixtures/`, never `AdeClient`. Build data with the fixture builders (`makeThread`, `toolCall`, `makeGitStatus`, ...) and add new builders there rather than in a case file.
- Whole-app cases (`App.cases.ts`) feed the workspace through `fixtures/live.ts` (`liveWorkspaceLayer`, `liveWorkspaceReplayLayer` for a turn that plays out over time) and answer the child panels' `AdeClient` requests with `fakeServerLayer`. Terminals draw scripted output through `terminalSocketLayer` (it replaces `TerminalSocket`, the Reference the terminal mount opens its WebSocket with).
- Use `messages` to reach a state through the real `update` (for example, a draft that is being sent with a Command that never finishes), and `model` only for states no message reaches.
- URLs: `?case=ThreadPanel/streaming` shows one case, `?component=ThreadPanel` shows all of them stacked, and `&w=480|720|960|1280` sets the frame width.
- `?page=palette` (the sidebar's "Palette" link) shows every color token from `tokens.stylex.ts` as swatches, a WCAG contrast table of text colors on the backgrounds, the tinted pairs in use, the `sharedStyles` specimens, and a few real cases (`PALETTE_CASES` in `src/workbench/registry.ts`). Use it when tuning the palette; add a pair to `PAIRS` in `src/workbench/palette.ts` when a new tinted badge or notice appears.
