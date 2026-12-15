import { Schema } from "effect"
import { Html } from "effect/ui/html"
import { ProviderName } from "../renderer/components/icon/ProviderLogo"
import {
  contrast,
  type ContrastGrade,
  grade,
  groupTokens,
  isGround,
  isInk,
  PAIRS,
  parseColor,
  type Rgba,
  toHex,
  type Token,
} from "./palette"
import "./PalettePage.css"

const RgbaSchema = Schema.Struct({ r: Schema.Number, g: Schema.Number, b: Schema.Number, a: Schema.Number })

const gradeClass = (g: ContrastGrade) =>
  g === "AAA"
    ? "palette-grade-aaa"
    : g === "AA"
    ? "palette-grade-aa"
    : g === "AA large"
    ? "palette-grade-large"
    : "palette-grade-fail"

/** The value as written; a value that is not hex or `rgb()` (`hsl()`, a name, …) also gets the hex it resolves to. */
const describe = (token: Token): string =>
  token.rgba === null || parseColor(token.value) !== null ? token.value : `${token.value} · ${toHex(token.rgba)}`

/**
 * Every color token with the components' shared styles painted in them, for
 * tuning `tokens.css`. Swatches and specimens paint with the live CSS
 * variables, so a change to the tokens shows here on the next reload.
 */
