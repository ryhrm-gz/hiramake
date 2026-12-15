# Renderer layout

`apps/desktop/src/renderer/` is organized by layer and feature:

- `index.ts` and `global.d.ts`: renderer entrypoint and ambient window types.
- `styles/`: base CSS cascade layers (`global.css`, `tokens.css`, `vendor.css`, `shared.css`).
- `services/`: Effect services (`DesktopBridge`, `AdeClient`, `AdeEvents`, `Commands`, `*Queries`).
- `state/`: client workspace domain model (`WorkspaceState`) and live SSE projection (`LiveWorkspace`).
- `parsers/`: pure text/payload parsers (`DiffParser`, `ToolCallParser`, `SvgParser`).
- `components/`: UI components grouped by feature (`app/`, `thread/`, `git/`, `terminal/`, `settings/`, `icon/`, `kit/`), with co-located `.css` and `.cases.ts`. A feature's non-component files sit in its `lib/`. `kit/` holds the app's styled wrappers around `effect/ui/kit`.
- `fixtures/`: fake Command/Query Layers and state builders for workbench cases and tests.

# Splitting components

Keep each `view` short and the DOM easy to follow: split it into small named pieces by DOM region.

- A region is a view function in CapitalCase, `(h: Html.H<XxxMessage>, ...)` (or `<M>(h: Html.H<M>, ...)` when it sends no message), with a one-line JSDoc. A function that composes several regions starts with a tree comment of its DOM (`aside.app-sidebar ├─ SidebarHeader ...`).
- Group a component's regions in files named after them (`app/Sidebar.ts`, `app/ProjectTree.ts`, `thread/Composer.ts`), next to the component.
- Every file in a feature folder that is not a component or view function goes in its `lib/` subfolder: Model schemas, messages and events, pure logic, Mounts (`app/lib/tabs.ts`, `terminal/lib/TerminalMounts.ts`).
- When regions in other files send the component's messages, put its Model schema, messages and events in `lib/<Component>Model.ts` (`app/lib/AppModel.ts`, `thread/lib/ThreadPanelModel.ts`), so the regions don't import the component file.
- Use `XxxDef.fragment` (with an unexported `XxxDef = Html.component({...})`) only for a part that needs the component's own `h`: `h.children`, `h.queries` or `h.isRunning`. Otherwise compute those in `view` and pass them in.
- Make a part its own child component when it owns Model state, runs Commands, or isolates a heavy or frequently-updating subtree behind minimal props so `propsEqual` skips re-renders. When a stateful child lives inside a bound panel (such as `ThreadPanel` or `GitDiffPanel`), bind it with `Component.child` / `Component.childMany` so its state and running Commands survive tab/worktree switches. A child is a leaf in `HtmlScene` tests: test extracted children directly in their own `HtmlScene`, drive them from parent `HtmlScene` tests with `childEmit`, and test cross-component interactions with `HtmlPlay`.
- Put pure logic the view and `update` share in lowercase modules in `lib/` (`app/lib/tabs.ts`, `app/lib/selection.ts`, `git/lib/diffEntries.ts`).

# Styling with pure CSS

`@ade/desktop` renderer and workbench styles use plain CSS files with CSS Cascade Layers (`@layer`) and `:root` custom properties.

