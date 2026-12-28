import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { LANGUAGES } from "@hiramake/i18n";
import { Language } from "@hiramake/protocol";
import { hrefFor, type Target, THEMES, WIDTHS } from "./registry";

const activeLinkClass = "bg-cy-bg-2 text-cy-tx inset-shadow-[2px_0_0_var(--color-cy)]";

const SidebarMessage = UiSchema.TaggedEnum({
  UpdatedFilter: { filter: Schema.String },
});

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
    theme: Schema.Literals(THEMES),
    lang: Language,
  }),
  model: Schema.Struct({ filter: Schema.String }),
  message: SidebarMessage,
}).make({
  init: () => ({ filter: "" }),
  update: {
    UpdatedFilter: ($, { filter }) => $.evolve({ filter }),
  },
  view: (h, model) => {
    const { groups, selected, palette, width, theme, lang } = h.props;
    const view = { width, theme, lang };
    const current: Target | null = palette
      ? { page: "palette" }
      : selected === null
        ? null
        : selected.includes("/")
          ? { case: selected }
          : { component: selected };
    const optionLink = (key: string, href: string, active: boolean, label: string) =>
      h.a
        .key(key)
        .attr("href", href)
        .attr("aria-current", active ? "true" : undefined)
        .class(
          "py-0.5 px-1.5 rounded-sm text-2xs font-mono",
          active ? "bg-cy text-bg" : "bg-bg-2 text-tx-2 hover:text-tx",
        )
        .children(label);
    const needle = model.filter.trim().toLowerCase();
    const visible = groups
      .map((g) => ({
        component: g.component,
        keys:
          needle === "" || g.component.toLowerCase().includes(needle)
            ? g.keys
            : g.keys.filter((k) => k.toLowerCase().includes(needle)),
      }))
      .filter((g) => g.keys.length > 0);

    return h.aside.class("h-full flex flex-col bg-bg border-r border-ui text-sm text-tx-2").children(
      h.header.class("p-3 flex flex-col gap-2.5 border-b border-ui").children(
        h.h1.class("text-sm font-semibold tracking-[0.04em] uppercase text-tx").children("Workbench"),
        h.input
          .attr("type", "search")
          .attr("placeholder", "Filter cases…")
          .attr("aria-label", "Filter cases")
          .class("w-full py-1.5 px-2 rounded-md border border-ui outline-none bg-bg text-tx text-sm focus:border-cy")
          .value(model.filter)
          .on("input", ({ value }) => SidebarMessage.UpdatedFilter({ filter: value })),
        h.nav
          .attr("aria-label", "Stage width")
          .class("flex flex-wrap gap-1")
          .children(
            WIDTHS.map((w) =>
              optionLink(
                w,
                current === null ? "?" : hrefFor(current, { ...view, width: w }),
                w === width,
                w === "full" ? "full" : `${w}px`,
              ),
            ),
          ),
        h.nav
          .attr("aria-label", "Theme")
          .class("flex flex-wrap gap-1")
          .children(
            THEMES.map((t) =>
              optionLink(t, current === null ? "?" : hrefFor(current, { ...view, theme: t }), t === theme, t),
            ),
          ),
        h.nav
          .attr("aria-label", "Language")
          .class("flex flex-wrap gap-1")
          .children(
            LANGUAGES.map(({ code, name }) =>
              optionLink(code, current === null ? "?" : hrefFor(current, { ...view, lang: code }), code === lang, name),
            ),
          ),
      ),
      h.nav
        .attr("aria-label", "Cases")
        .class("flex-1 min-h-0 overflow-y-auto py-2")
        .children(
          h.div.class("mb-2").children(
            h.a
              .attr("href", hrefFor({ page: "palette" }, view))
              .attr("title", "Every color token, its contrast, and the shared styles")
              .attr("aria-current", palette ? "page" : undefined)
              .class("block py-1 px-3 font-semibold", palette ? activeLinkClass : "text-tx hover:bg-ui")
              .children("Palette"),
          ),
          visible.length === 0
            ? h.p.class("py-2 px-3 text-tx-2").children("No cases match.")
            : visible.map((g) =>
                h.div
                  .key(g.component)
                  .class("mb-2")
                  .children(
                    h.a
                      .attr("href", hrefFor({ component: g.component }, view))
                      .attr("title", `All ${g.component} cases`)
                      .attr("aria-current", selected === g.component ? "page" : undefined)
                      .class(
                        "block py-1 px-3 font-semibold",
                        selected === g.component ? activeLinkClass : "text-tx hover:bg-ui",
                      )
                      .children(g.component),
                    g.keys.map((key) => {
                      const name = `${g.component}/${key}`;
                      return h.a
                        .key(name)
                        .attr("href", hrefFor({ case: name }, view))
                        .attr("aria-current", selected === name ? "true" : undefined)
                        .class(
                          "block py-0.75 ps-6 pe-3",
                          selected === name ? activeLinkClass : "text-tx-2 hover:text-tx hover:bg-ui",
                        )
                        .children(key);
                    }),
                  ),
              ),
        ),
      h.footer.class("p-3 text-2xs text-tx-2 border-t border-ui").children("Cases live in src/**/*.cases.ts"),
    );
  },
});