export const PalettePage = Html.component({
  name: "WorkbenchPalette",
  props: Schema.Struct({
    tokens: Schema.Array(Schema.Struct({
      name: Schema.String,
      ref: Schema.String,
      value: Schema.String,
      rgba: Schema.NullOr(RgbaSchema),
    })),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const tokens = h.props.tokens
    const byName = new Map(tokens.map((t) => [t.name, t]))
    const ref = (name: string, fallback = "transparent") => byName.get(name)?.ref ?? fallback
    const base: Rgba | undefined = byName.get("--color-bg-surface")?.rgba ?? byName.get("--color-bg-app")?.rgba ??
      undefined
    const grounds = tokens.filter(isGround)
    const inks = tokens.filter(isInk)

    const ratioOf = (fg: Token, bg: Token) =>
      fg.rgba === null || bg.rgba === null ? null : contrast(fg.rgba, bg.rgba, base)

    const Ratio = (ratio: number | null) => {
      if (ratio === null) return h.span.class("palette-ratio").children("—")
      const g = grade(ratio)
      return h.span
        .attr("title", g)
        .class("palette-ratio", gradeClass(g))
        .children(`${ratio.toFixed(2)} ${g === "fail" ? "✕" : g}`)
    }

    const Section = (title: string) => h.section.children(h.h2.class("palette-h2").children(title))

    const surfaces = Section("Surfaces").children(
      h.div.class("palette-surfaces").children(
        tokens.filter((t) => t.name.startsWith("--color-bg-")).map((t) =>
          h.div.key(t.name).class("palette-surface").style({ backgroundColor: t.ref }).children(
            h.span.class("palette-surface-name").children(t.name),
            h.span.class("palette-status").style({ color: ref("--color-text-primary") }).children("Primary text"),
            h.span.class("palette-status").style({ color: ref("--color-text-secondary") }).children("Secondary text"),
            h.span.class("palette-status").style({ color: ref("--color-text-muted") }).children("Muted text"),
            h.div.class("palette-surface-rule"),
            h.div.class("palette-row").children(
              h.a.attr("href", "#").class("palette-link").children("link"),
              h.span.class("badge", "badge-running").children("running"),
              h.span.class("badge").children("idle"),
            ),
          )
        ),
      ),
    )

    const swatches = Section("Tokens").children(
      h.div.class("palette-groups").children(
        groupTokens(tokens).map((group) =>
          h.div.key(group.title).children(
            h.h3.class("palette-h3").children(group.title),
            h.div.class("palette-swatches").children(
              group.tokens.map((t) =>
                h.div.key(t.name).attr("title", t.ref).class("palette-swatch").children(
                  h.div.class("palette-chips").children(
                    h.div.class("palette-chip-on-app").style({ "--chip-color": t.ref }),
                    h.div.class("palette-chip-on-checker").style({ "--chip-color": t.ref }),
                  ),
                  h.div.class("palette-swatch-text").children(
                    h.span.class("palette-swatch-name").children(t.name),
                    h.span.class("palette-swatch-value").children(describe(t)),
                  ),
                )
              ),
            ),
          )
        ),
      ),
    )

    const contrastTable = Section("Text contrast").children(
      h.div.class("palette-legend").children(
        h.span.children("WCAG 2: ", h.span.class("palette-grade-aaa").children("AAA ≥ 7")),
        h.span.class("palette-grade-aa").children("AA ≥ 4.5 (body text)"),
        h.span.class("palette-grade-large").children("AA large ≥ 3 (large text, icons, borders)"),
        h.span.class("palette-grade-fail").children("✕ < 3"),
      ),
      h.div.class("palette-table-wrap").children(
        h.table.class("palette-table").children(
          h.thead.children(
            h.tr.children(
              h.th.class("palette-th"),
              grounds.map((bg) => h.th.key(bg.name).class("palette-th").children(bg.name)),
            ),
          ),
          h.tbody.children(
            inks.map((fg) =>
              h.tr.key(fg.name).children(
                h.th.attr("scope", "row").class("palette-th").children(fg.name),
                grounds.map((bg) =>
                  h.td.key(bg.name).class("palette-cell").style({ color: fg.ref, backgroundColor: bg.ref }).children(
                    h.span.class("palette-sample").children("Aa"),
                    Ratio(ratioOf(fg, bg)),
                  )
                ),
              )
            ),
          ),
        ),
      ),
    )

    const pairs = Section("Pairs in use").children(
      h.p.class("palette-note").children(
        "Text on the tinted backgrounds it is drawn on; translucent backgrounds are measured over ",
        h.code.class("palette-code").children("--color-bg-surface"),
        ".",
      ),
      h.div.class("palette-pairs").children(
        PAIRS.flatMap((pair) => {
          const fg = byName.get(pair.fg)
          const bg = byName.get(pair.bg)
          if (fg === undefined || bg === undefined) return []
          return [
            h.div.key(pair.label).class("palette-pair").children(
              h.span.class("palette-pair-chip").style({ color: fg.ref, backgroundColor: bg.ref }).children(pair.label),
              h.span.class("palette-pair-meta").children(
                Ratio(ratioOf(fg, bg)),
                h.span.children(`${pair.fg} / ${pair.bg}`),
              ),
            ),
          ]
        }),
      ),
    )

    const Card = (title: string) =>
      h.div.class("palette-card").children(
        h.h3.class("palette-h3").children(title),
      )

    const tone = (name: string, bg: string, border: string, fg: string, text: string) =>
      h.div
        .key(name)
        .class("palette-callout")
        .style({ backgroundColor: ref(bg), borderColor: ref(border), color: ref(fg) })
        .children(text)

    const specimens = Section("Shared styles").children(
      h.div.class("palette-specimens").children(
        Card("Buttons").children(
          h.div.class("palette-row").children(
            h.button.class("btn", "btn-primary").children("Primary"),
            h.button.class("btn", "btn-secondary").children("Secondary"),
            h.button.class("btn").disabled(true).children("Disabled"),
          ),
          h.div.class("palette-row").children(
            h.button.class("btn", "btn-allow").children("Allow"),
            h.button.class("btn", "btn-allow-always").children("Always allow"),
            h.button.class("btn", "btn-deny").children("Deny"),
          ),
          h.div.class("palette-row").children(
            h.button.class("btn", "btn-danger-ghost").children("Delete"),
            h.button.class("btn", "palette-focus-ring").children("Focused"),
          ),
        ),
        Card("Badges").children(
          h.div.class("palette-row").children(
            h.span.class("badge").children("default"),
            h.span.class("badge", "badge-running").children("running"),
            h.span.class("badge", "badge-completed").children("completed"),
            h.span.class("badge", "badge-idle").children("idle"),
            h.span.class("badge", "badge-approval").children("approval"),
            h.span.class("badge", "badge-error").children("error"),
            h.span.class("badge", "badge-subagent").children("subagent"),
            h.span.class("badge", "badge-provider").children(ProviderName(h, "claude")),
          ),
          h.div.class("palette-row").children(
            h.span.class("palette-status").style({ color: ref("--color-success") }).children(
              h.span.class("palette-dot").style({ backgroundColor: ref("--color-success") }),
              "success",
            ),
            h.span.class("palette-status").style({ color: ref("--color-warning") }).children(
              h.span.class("palette-dot").style({ backgroundColor: ref("--color-warning") }),
              "warning",
            ),
            h.span.class("palette-status").style({ color: ref("--color-danger") }).children(
              h.span.class("palette-dot").style({ backgroundColor: ref("--color-danger") }),
              "danger",
            ),
            h.span.class("palette-status").style({ color: ref("--color-accent") }).children(
              h.span.class("palette-dot").style({ backgroundColor: ref("--color-accent") }),
              "accent",
            ),
          ),
        ),
        Card("Inputs").children(
          h.input.attr("placeholder", "Placeholder").class("input"),
          h.input.value("Focused input").class("input", "palette-focus-ring"),
          h.select.class("select").children(
            h.option.children("Select"),
          ),
          h.select.disabled(true).class("select").children(
            h.option.children("Disabled select"),
          ),
        ),
        Card("Text & links").children(
          h.p.class("palette-note").children(
            h.span.class("palette-status").style({ color: ref("--color-text-primary") }).children("Primary"),
            " · ",
            h.span.class("palette-status").style({ color: ref("--color-text-secondary") }).children("Secondary"),
            " · ",
            h.span.class("palette-status").style({ color: ref("--color-text-muted") }).children("Muted"),
          ),
          h.p.class("palette-note").children(
            h.a.attr("href", "#").class("palette-link").children("A link"),
            " · ",
            h.a.attr("href", "#").class("palette-link-hover").children("hovered link"),
          ),
          h.pre.class("code-block").children("$ bun run workbench\nready on :4210"),
        ),
        Card("Notices").children(
          tone("running", "--color-running-bg", "--color-border-focus", "--color-running-text", "Running · waiting for the agent"),
          tone("success", "--color-success-bg", "--color-success-border", "--color-success-text", "Saved settings"),
          tone("warning", "--color-warning-bg", "--color-warning-border", "--color-warning-text", "Approval needed: run `rm -rf dist`"),
          tone("danger", "--color-danger-bg", "--color-danger-border", "--color-danger-text", "Failed to start the thread"),
          tone("subagent", "--color-subagent-bg", "--color-subagent-border", "--color-subagent-text", "Subagent · Explore"),
          tone("thinking", "--color-thinking-bg", "--color-border", "--color-text-secondary", "Thinking…"),
        ),
        Card("Diff").children(
          h.div.class("palette-diff").children(
            h.div.class("palette-diff-line").style({ backgroundColor: ref("--color-diff-hunk-bg"), color: ref("--color-diff-hunk-text") }).children(
              h.span.class("palette-diff-gutter").style({ backgroundColor: "transparent" }),
              h.span.class("palette-diff-code").children("@@ -12,4 +12,4 @@ :root"),
            ),
            h.div.class("palette-diff-line").style({ backgroundColor: "transparent", color: ref("--color-text-primary") }).children(
              h.span.class("palette-diff-gutter").style({ backgroundColor: "transparent" }).children("12"),
              h.span.class("palette-diff-code").children("  --color-bg-app: #0f1115;"),
            ),
            h.div.class("palette-diff-line").style({ backgroundColor: ref("--color-diff-del-bg"), color: ref("--color-diff-del-text") }).children(
              h.span.class("palette-diff-gutter").style({ backgroundColor: ref("--color-diff-del-gutter-bg") }).children("13"),
              h.span.class("palette-diff-code").children(
                "- --color-accent: ",
                h.span.class("palette-inline").style({ backgroundColor: ref("--color-diff-del-inline-bg") }).children("#4c82fb"),
                ";",
              ),
            ),
            h.div.class("palette-diff-line").style({ backgroundColor: ref("--color-diff-add-bg"), color: ref("--color-diff-add-text") }).children(
              h.span.class("palette-diff-gutter").style({ backgroundColor: ref("--color-diff-add-gutter-bg") }).children("13"),
              h.span.class("palette-diff-code").children(
                "+ --color-accent: ",
                h.span.class("palette-inline").style({ backgroundColor: ref("--color-diff-add-inline-bg") }).children("rgb(58, 169, 159)"),
                ";",
              ),
            ),
          ),
        ),
      ),
    )

    return h.div.class("palette-page").children(
      h.header.class("palette-intro").children(
        h.h1.class("palette-h1").children("Palette"),
        h.p.class("palette-note").children(
          "Every color in ",
          h.code.class("palette-code").children("src/renderer/styles/tokens.css"),
          ", painted with the live variables. Edit the file and this page reloads.",
        ),
      ),
      surfaces,
      swatches,
      contrastTable,
      pairs,
      specimens,
    )
  },
})