- `apps/desktop/src/renderer/styles/global.css` declares the cascade layer order `@layer reset, tokens, vendor, shared, components;` and the component sublayers `@layer components.kit, components.base, components.parts;`, and contains document-level resets inside `@layer reset`.
- `apps/desktop/src/renderer/styles/tokens.css` defines color (`--color-*`) and font (`--font-*`) custom properties on `:root` inside `@layer tokens`.
- `apps/desktop/src/renderer/styles/vendor.css` wraps third-party stylesheets (such as `@xterm/xterm/css/xterm.css`) into `@layer vendor` via `@import ... layer(vendor);`.
- `apps/desktop/src/renderer/styles/shared.css` defines shared UI primitives (`.input`, `.select`, `.btn`, `.badge`, `.code-block` and their modifier classes) inside `@layer shared`.
- Put component-specific rules in co-located CSS files using a component prefix (for example `.app-*`, `.thread-*`, `.diff-*`), organized into the `components.*` sublayers so JS import order never affects cascade precedence:
  - `@layer components.kit`: `components/kit/*.css`, `components/icon/Icon.css` and `components/icon/ProviderLogo.css`.
  - `@layer components.base`: `<Component>.css` imported directly by `<Component>.ts` (the component shell, rules shared across multiple regions of the component, and small regions).
  - `@layer components.parts`: `<Region>.css` co-located with and imported directly by a split region `.ts` when that region has substantial styles of its own.
  - Because CSS Cascade Level 5 gives bare `@layer components` higher precedence than any `@layer components.*` sublayer, keep renderer component/region styles in one of the three sublayers and leave `apps/desktop/src/workbench/*.css` (and `Icon.cases.css`) directly in `@layer components`.
- Never use a `--color-*` token directly in a rule. Each `<Component>.css`, `<Region>.css`, and `shared.css` opens its layer with a `:root` block of part colors named `--<prefix>-<part>[-<state>]-<bg|text|border|outline|accent>` (for example `--app-titlebar-bg`, `--btn-primary-text`, `--diff-file-item-hover-bg`), each set to a token (`--app-titlebar-bg: var(--color-bg-sidebar);`), and rules read only those part variables. To tune one part's color, change its part variable; change a token only to shift every part that uses it.
- Entrypoints (`apps/desktop/src/renderer/index.ts` and `apps/desktop/src/workbench/index.ts`) import `styles/global.css`, `styles/tokens.css`, `styles/vendor.css`, and `styles/shared.css` before components so layer precedence is always established first.
- Apply classes with `h.<tag>.class(...)` and dynamic inline values with `h.<tag>.style({ ... })` (remembering explicit CSS units such as `px`).

# UI kit (`effect/ui/kit`)

Build interactive controls with `effect/ui/kit` rather than raw elements with handlers.

- Buttons: `Button(h, { onPress, props: { disabled, type } })`. Text fields: `Input(h, { onUpdate, props: { value } })`. Keep `<textarea>`, `<details>` and `<hr>` native (the kit has no textarea).
- Tabs, toolbars, menus, collapsibles and radio groups: use the kit's `Tabs`, `Toolbar`, `Menu`, `Collapsible` and `RadioGroup` directly. They are controlled: store their open or selected state in the Model and update it from `onEmit` (`RequestedOpen`/`RequestedClose`, `Selected`, `Picked`, `Toggled`).
- Use the wrappers in `components/kit/` for the common styled cases: `withTip` (a tooltip on a button, replacing `title`), `selectMenu` (a labeled select), `checkbox`, and `withToasts` (the toast viewport the App wraps itself in).
- Show transient notices (such as "Copied path") with the `ShowToast` Command, not a Model flag. `AppNoDeps` provides `ShowToast.layer` and `Toaster.layer` itself.
- Kit popups (`.tip-positioner`, `.select-positioner`, `.app-menu-positioner`, `.toasts-viewport`) are popovers: reset the UA popover box (`inset`, `margin`, `border`, `padding`, `background`) in their CSS. Render tooltip and menu contents only while open, so closed popups add no text to the DOM.
- In `HtmlScene` tests, kit children are leaves, so you cannot click their parts: drive them with `s.childEmit(Kit, key, Event)` (or `s.givenChild(SelectMenu, key, { open: true })` to render an open select). `HtmlPlay` runs them for real.

# Icons (Iconoir)

Use `Icon` and `defineIcon` from `apps/desktop/src/renderer/components/icon/Icon.ts` to render Iconoir SVG icons in `@ade/desktop` views.

