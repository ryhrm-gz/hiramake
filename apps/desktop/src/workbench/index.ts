import * as stylex from "@stylexjs/stylex"
import { Cause, Effect } from "effect"
import { BrowserHost } from "effect/ui/html"
import { BrowserCase } from "effect/ui/html/testing"
import "../renderer/global.css"
import "@xterm/xterm/css/xterm.css"
import { colors, fonts } from "../renderer/tokens.stylex"
import { parseColor, type Token, tokenRefs } from "./palette"
import { PalettePage } from "./PalettePage"
import {
  type AnyCase,
  caseKey,
  collectCases,
  findCase,
  hrefFor,
  isPalettePage,
  PALETTE_CASES,
  parseWidth,
  select,
} from "./registry"
import { Sidebar } from "./Sidebar"

const styles = stylex.create({
  layout: {
    display: "grid",
    gridTemplateColumns: "260px minmax(0, 1fr)",
    // One row as tall as the window: a long case list scrolls inside the sidebar.
    gridTemplateRows: "minmax(0, 1fr)",
    height: "100vh",
    backgroundColor: colors.bgApp,
    color: colors.textPrimary,
    fontFamily: fonts.sans,
  },
  sidebarHost: {
    minHeight: 0,
    overflow: "hidden",
  },
  stage: {
    minWidth: 0,
    overflow: "auto",
    padding: 16,
    display: "flex",
    flexDirection: "column",
    gap: 24,
    // A checkerboard behind the frames, so the panel's own edges show.
    backgroundColor: "#0b0d11",
    backgroundImage:
      "linear-gradient(45deg, #11141a 25%, transparent 25%, transparent 75%, #11141a 75%), linear-gradient(45deg, #11141a 25%, transparent 25%, transparent 75%, #11141a 75%)",
    backgroundSize: "16px 16px",
    backgroundPosition: "0 0, 8px 8px",
  },
  figure: {
    margin: 0,
    display: "flex",
    flexDirection: "column",
    gap: 6,
    flexShrink: 0,
  },
  figureFill: {
    flex: 1,
    minHeight: 0,
  },
  caption: {
    fontSize: 12,
    fontFamily: fonts.mono,
    color: colors.textMuted,
  },
  captionLink: {
    color: { default: colors.textSecondary, ":hover": colors.link },
    textDecoration: "none",
  },
  frame: (width: string, height: string) => ({
    width,
    height,
    maxWidth: "100%",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    backgroundColor: colors.bgApp,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    borderRadius: 6,
    fontSize: 14,
    lineHeight: 1.5,
  }),
  failure: {
    margin: 0,
    padding: 16,
    overflow: "auto",
    whiteSpace: "pre-wrap",
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.dangerText,
  },
  empty: {
    color: colors.textMuted,
  },
  sectionHeading: {
    margin: 0,
    fontSize: 12,
    fontWeight: 600,
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    color: colors.textSecondary,
  },
})

/** Applies what `stylex.attrs` returns (`class`, and `style` for dynamic styles) to a plain element. */
const applyAttrs = (node: Element, attrs: Readonly<Record<string, string | number>>): void => {
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value))
}

const el = <K extends keyof HTMLElementTagNameMap,>(
  tag: K,
  attrs: Readonly<Record<string, string | number>>,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag)
  applyAttrs(node, attrs)
  return node
}

const context = import.meta.webpackContext("../renderer", {
  recursive: true,
  regExp: /\.cases\.ts$/,
})
const groups = collectCases(context.keys().map((key) => context(key)))

const search = new URLSearchParams(location.search)
const width = parseWidth(search)
const palette = isPalettePage(search)
const selection = select(groups, search)
const cssWidth = width === "full" ? "100%" : `${width}px`

const root = document.getElementById("root")!
applyAttrs(root, stylex.attrs(styles.layout))
const sidebarHost = el("div", stylex.attrs(styles.sidebarHost))
const stage = el("main", stylex.attrs(styles.stage))
root.append(sidebarHost, stage)

/** One case in a captioned frame; `fill` stretches it to the stage's height. */
const figureFor = (c: AnyCase, fill: boolean, showLink: boolean): HTMLElement => {
  const figure = el("figure", stylex.attrs(styles.figure, fill && styles.figureFill))
  const caption = el("figcaption", stylex.attrs(styles.caption))
  if (showLink) {
    const link = el("a", stylex.attrs(styles.captionLink))
    link.href = hrefFor({ case: c.name }, width)
    link.textContent = c.name
    caption.append(link)
  } else {
    caption.textContent = c.name
  }
  const frame = el("div", stylex.attrs(styles.frame(cssWidth, fill ? "100%" : "640px")))
  frame.dataset["case"] = c.name
  figure.append(caption, frame)
  stage.append(figure)
  return frame
}

const mountCase = (c: AnyCase, frame: HTMLElement) =>
  (BrowserCase.mount(c as Parameters<typeof BrowserCase.mount>[0], frame) as Effect.Effect<unknown>).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        const pre = el("pre", stylex.attrs(styles.failure))
        pre.textContent = `${c.name} failed to mount\n\n${Cause.pretty(cause)}`
        frame.replaceChildren(pre)
      })
    ),
  )

/**
 * Each color token with the value the stylesheet gives it, read from `:root`,
 * and that value as the browser resolves it (so named colors, `hsl()` and the
 * like are measured too).
 */
const readTokens = (): ReadonlyArray<Token> => {
  const rootStyle = getComputedStyle(document.documentElement)
  const probe = document.createElement("span")
  document.body.append(probe)
  const tokens = tokenRefs(colors as unknown as Readonly<Record<string, unknown>>).map(({ name, ref, property }) => {
    const value = rootStyle.getPropertyValue(property).trim()
    probe.style.color = ""
    probe.style.color = value
    const rgba = probe.style.color === "" ? null : parseColor(getComputedStyle(probe).color)
    return { name, ref, value, rgba }
  })
  probe.remove()
  return tokens
}

const paletteHost = palette ? el("div", {}) : null
if (paletteHost !== null) {
  stage.append(paletteHost)
  const heading = el("h2", stylex.attrs(styles.sectionHeading))
  heading.textContent = "Components"
  stage.append(heading)
}

const cases: ReadonlyArray<AnyCase> = palette
  ? PALETTE_CASES.flatMap((name) => findCase(groups, name) ?? [])
  : selection === null
  ? []
  : selection._tag === "Case"
  ? [selection.case]
  : selection.group.cases

if (!palette && selection === null) {
  const p = el("p", stylex.attrs(styles.empty))
  p.textContent = "No cases yet. Add a *.cases.ts file next to a component."
  stage.append(p)
}

const selected = palette || selection === null
  ? null
  : selection._tag === "Case"
  ? selection.case.name
  : selection.group.component

document.title = palette
  ? "Palette · ade workbench"
  : selected === null
  ? "ade workbench"
  : `${selected} · ade workbench`

Effect.gen(function*() {
  yield* BrowserHost.mountEffect(
    Sidebar,
    {
      groups: groups.map((g) => ({ component: g.component, keys: g.cases.map(caseKey) })),
      selected,
      palette,
      width,
    },
    sidebarHost,
  )
  if (paletteHost !== null) {
    yield* BrowserHost.mountEffect(PalettePage, { tokens: readTokens() }, paletteHost)
  }
  for (const c of cases) {
    yield* mountCase(c, figureFor(c, !palette && cases.length === 1, palette || cases.length > 1))
  }
  return yield* Effect.never
}).pipe(Effect.scoped, Effect.runFork)
