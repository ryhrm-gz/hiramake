import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { hrefFor, OSES, type Target, THEMES, WIDTHS } from "./registry"
import "./Sidebar.css"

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
    os: Schema.Literals(OSES),
    theme: Schema.Literals(THEMES),
  }),
  model: Schema.Struct({ filter: Schema.String }),
  message: SidebarMessage,
}).make({
  init: () => ({ filter: "" }),
  update: {
    UpdatedFilter: ($, { filter }) => $.evolve({ filter }),
  },
  view: (h, model) => {
    const { groups, selected, palette, width, os, theme } = h.props
    const view = { width, os, theme }
    const current: Target | null = palette
      ? { page: "palette" }
      : selected === null
      ? null
      : selected.includes("/")
      ? { case: selected }
      : { component: selected }
    const optionLink = (key: string, href: string, active: boolean, label: string) =>
      h.a
        .key(key)
        .attr("href", href)
        .attr("aria-current", active ? "true" : undefined)
        .class("wb-sidebar-option-link", active && "wb-sidebar-option-link-active")
        .children(label)
    const needle = model.filter.trim().toLowerCase()
    const visible = groups
      .map((g) => ({
        component: g.component,
        keys: needle === "" || g.component.toLowerCase().includes(needle)
          ? g.keys
          : g.keys.filter((k) => k.toLowerCase().includes(needle)),
      }))
      .filter((g) => g.keys.length > 0)

    return h.aside.class("wb-sidebar").children(
      h.header.class("wb-sidebar-header").children(
        h.h1.class("wb-sidebar-title").children("Workbench"),
        h.input
          .attr("type", "search")
          .attr("placeholder", "Filter cases…")
          .attr("aria-label", "Filter cases")
          .class("wb-sidebar-filter")
          .value(model.filter)
          .on("input", ({ value }) => SidebarMessage.UpdatedFilter({ filter: value })),
        h.nav.attr("aria-label", "Stage width").class("wb-sidebar-options").children(
          WIDTHS.map((w) =>
            optionLink(
              w,
              current === null ? "?" : hrefFor(current, { ...view, width: w }),
              w === width,
              w === "full" ? "full" : `${w}px`,
            )
          ),
        ),
        h.nav.attr("aria-label", "Window OS").class("wb-sidebar-options").children(
          OSES.map((o) =>
            optionLink(o, current === null ? "?" : hrefFor(current, { ...view, os: o }), o === os, o)
          ),
        ),
        h.nav.attr("aria-label", "Theme").class("wb-sidebar-options").children(
          THEMES.map((t) =>
            optionLink(t, current === null ? "?" : hrefFor(current, { ...view, theme: t }), t === theme, t)
          ),
        ),
      ),
      h.nav.attr("aria-label", "Cases").class("wb-sidebar-nav").children(
        h.div.class("wb-sidebar-group").children(
          h.a
            .attr("href", hrefFor({ page: "palette" }, view))
            .attr("title", "Every color token, its contrast, and the shared styles")
            .attr("aria-current", palette ? "page" : undefined)
            .class("wb-sidebar-group-link", palette && "wb-sidebar-active")
            .children("Palette"),
        ),
        visible.length === 0
          ? h.p.class("wb-sidebar-empty").children("No cases match.")
          : visible.map((g) =>
            h.div.key(g.component).class("wb-sidebar-group").children(
              h.a
                .attr("href", hrefFor({ component: g.component }, view))
                .attr("title", `All ${g.component} cases`)
                .attr("aria-current", selected === g.component ? "page" : undefined)
                .class("wb-sidebar-group-link", selected === g.component && "wb-sidebar-active")
                .children(g.component),
              g.keys.map((key) => {
                const name = `${g.component}/${key}`
                return h.a
                  .key(name)
                  .attr("href", hrefFor({ case: name }, view))
                  .attr("aria-current", selected === name ? "true" : undefined)
                  .class("wb-sidebar-case-link", selected === name && "wb-sidebar-active")
                  .children(key)
              }),
            )
          ),
      ),
      h.footer.class("wb-sidebar-footer").children(
        "Cases live in src/renderer/**/*.cases.ts",
      ),
    )
  },
})
