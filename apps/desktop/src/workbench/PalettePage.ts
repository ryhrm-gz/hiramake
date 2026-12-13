import * as stylex from "@stylexjs/stylex"
import { Schema } from "effect"
import { Html } from "effect/ui/html"
import { sharedStyles } from "../renderer/sharedStyles"
import { colors, fonts } from "../renderer/tokens.stylex"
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

const CHECKER =
  "linear-gradient(45deg, #808080 25%, transparent 25%, transparent 75%, #808080 75%), linear-gradient(45deg, #808080 25%, #b0b0b0 25%, #b0b0b0 75%, #808080 75%)"

const styles = stylex.create({
  page: {
    display: "flex",
    flexDirection: "column",
    gap: 32,
    padding: 20,
    backgroundColor: colors.bgApp,
    color: colors.textPrimary,
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 1.5,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    borderRadius: 6,
  },
  intro: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
  },
  h1: {
    margin: 0,
    fontSize: 18,
    fontWeight: 600,
  },
  h2: {
    margin: 0,
    marginBottom: 12,
    fontSize: 12,
    fontWeight: 600,
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    color: colors.textSecondary,
  },
  h3: {
    margin: 0,
    marginBottom: 8,
    fontSize: 12,
    fontWeight: 600,
    color: colors.textMuted,
  },
  note: {
    margin: 0,
    color: colors.textSecondary,
  },
  code: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.textPrimary,
  },
  // Surfaces
  surfaces: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
    gap: 12,
  },
  surface: (bg: string) => ({
    display: "flex",
    flexDirection: "column",
    gap: 6,
    padding: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    backgroundColor: bg,
  }),
  surfaceName: {
    fontFamily: fonts.mono,
    fontSize: 11,
    color: colors.textMuted,
  },
  surfaceRule: {
    height: 0,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: colors.border,
    marginBlock: 4,
  },
  // Swatches
  groups: {
    display: "flex",
    flexDirection: "column",
    gap: 20,
  },
  swatches: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))",
    gap: 10,
  },
  swatch: {
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    backgroundColor: colors.bgSurface,
  },
  chips: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    height: 48,
  },
  // Translucent tokens show over the app background and over a checkerboard.
  chipOnApp: (color: string) => ({
    backgroundColor: colors.bgApp,
    backgroundImage: `linear-gradient(${color}, ${color})`,
  }),
  chipOnChecker: (color: string) => ({
    backgroundColor: "#b0b0b0",
    backgroundImage: `linear-gradient(${color}, ${color}), ${CHECKER}`,
    backgroundSize: "100% 100%, 12px 12px, 12px 12px",
    backgroundPosition: "0 0, 0 0, 6px 6px",
  }),
  swatchText: {
    display: "flex",
    flexDirection: "column",
    paddingBlock: 6,
    paddingInline: 8,
    minWidth: 0,
  },
  swatchName: {
    fontWeight: 600,
    fontSize: 12,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  swatchValue: {
    fontFamily: fonts.mono,
    fontSize: 11,
    color: colors.textSecondary,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  // Contrast
  tableWrap: {
    overflowX: "auto",
  },
  table: {
    borderCollapse: "separate",
    borderSpacing: 4,
    fontSize: 12,
  },
  th: {
    paddingBlock: 4,
    paddingInline: 6,
    fontWeight: 500,
    fontFamily: fonts.mono,
    fontSize: 11,
    color: colors.textSecondary,
    textAlign: "left",
    whiteSpace: "nowrap",
  },
  cell: (fg: string, bg: string) => ({
    minWidth: 96,
    paddingBlock: 6,
    paddingInline: 8,
    borderRadius: 4,
    color: fg,
    backgroundColor: bg,
    whiteSpace: "nowrap",
  }),
  sample: {
    fontWeight: 500,
    marginInlineEnd: 8,
  },
  ratio: {
    fontFamily: fonts.mono,
    fontSize: 11,
  },
  gradeAAA: { color: colors.successText },
  gradeAA: { color: colors.successText },
  gradeLarge: { color: colors.warningText },
  gradeFail: { color: colors.dangerText, fontWeight: 600 },
  legend: {
    display: "flex",
    flexWrap: "wrap",
    gap: 16,
    marginBottom: 8,
    fontSize: 12,
    color: colors.textSecondary,
  },
  // Pairs
  pairs: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))",
    gap: 8,
  },
  pair: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingBlock: 8,
    paddingInline: 10,
    borderRadius: 6,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
  },
  pairChip: (fg: string, bg: string) => ({
    paddingBlock: 2,
    paddingInline: 8,
    borderRadius: 999,
    fontSize: 12,
    fontWeight: 600,
    color: fg,
    backgroundColor: bg,
    whiteSpace: "nowrap",
  }),
  pairMeta: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    fontSize: 11,
    color: colors.textMuted,
  },
  // Specimens
  specimens: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
    gap: 12,
  },
  card: {
    display: "flex",
    flexDirection: "column",
    gap: 10,
    padding: 14,
    borderRadius: 8,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
  },
  row: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  link: {
    color: { default: colors.link, ":hover": colors.linkHover },
  },
  linkHover: {
    color: colors.linkHover,
  },
  focusRing: {
    outlineWidth: 2,
    outlineStyle: "solid",
    outlineColor: colors.borderFocus,
    outlineOffset: 1,
  },
  callout: (bg: string, border: string, fg: string) => ({
    paddingBlock: 8,
    paddingInline: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: border,
    backgroundColor: bg,
    color: fg,
    fontSize: 12,
  }),
  diff: {
    margin: 0,
    overflow: "hidden",
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: colors.border,
    backgroundColor: colors.bgInput,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  diffLine: (bg: string, fg: string) => ({
    display: "grid",
    gridTemplateColumns: "36px 1fr",
    backgroundColor: bg,
    color: fg,
  }),
  diffGutter: (bg: string) => ({
    paddingInline: 6,
    textAlign: "right",
    color: colors.textMuted,
    backgroundColor: bg,
  }),
  diffCode: {
    paddingInline: 8,
    whiteSpace: "pre",
  },
  inline: (bg: string) => ({
    backgroundColor: bg,
    borderRadius: 2,
  }),
  status: (color: string) => ({
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    color,
    fontSize: 12,
  }),
  dot: (color: string) => ({
    width: 8,
    height: 8,
    borderRadius: 999,
    backgroundColor: color,
  }),
})