- Import individual SVGs from `iconoir` with ES import attributes (`with { type: "text" }`) so only used icons are bundled across Rsbuild, Bun tests, and TypeScript—never use `?raw`:
  `import settingsSvg from "iconoir/icons/regular/settings.svg" with { type: "text" }` (or `"iconoir/icons/solid/<name>.svg"` for solid variants). Raw `<svg>` strings copied from https://iconoir.com/ also work.
- Render inline with `Icon(h, settingsSvg, { size, strokeWidth, label })`, or pre-parse once at module scope with `const SettingsIcon = defineIcon(settingsSvg, defaults)` and call `SettingsIcon(h, options?)`.
- `Icon` returns the `h.svg` builder directly, so chain `.class(...)` and `.style(...)` onto it. Icons inherit CSS `color` via `currentColor`.
- Omit `label` for decorative icons (sets `aria-hidden="true"`), and pass `label` for standalone meaningful icons (sets `role="img"` and `aria-label`). Default `size` is `16` (accepts px numbers or CSS lengths such as `"1em"`).
- Draw a provider with `ProviderName(h, provider)` (logo and name) or `ProviderLogo(h, provider, { size, label })` (logo alone) from `components/icon/ProviderLogo.ts`. These are not `Icon`s: they are brand-colored SVG files next to it, imported as URLs (no import attribute) and shown with `<img>`, so they do not follow `currentColor`. Both are the official files, byte for byte: `claude.svg` is "Claude Spark - Clay.svg" from the Anthropic press kit (https://www.anthropic.com/press-kit), and `antigravity.svg` is "Icon - full color" from https://antigravity.google/press. Do not edit, recolor, or minify them: both brands forbid altering their logos. Adjust how they sit in the UI in `ProviderLogo.css` instead (it crops the margin inside `antigravity.svg` with `object-view-box`).
- Passing `strokeWidth` overrides root `stroke-width` and strips child `stroke-width` attributes so solid icons also respect the override.

# UI workbench (component cases)

`bun run workbench` opens a browser page (http://localhost:4210) that shows `@ade/desktop` renderer components with mock data, without Electron or the server.

- Put a component's states in `<Component>.cases.ts` next to it, built with `Case.make(<Component>NoDeps, { ... })` from `effect/ui/testing`. The workbench (`apps/desktop/src/workbench/`) and `apps/desktop/test/cases.test.ts` find every `*.cases.ts` on their own.
- Every case must bring all the Layers it needs: fake Commands and Queries from `apps/desktop/src/renderer/fixtures/`, never `AdeClient`. Build data with the fixture builders (`makeThread`, `toolCall`, `makeGitStatus`, ...) and add new builders there rather than in a case file.
- Whole-app cases (`App.cases.ts`) feed the workspace through `fixtures/live.ts` (`liveWorkspaceLayer`, `liveWorkspaceReplayLayer` for a turn that plays out over time) and answer the child panels' `AdeClient` requests with `fakeServerLayer`. Terminals draw scripted output through `terminalSocketLayer` (it replaces `TerminalSocket`, the Reference the terminal mount opens its WebSocket with).
- Use `messages` to reach a state through the real `update` (for example, a draft that is being sent with a Command that never finishes), and `model` only for states no message reaches.
- URLs: `?case=ThreadPanel/streaming` shows one case, `?component=ThreadPanel` shows all of them stacked, `&w=480|720|960|1280` sets the frame width, `&os=windows|browser` changes the window whole-app cases are drawn in (default `mac`: the title bar leaves room for the traffic lights, which the workbench draws over the frame; `windows` draws the window controls on the right; `browser` draws none), and `&theme=light|dark` sets `color-scheme` on `:root` so CSS `light-dark()` tokens switch (default `dark`).
- `?page=palette` (the sidebar's "Palette" link) shows every color token from `tokens.css` as swatches, a WCAG contrast table of text colors on the backgrounds, the tinted pairs in use, the `shared.css` specimens, and a few real cases (`PALETTE_CASES` in `apps/desktop/src/workbench/registry.ts`). Use it when tuning the palette; add a pair to `PAIRS` in `apps/desktop/src/workbench/palette.ts` when a new tinted badge or notice appears.
