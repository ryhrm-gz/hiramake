import "../renderer/styles/global.css"
import "../renderer/styles/tokens.css"
import "../renderer/styles/vendor.css"
import "../renderer/styles/shared.css"
import "./workbench.css"
import { Cause, Effect } from "effect"
import { BrowserHost } from "effect/ui/html"
import { BrowserCase } from "effect/ui/html/testing"
import { collectColorProperties, parseColor, type Token } from "./palette"
import { PalettePage } from "./PalettePage"
import {
  type AnyCase,
  caseKey,
  collectCases,
  findCase,
  hrefFor,
  isPalettePage,
  PALETTE_CASES,
  parseOs,
  parseTheme,
  parseWidth,
  platformOf,
  select,
} from "./registry"
import { Sidebar } from "./Sidebar"

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag)
  if (className !== undefined) node.className = className
  return node
}

const context = import.meta.webpackContext("../renderer", {
  recursive: true,
  regExp: /\.cases\.ts$/,
})
const groups = collectCases(context.keys().map((key) => context(key)))

const search = new URLSearchParams(location.search)
const width = parseWidth(search)
const os = parseOs(search)
const theme = parseTheme(search)
document.documentElement.style.colorScheme = theme
const platform = platformOf(os)
const view = { width, os, theme }
const palette = isPalettePage(search)
const selection = select(groups, search)
const cssWidth = width === "full" ? "100%" : `${width}px`

const root = document.getElementById("root")!
root.className = "wb-layout"
const sidebarHost = el("div", "wb-sidebar-host")
const stage = el("main", "wb-stage")
root.append(sidebarHost, stage)

/** One case in a captioned frame; `fill` stretches it to the stage's height. */
const figureFor = (c: AnyCase, fill: boolean, showLink: boolean): HTMLElement => {
  const figure = el("figure", fill ? "wb-figure wb-figure-fill" : "wb-figure")
  const caption = el("figcaption", "wb-caption")
  if (showLink) {
    const link = el("a", "wb-caption-link")
    link.href = hrefFor({ case: c.name }, view)
    link.textContent = c.name
    caption.append(link)
  } else {
    caption.textContent = c.name
  }
  const frame = el("div", "wb-frame")
  frame.style.width = cssWidth
  frame.style.height = fill ? "100%" : "640px"
  frame.dataset["case"] = c.name
  if (platform !== null) frame.dataset["platform"] = platform
  figure.append(caption, frame)
  stage.append(figure)
  return frame
}

const mountCase = (c: AnyCase, frame: HTMLElement) =>
  (BrowserCase.mount(c as Parameters<typeof BrowserCase.mount>[0], frame) as Effect.Effect<unknown>).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        const pre = el("pre", "wb-failure")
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
  const tokens = collectColorProperties(document.styleSheets).map((property) => {
    const value = rootStyle.getPropertyValue(property).trim()
    probe.style.color = ""
    probe.style.color = value
    const rgba = probe.style.color === "" ? null : parseColor(getComputedStyle(probe).color)
    return { name: property, ref: `var(${property})`, value, rgba }
  })
  probe.remove()
  return tokens
}

const paletteHost = palette ? el("div") : null
if (paletteHost !== null) {
  stage.append(paletteHost)
  const heading = el("h2", "wb-section-heading")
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
  const p = el("p", "wb-empty")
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
      os,
      theme,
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