const RgbaSchema = Schema.Struct({ r: Schema.Number, g: Schema.Number, b: Schema.Number, a: Schema.Number })

const gradeStyle = (g: ContrastGrade) =>
  g === "AAA" ? styles.gradeAAA : g === "AA" ? styles.gradeAA : g === "AA large" ? styles.gradeLarge : styles.gradeFail

/** The value as written; a value that is not hex or `rgb()` (`hsl()`, a name, …) also gets the hex it resolves to. */
const describe = (token: Token): string =>
  token.rgba === null || parseColor(token.value) !== null ? token.value : `${token.value} · ${toHex(token.rgba)}`

/**
 * Every color token with the components' shared styles painted in them, for
 * tuning `tokens.stylex.ts`. Swatches and specimens paint with the live CSS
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
    const base: Rgba | undefined = byName.get("bgSurface")?.rgba ?? byName.get("bgApp")?.rgba ?? undefined
    const grounds = tokens.filter(isGround)
    const inks = tokens.filter(isInk)

    const ratioOf = (fg: Token, bg: Token) =>
      fg.rgba === null || bg.rgba === null ? null : contrast(fg.rgba, bg.rgba, base)

    const Ratio = (ratio: number | null) => {
      if (ratio === null) return h.span.attrs(stylex.attrs(styles.ratio)).children("—")
      const g = grade(ratio)
      return h.span
        .attr("title", g)
        .attrs(stylex.attrs(styles.ratio, gradeStyle(g)))
        .children(`${ratio.toFixed(2)} ${g === "fail" ? "✕" : g}`)
    }

    const Section = (title: string) => h.section.children(h.h2.attrs(stylex.attrs(styles.h2)).children(title))

    const surfaces = Section("Surfaces").children(
      h.div.attrs(stylex.attrs(styles.surfaces)).children(
        tokens.filter((t) => t.name.startsWith("bg")).map((t) =>
          h.div.key(t.name).attrs(stylex.attrs(styles.surface(t.ref))).children(
            h.span.attrs(stylex.attrs(styles.surfaceName)).children(t.name),
            h.span.attrs(stylex.attrs(styles.status(ref("textPrimary")))).children("Primary text"),
            h.span.attrs(stylex.attrs(styles.status(ref("textSecondary")))).children("Secondary text"),
            h.span.attrs(stylex.attrs(styles.status(ref("textMuted")))).children("Muted text"),
            h.div.attrs(stylex.attrs(styles.surfaceRule)),
            h.div.attrs(stylex.attrs(styles.row)).children(
              h.a.attr("href", "#").attrs(stylex.attrs(styles.link)).children("link"),
              h.span.attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeRunning)).children("running"),
              h.span.attrs(stylex.attrs(sharedStyles.badge)).children("idle"),
            ),
          )
        ),
      ),
    )

    const swatches = Section("Tokens").children(
      h.div.attrs(stylex.attrs(styles.groups)).children(
        groupTokens(tokens).map((group) =>
          h.div.key(group.title).children(
            h.h3.attrs(stylex.attrs(styles.h3)).children(group.title),
            h.div.attrs(stylex.attrs(styles.swatches)).children(
              group.tokens.map((t) =>
                h.div.key(t.name).attr("title", t.ref).attrs(stylex.attrs(styles.swatch)).children(
                  h.div.attrs(stylex.attrs(styles.chips)).children(
                    h.div.attrs(stylex.attrs(styles.chipOnApp(t.ref))),
                    h.div.attrs(stylex.attrs(styles.chipOnChecker(t.ref))),
                  ),
                  h.div.attrs(stylex.attrs(styles.swatchText)).children(
                    h.span.attrs(stylex.attrs(styles.swatchName)).children(t.name),
                    h.span.attrs(stylex.attrs(styles.swatchValue)).children(describe(t)),
                  ),
                )
              ),
            ),
          )
        ),
      ),
    )

    const contrastTable = Section("Text contrast").children(
      h.div.attrs(stylex.attrs(styles.legend)).children(
        h.span.children("WCAG 2: ", h.span.attrs(stylex.attrs(styles.gradeAAA)).children("AAA ≥ 7")),
        h.span.attrs(stylex.attrs(styles.gradeAA)).children("AA ≥ 4.5 (body text)"),
        h.span.attrs(stylex.attrs(styles.gradeLarge)).children("AA large ≥ 3 (large text, icons, borders)"),
        h.span.attrs(stylex.attrs(styles.gradeFail)).children("✕ < 3"),
      ),
      h.div.attrs(stylex.attrs(styles.tableWrap)).children(
        h.table.attrs(stylex.attrs(styles.table)).children(
          h.thead.children(
            h.tr.children(
              h.th.attrs(stylex.attrs(styles.th)),
              grounds.map((bg) => h.th.key(bg.name).attrs(stylex.attrs(styles.th)).children(bg.name)),
            ),
          ),
          h.tbody.children(
            inks.map((fg) =>
              h.tr.key(fg.name).children(
                h.th.attr("scope", "row").attrs(stylex.attrs(styles.th)).children(fg.name),
                grounds.map((bg) =>
                  h.td.key(bg.name).attrs(stylex.attrs(styles.cell(fg.ref, bg.ref))).children(
                    h.span.attrs(stylex.attrs(styles.sample)).children("Aa"),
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
      h.p.attrs(stylex.attrs(styles.note)).children(
        "Text on the tinted backgrounds it is drawn on; translucent backgrounds are measured over ",
        h.code.attrs(stylex.attrs(styles.code)).children("bgSurface"),
        ".",
      ),
      h.div.attrs(stylex.attrs(styles.pairs)).children(
        PAIRS.flatMap((pair) => {
          const fg = byName.get(pair.fg)
          const bg = byName.get(pair.bg)
          if (fg === undefined || bg === undefined) return []
          return [
            h.div.key(pair.label).attrs(stylex.attrs(styles.pair)).children(
              h.span.attrs(stylex.attrs(styles.pairChip(fg.ref, bg.ref))).children(pair.label),
              h.span.attrs(stylex.attrs(styles.pairMeta)).children(
                Ratio(ratioOf(fg, bg)),
                h.span.children(`${pair.fg} / ${pair.bg}`),
              ),
            ),
          ]
        }),
      ),
    )

    const Card = (title: string) => h.div.attrs(stylex.attrs(styles.card)).children(
      h.h3.attrs(stylex.attrs(styles.h3)).children(title),
    )

    const tone = (name: string, bg: string, border: string, fg: string, text: string) =>
      h.div.key(name).attrs(stylex.attrs(styles.callout(ref(bg), ref(border), ref(fg)))).children(text)

    const specimens = Section("Shared styles").children(
      h.div.attrs(stylex.attrs(styles.specimens)).children(
        Card("Buttons").children(
          h.div.attrs(stylex.attrs(styles.row)).children(
            h.button.attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnPrimary)).children("Primary"),
            h.button.attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnSecondary)).children("Secondary"),
            h.button.attrs(stylex.attrs(sharedStyles.btn)).disabled(true).children("Disabled"),
          ),
          h.div.attrs(stylex.attrs(styles.row)).children(
            h.button.attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnAllow)).children("Allow"),
            h.button.attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnAllowAlways)).children("Always allow"),
            h.button.attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnDeny)).children("Deny"),
          ),
          h.div.attrs(stylex.attrs(styles.row)).children(
            h.button.attrs(stylex.attrs(sharedStyles.btn, sharedStyles.btnDangerGhost)).children("Delete"),
            h.button.attrs(stylex.attrs(sharedStyles.btn, styles.focusRing)).children("Focused"),
          ),
        ),
        Card("Badges").children(
          h.div.attrs(stylex.attrs(styles.row)).children(
            h.span.attrs(stylex.attrs(sharedStyles.badge)).children("default"),
            h.span.attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeRunning)).children("running"),
            h.span.attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeCompleted)).children("completed"),
            h.span.attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeIdle)).children("idle"),
            h.span.attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeApproval)).children("approval"),
            h.span.attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeError)).children("error"),
            h.span.attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeSubagent)).children("subagent"),
            h.span.attrs(stylex.attrs(sharedStyles.badge, sharedStyles.badgeProvider)).children("Claude Code"),
          ),
          h.div.attrs(stylex.attrs(styles.row)).children(
            h.span.attrs(stylex.attrs(styles.status(ref("success")))).children(
              h.span.attrs(stylex.attrs(styles.dot(ref("success")))),
              "success",
            ),
            h.span.attrs(stylex.attrs(styles.status(ref("warning")))).children(
              h.span.attrs(stylex.attrs(styles.dot(ref("warning")))),
              "warning",
            ),
            h.span.attrs(stylex.attrs(styles.status(ref("danger")))).children(
              h.span.attrs(stylex.attrs(styles.dot(ref("danger")))),
              "danger",
            ),
            h.span.attrs(stylex.attrs(styles.status(ref("accent")))).children(
              h.span.attrs(stylex.attrs(styles.dot(ref("accent")))),
              "accent",
            ),
          ),
        ),
        Card("Inputs").children(
          h.input.attr("placeholder", "Placeholder").attrs(stylex.attrs(sharedStyles.input)),
          h.input.value("Focused input").attrs(stylex.attrs(sharedStyles.input, styles.focusRing)),
          h.select.attrs(stylex.attrs(sharedStyles.select)).children(
            h.option.children("Select"),
          ),
          h.select.disabled(true).attrs(stylex.attrs(sharedStyles.select)).children(
            h.option.children("Disabled select"),
          ),
        ),
        Card("Text & links").children(
          h.p.attrs(stylex.attrs(styles.note)).children(
            h.span.attrs(stylex.attrs(styles.status(ref("textPrimary")))).children("Primary"),
            " · ",
            h.span.attrs(stylex.attrs(styles.status(ref("textSecondary")))).children("Secondary"),
            " · ",
            h.span.attrs(stylex.attrs(styles.status(ref("textMuted")))).children("Muted"),
          ),
          h.p.attrs(stylex.attrs(styles.note)).children(
            h.a.attr("href", "#").attrs(stylex.attrs(styles.link)).children("A link"),
            " · ",
            h.a.attr("href", "#").attrs(stylex.attrs(styles.linkHover)).children("hovered link"),
          ),
          h.pre.attrs(stylex.attrs(sharedStyles.codeBlock)).children("$ bun run workbench\nready on :4210"),
        ),
        Card("Notices").children(
          tone("running", "runningBg", "borderFocus", "runningText", "Running · waiting for the agent"),
          tone("success", "successBg", "successBorder", "successText", "Saved settings"),
          tone("warning", "warningBg", "warningBorder", "warningText", "Approval needed: run `rm -rf dist`"),
          tone("danger", "dangerBg", "dangerBorder", "dangerText", "Failed to start the thread"),
          tone("subagent", "subagentBg", "subagentBorder", "subagentText", "Subagent · Explore"),
          tone("thinking", "thinkingBg", "border", "textSecondary", "Thinking…"),
        ),
        Card("Diff").children(
          h.div.attrs(stylex.attrs(styles.diff)).children(
            h.div.attrs(stylex.attrs(styles.diffLine(ref("diffHunkBg"), ref("diffHunkText")))).children(
              h.span.attrs(stylex.attrs(styles.diffGutter("transparent"))),
              h.span.attrs(stylex.attrs(styles.diffCode)).children("@@ -12,4 +12,4 @@ export const colors"),
            ),
            h.div.attrs(stylex.attrs(styles.diffLine("transparent", ref("textPrimary")))).children(
              h.span.attrs(stylex.attrs(styles.diffGutter("transparent"))).children("12"),
              h.span.attrs(stylex.attrs(styles.diffCode)).children('  bgApp: "#0f1115",'),
            ),
            h.div.attrs(stylex.attrs(styles.diffLine(ref("diffDelBg"), ref("diffDelText")))).children(
              h.span.attrs(stylex.attrs(styles.diffGutter(ref("diffDelGutterBg")))).children("13"),
              h.span.attrs(stylex.attrs(styles.diffCode)).children(
                '- accent: "',
                h.span.attrs(stylex.attrs(styles.inline(ref("diffDelInlineBg")))).children("#4c82fb"),
                '",',
              ),
            ),
            h.div.attrs(stylex.attrs(styles.diffLine(ref("diffAddBg"), ref("diffAddText")))).children(
              h.span.attrs(stylex.attrs(styles.diffGutter(ref("diffAddGutterBg")))).children("13"),
              h.span.attrs(stylex.attrs(styles.diffCode)).children(
                '+ accent: "',
                h.span.attrs(stylex.attrs(styles.inline(ref("diffAddInlineBg")))).children("rgb(58, 169, 159)"),
                '",',
              ),
            ),
          ),
        ),
      ),
    )

    return h.div.attrs(stylex.attrs(styles.page)).children(
      h.header.attrs(stylex.attrs(styles.intro)).children(
        h.h1.attrs(stylex.attrs(styles.h1)).children("Palette"),
        h.p.attrs(stylex.attrs(styles.note)).children(
          "Every color in ",
          h.code.attrs(stylex.attrs(styles.code)).children("src/renderer/tokens.stylex.ts"),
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
