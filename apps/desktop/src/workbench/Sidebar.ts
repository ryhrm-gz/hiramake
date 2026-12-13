import * as stylex from "@stylexjs/stylex"
import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { colors, fonts } from "../renderer/tokens.stylex"
import { hrefFor, type Target, WIDTHS } from "./registry"

const styles = stylex.create({
  sidebar: {
    height: "100%",
    display: "flex",
    flexDirection: "column",
    backgroundColor: colors.bgSidebar,
    borderRightWidth: 1,
    borderRightStyle: "solid",
    borderRightColor: colors.border,
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.textSecondary,
  },
  header: {
    padding: 12,
    display: "flex",
    flexDirection: "column",
    gap: 10,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: colors.border,
  },
  title: {
    margin: 0,
    fontSize: 13,
    fontWeight: 600,
    letterSpacing: "0.04em",
    textTransform: "uppercase",
    color: colors.textPrimary,
  },
  filter: {
    width: "100%",
    paddingBlock: 6,
    paddingInline: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: colors.border, ":focus": colors.borderFocus },
    outline: "none",
    backgroundColor: colors.bgInput,
    color: colors.textPrimary,
    fontSize: 13,
  },
  widths: {
    display: "flex",
    flexWrap: "wrap",
    gap: 4,
  },
  widthLink: {
    paddingBlock: 2,
    paddingInline: 6,
    borderRadius: 4,
    fontSize: 11,
    fontFamily: fonts.mono,
    textDecoration: "none",
    color: { default: colors.textMuted, ":hover": colors.textPrimary },
    backgroundColor: colors.bgSurface,
  },
  widthLinkActive: {
    color: colors.white,
    backgroundColor: colors.accent,
  },
  nav: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    paddingBlock: 8,
  },
  group: {
    marginBottom: 8,
  },
  groupLink: {
    display: "block",
    paddingBlock: 4,
    paddingInline: 12,
    fontWeight: 600,
    textDecoration: "none",
    color: colors.textPrimary,
    backgroundColor: { default: null, ":hover": colors.bgElevated },
  },
  caseLink: {
    display: "block",
    paddingBlock: 3,
    paddingInlineStart: 24,
    paddingInlineEnd: 12,
    textDecoration: "none",
    color: { default: colors.textSecondary, ":hover": colors.textPrimary },
    backgroundColor: { default: null, ":hover": colors.bgElevated },
  },
  active: {
    color: colors.white,
    backgroundColor: { default: colors.runningBg, ":hover": colors.runningBg },
    boxShadow: `inset 2px 0 0 ${colors.accent}`,
  },
  empty: {
    paddingInline: 12,
    color: colors.textMuted,
  },
  footer: {
    padding: 12,
    fontSize: 11,
    color: colors.textMuted,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: colors.border,
  },
})

const SidebarMessage = UiSchema.TaggedEnum({
  UpdatedFilter: { filter: Schema.String },
})

/** The workbench's case list. Every link is a plain URL, so a reload keeps the selection. */
export const Sidebar = Html.component({
  name: "WorkbenchSidebar",
  props: Schema.Struct({
    groups: Schema.Array(Schema.Struct({ component: Schema.String, keys: Schema.Array(Schema.String) })),
    /** `ThreadPanel/empty` for one case, `ThreadPanel` for all of a component's. */
    selected: Schema.NullOr(Schema.String),
    /** The palette page is showing instead of cases. */
    palette: Schema.Boolean,
    width: Schema.String,
  }),
  model: Schema.Struct({ filter: Schema.String }),
  message: SidebarMessage,
}).make({
  init: () => ({ filter: "" }),
  update: {
    UpdatedFilter: ($, { filter }) => $.evolve({ filter }),
  },
  view: (h, model) => {
    const { groups, selected, palette, width } = h.props
    const needle = model.filter.trim().toLowerCase()
    const visible = groups
      .map((g) => ({
        component: g.component,
        keys: needle === "" || g.component.toLowerCase().includes(needle)
          ? g.keys
          : g.keys.filter((k) => k.toLowerCase().includes(needle)),
      }))
      .filter((g) => g.keys.length > 0)

    return h.aside.attrs(stylex.attrs(styles.sidebar)).children(
      h.header.attrs(stylex.attrs(styles.header)).children(
        h.h1.attrs(stylex.attrs(styles.title)).children("Workbench"),
        h.input
          .attr("type", "search")
          .attr("placeholder", "Filter cases…")
          .attr("aria-label", "Filter cases")
          .attrs(stylex.attrs(styles.filter))
          .value(model.filter)
          .on("input", ({ value }) => SidebarMessage.UpdatedFilter({ filter: value })),
        h.nav.attr("aria-label", "Stage width").attrs(stylex.attrs(styles.widths)).children(
          WIDTHS.map((w) => {
            const target: Target | null = palette
              ? { page: "palette" }
              : selected === null
              ? null
              : selected.includes("/")
              ? { case: selected }
              : { component: selected }
            return h.a
              .key(w)
              .attr("href", target === null ? "?" : hrefFor(target, w))
              .attr("aria-current", w === width ? "true" : undefined)
              .attrs(stylex.attrs(styles.widthLink, w === width && styles.widthLinkActive))
              .children(w === "full" ? "full" : `${w}px`)
          }),
        ),
      ),
      h.nav.attr("aria-label", "Cases").attrs(stylex.attrs(styles.nav)).children(
        h.div.attrs(stylex.attrs(styles.group)).children(
          h.a
            .attr("href", hrefFor({ page: "palette" }, width))
            .attr("title", "Every color token, its contrast, and the shared styles")
            .attr("aria-current", palette ? "page" : undefined)
            .attrs(stylex.attrs(styles.groupLink, palette && styles.active))
            .children("Palette"),
        ),
        visible.length === 0
          ? h.p.attrs(stylex.attrs(styles.empty)).children("No cases match.")
          : visible.map((g) =>
            h.div.key(g.component).attrs(stylex.attrs(styles.group)).children(
              h.a
                .attr("href", hrefFor({ component: g.component }, width))
                .attr("title", `All ${g.component} cases`)
                .attr("aria-current", selected === g.component ? "page" : undefined)
                .attrs(stylex.attrs(styles.groupLink, selected === g.component && styles.active))
                .children(g.component),
              g.keys.map((key) => {
                const name = `${g.component}/${key}`
                return h.a
                  .key(name)
                  .attr("href", hrefFor({ case: name }, width))
                  .attr("aria-current", selected === name ? "page" : undefined)
                  .attrs(stylex.attrs(styles.caseLink, selected === name && styles.active))
                  .children(key)
              }),
            )
          ),
      ),
      h.footer.attrs(stylex.attrs(styles.footer)).children(
        "Cases live in src/renderer/**/*.cases.ts",
      ),
    )
  },
})
