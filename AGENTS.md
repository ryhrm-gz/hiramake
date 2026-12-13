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

# Renderer layout

`apps/desktop/src/renderer/` is organized by layer and feature:

- `index.ts` and `global.d.ts`: renderer entrypoint and ambient window types.
- `styles/`: base CSS cascade layers (`global.css`, `tokens.css`, `vendor.css`, `shared.css`).
- `services/`: Effect services (`DesktopBridge`, `AdeClient`, `AdeEvents`, `Commands`, `*Queries`).
- `state/`: client workspace domain model (`WorkspaceState`) and live SSE projection (`LiveWorkspace`).
- `parsers/`: pure text/payload parsers (`DiffParser`, `ToolCallParser`).
- `components/`: UI components grouped by feature (`app/`, `thread/`, `git/`, `terminal/`, `settings/`), with co-located `.css` and `.cases.ts`.
- `fixtures/`: fake Command/Query Layers and state builders for workbench cases and tests.

# Styling with pure CSS

`@ade/desktop` renderer and workbench styles use plain CSS files with CSS Cascade Layers (`@layer`) and `:root` custom properties.

- `apps/desktop/src/renderer/styles/global.css` declares the cascade layer order `@layer reset, tokens, vendor, shared, components;` and contains document-level resets inside `@layer reset`.
- `apps/desktop/src/renderer/styles/tokens.css` defines color (`--color-*`) and font (`--font-*`) custom properties on `:root` inside `@layer tokens`.
- `apps/desktop/src/renderer/styles/vendor.css` wraps third-party stylesheets (such as `@xterm/xterm/css/xterm.css`) into `@layer vendor` via `@import ... layer(vendor);`.
- `apps/desktop/src/renderer/styles/shared.css` defines shared UI primitives (`.input`, `.select`, `.btn`, `.badge`, `.code-block` and their modifier classes) inside `@layer shared`.
- Put component-specific rules in a co-located `<Component>.css` inside `@layer components` with a component prefix (for example `.app-*`, `.thread-*`, `.diff-*`), imported directly by `<Component>.ts`.
- Entrypoints (`apps/desktop/src/renderer/index.ts` and `apps/desktop/src/workbench/index.ts`) import `styles/global.css`, `styles/tokens.css`, `styles/vendor.css`, and `styles/shared.css` before components so layer precedence is always established first.
- Apply classes with `h.<tag>.class(...)` and dynamic inline values with `h.<tag>.style({ ... })` (remembering explicit CSS units such as `px`).

# UI workbench (component cases)

`bun run workbench` opens a browser page (http://localhost:4210) that shows `@ade/desktop` renderer components with mock data, without Electron or the server.

- Put a component's states in `<Component>.cases.ts` next to it, built with `Case.make(<Component>NoDeps, { ... })` from `effect/ui/testing`. The workbench (`apps/desktop/src/workbench/`) and `apps/desktop/test/cases.test.ts` find every `*.cases.ts` on their own.
- Every case must bring all the Layers it needs: fake Commands and Queries from `apps/desktop/src/renderer/fixtures/`, never `AdeClient`. Build data with the fixture builders (`makeThread`, `toolCall`, `makeGitStatus`, ...) and add new builders there rather than in a case file.
- Whole-app cases (`App.cases.ts`) feed the workspace through `fixtures/live.ts` (`liveWorkspaceLayer`, `liveWorkspaceReplayLayer` for a turn that plays out over time) and answer the child panels' `AdeClient` requests with `fakeServerLayer`. Terminals draw scripted output through `terminalSocketLayer` (it replaces `TerminalSocket`, the Reference the terminal mount opens its WebSocket with).
- Use `messages` to reach a state through the real `update` (for example, a draft that is being sent with a Command that never finishes), and `model` only for states no message reaches.
- URLs: `?case=ThreadPanel/streaming` shows one case, `?component=ThreadPanel` shows all of them stacked, `&w=480|720|960|1280` sets the frame width, and `&os=windows|browser` changes the window whole-app cases are drawn in (default `mac`: the title bar leaves room for the traffic lights, which the workbench draws over the frame; `windows` draws the window controls on the right; `browser` draws none).
- `?page=palette` (the sidebar's "Palette" link) shows every color token from `tokens.css` as swatches, a WCAG contrast table of text colors on the backgrounds, the tinted pairs in use, the `shared.css` specimens, and a few real cases (`PALETTE_CASES` in `src/workbench/registry.ts`). Use it when tuning the palette; add a pair to `PAIRS` in `src/workbench/palette.ts` when a new tinted badge or notice appears.
