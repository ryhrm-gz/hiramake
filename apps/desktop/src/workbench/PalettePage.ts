import { Schema } from "effect";
import { Html } from "effect/ui/html";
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
} from "./palette";
import {
  badgeClass,
  buttonClass,
  codeBlockClass,
  inputClass,
  selectTriggerClass,
} from "../renderer/components/kit/lib/styles";

const statusClass = "inline-flex items-center gap-1.5 text-xs";
const rowClass = "flex flex-wrap items-center gap-2";
const thClass = "py-1 px-1.5 font-medium font-mono text-2xs text-tx-2 text-left whitespace-nowrap";

const RgbaSchema = Schema.Struct({ r: Schema.Number, g: Schema.Number, b: Schema.Number, a: Schema.Number });

const gradeClass = (g: ContrastGrade) =>
  g === "AAA" ? "text-gr-tx" : g === "AA" ? "text-gr-tx" : g === "AA large" ? "text-ye-tx" : "text-re-tx font-semibold";

/** The value as written; a value that is not hex or `rgb()` (`hsl()`, a name, …) also gets the hex it resolves to. */
const describe = (token: Token): string =>
  token.rgba === null || parseColor(token.value) !== null ? token.value : `${token.value} · ${toHex(token.rgba)}`;

/**
 * Every color token with the components' shared styles painted in them, for
 * tuning `theme.css`. Swatches and specimens paint with the live CSS
 * variables, so a change to the tokens shows here on the next reload.
 */
export const PalettePage = Html.component({
  name: "WorkbenchPalette",
  props: Schema.Struct({
    tokens: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        ref: Schema.String,
        value: Schema.String,
        rgba: Schema.NullOr(RgbaSchema),
      }),
    ),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const tokens = h.props.tokens;
    const byName = new Map(tokens.map((t) => [t.name, t]));
    const base: Rgba | undefined = byName.get("--color-bg-2")?.rgba ?? undefined;
    const grounds = tokens.filter(isGround);
    const inks = tokens.filter(isInk);

    const ratioOf = (fg: Token, bg: Token) =>
      fg.rgba === null || bg.rgba === null ? null : contrast(fg.rgba, bg.rgba, base);

    const Ratio = (ratio: number | null) => {
      if (ratio === null) return h.span.class("font-mono text-2xs").children("—");
      const g = grade(ratio);
      return h.span
        .attr("title", g)
        .class("font-mono text-2xs", gradeClass(g))
        .children(`${ratio.toFixed(2)} ${g === "fail" ? "✕" : g}`);
    };

    const Section = (title: string) =>
      h.section.children(
        h.h2.class("mb-3 text-xs font-semibold tracking-[0.06em] uppercase text-tx-2").children(title),
      );

    const surfaces = Section("Surfaces").children(
      h.div.class("grid gap-3 grid-cols-[repeat(auto-fill,minmax(200px,1fr))]").children(
        grounds.map((t) =>
          h.div
            .key(t.name)
            .class("flex flex-col gap-1.5 p-3.5 rounded-lg border border-ui")
            .style({ backgroundColor: t.ref })
            .children(
              h.span.class("font-mono text-2xs text-tx-2").children(t.name),
              h.span.class(statusClass, "text-tx").children("Primary text"),
              h.span.class(statusClass, "text-tx-2").children("Secondary text"),
              h.span.class(statusClass, "text-tx-3").children("Faint text"),
              h.div.class("h-0 border-t border-ui my-1"),
              h.div
                .class(rowClass)
                .children(
                  h.a.attr("href", "#").class("text-bl hover:text-tx").children("link"),
                  h.span.class(badgeClass("running")).children("running"),
                  h.span.class(badgeClass()).children("idle"),
                ),
            ),
        ),
      ),
    );

    const swatches = Section("Tokens").children(
      h.div.class("flex flex-col gap-5").children(
        groupTokens(tokens).map((group) =>
          h.div.key(group.title).children(
            h.h3.class("mb-2 text-xs font-semibold text-tx-2").children(group.title),
            h.div.class("grid gap-2.5 grid-cols-[repeat(auto-fill,minmax(190px,1fr))]").children(
              group.tokens.map((t) =>
                h.div
                  .key(t.name)
                  .attr("title", t.ref)
                  .class("flex flex-col overflow-hidden rounded-md border border-ui bg-bg-2")
                  .children(
                    h.div
                      .class("grid grid-cols-2 h-12")
                      .children(
                        h.div.class("bg-(--chip-color)").style({ "--chip-color": t.ref }),
                        h.div.class("palette-chip-checker").style({ "--chip-color": t.ref }),
                      ),
                    h.div
                      .class("flex flex-col py-1.5 px-2 min-w-0")
                      .children(
                        h.span.class("font-semibold text-xs truncate").children(t.name),
                        h.span.class("font-mono text-2xs text-tx-2 truncate").children(describe(t)),
                      ),
                  ),
              ),
            ),
          ),
        ),
      ),
    );

    const contrastTable = Section("Text contrast").children(
      h.div
        .class("flex flex-wrap gap-4 mb-2 text-xs text-tx-2")
        .children(
          h.span.children("WCAG 2: ", h.span.class("text-gr-tx").children("AAA ≥ 7")),
          h.span.class("text-gr-tx").children("AA ≥ 4.5 (body text)"),
          h.span.class("text-ye-tx").children("AA large ≥ 3 (large text, icons, borders)"),
          h.span.class("text-re-tx font-semibold").children("✕ < 3"),
        ),
      h.div.class("overflow-x-auto").children(
        h.table.class("border-separate border-spacing-1 text-xs").children(
          h.thead.children(
            h.tr.children(
              h.th.class(thClass),
              grounds.map((bg) => h.th.key(bg.name).class(thClass).children(bg.name)),
            ),
          ),
          h.tbody.children(
            inks.map((fg) =>
              h.tr.key(fg.name).children(
                h.th.attr("scope", "row").class(thClass).children(fg.name),
                grounds.map((bg) =>
                  h.td
                    .key(bg.name)
                    .class("min-w-24 py-1.5 px-2 rounded-sm whitespace-nowrap")
                    .style({ color: fg.ref, backgroundColor: bg.ref })
                    .children(h.span.class("font-medium me-2").children("Aa"), Ratio(ratioOf(fg, bg))),
                ),
              ),
            ),
          ),
        ),
      ),
    );

    const pairs = Section("Pairs in use").children(
      h.p
        .class("text-tx-2")
        .children(
          "Text on the tinted backgrounds it is drawn on; translucent backgrounds are measured over ",
          h.code.class("font-mono text-xs text-tx").children("--color-bg-2"),
          ".",
        ),
      h.div.class("grid gap-2 grid-cols-[repeat(auto-fill,minmax(230px,1fr))]").children(
        PAIRS.flatMap((pair) => {
          const fg = byName.get(pair.fg);
          const bg = byName.get(pair.bg);
          if (fg === undefined || bg === undefined) return [];
          return [
            h.div
              .key(pair.label)
              .class("flex items-center justify-between gap-2 py-2 px-2.5 rounded-md bg-bg-2 border border-ui")
              .children(
                h.span
                  .class("py-0.5 px-2 rounded-full text-xs font-semibold whitespace-nowrap")
                  .style({ color: fg.ref, backgroundColor: bg.ref })
                  .children(pair.label),
                h.span
                  .class("flex flex-col items-end text-2xs text-tx-2")
                  .children(Ratio(ratioOf(fg, bg)), h.span.children(`${pair.fg} / ${pair.bg}`)),
              ),
          ];
        }),
      ),
    );

    const Card = (title: string) =>
      h.div
        .class("flex flex-col gap-2.5 p-3.5 rounded-lg bg-bg-2 border border-ui")
        .children(h.h3.class("mb-2 text-xs font-semibold text-tx-2").children(title));

    const tone = (name: string, colors: string, text: string) =>
      h.div.key(name).class("py-2 px-2.5 rounded-md border text-xs", colors).children(text);

    const specimens = Section("Shared styles").children(
      h.div
        .class("grid gap-3 grid-cols-[repeat(auto-fill,minmax(320px,1fr))]")
        .children(
          Card("Buttons").children(
            h.div
              .class(rowClass)
              .children(
                h.button.class(buttonClass("primary")).children("Primary"),
                h.button.class(buttonClass("secondary")).children("Secondary"),
                h.button.class(buttonClass("secondary")).disabled(true).children("Disabled"),
              ),
            h.div
              .class(rowClass)
              .children(
                h.button.class(buttonClass("primary")).children("Allow"),
                h.button.class(buttonClass("secondary")).children("Always allow"),
                h.button.class(buttonClass("danger")).children("Deny"),
              ),
            h.div
              .class(rowClass)
              .children(
                h.button.class(buttonClass("danger")).children("Delete"),
                h.button.class(buttonClass("secondary"), "outline-2 outline-bl outline-offset-1").children("Focused"),
              ),
          ),
          Card("Badges").children(
            h.div
              .class(rowClass)
              .children(
                h.span.class(badgeClass()).children("default"),
                h.span.class(badgeClass("running")).children("running"),
                h.span.class(badgeClass("completed")).children("completed"),
                h.span.class(badgeClass("idle")).children("idle"),
                h.span.class(badgeClass("approval")).children("approval"),
                h.span.class(badgeClass("error")).children("error"),
                h.span.class(badgeClass("subagent")).children("subagent"),
              ),
            h.div
              .class(rowClass)
              .children(
                h.span.class(statusClass, "text-gr").children(h.span.class("rounded-full size-2", "bg-gr"), "success"),
                h.span.class(statusClass, "text-ye").children(h.span.class("rounded-full size-2", "bg-ye"), "warning"),
                h.span.class(statusClass, "text-re").children(h.span.class("rounded-full size-2", "bg-re"), "danger"),
                h.span.class(statusClass, "text-bl").children(h.span.class("rounded-full size-2", "bg-bl"), "accent"),
              ),
          ),
          Card("Inputs").children(
            h.input.attr("placeholder", "Placeholder").class(inputClass()),
            h.input.value("Focused input").class(inputClass(), "outline-2 outline-bl outline-offset-1"),
            h.select.class(selectTriggerClass()).children(h.option.children("Select")),
            h.select.disabled(true).class(selectTriggerClass()).children(h.option.children("Disabled select")),
          ),
          Card("Text & links").children(
            h.p
              .class("text-tx-2")
              .children(
                h.span.class(statusClass, "text-tx").children("Primary"),
                " · ",
                h.span.class(statusClass, "text-tx-2").children("Secondary"),
                " · ",
                h.span.class(statusClass, "text-tx-3").children("Faint"),
              ),
            h.p
              .class("text-tx-2")
              .children(
                h.a.attr("href", "#").class("text-bl hover:text-tx").children("A link"),
                " · ",
                h.a.attr("href", "#").class("text-tx").children("hovered link"),
              ),
            h.pre.class(codeBlockClass()).children("$ bun run workbench\nready on :4210"),
          ),
          Card("Notices").children(
            tone("running", "border-bl bg-bl-bg-2 text-bl-tx", "Running · waiting for the agent"),
            tone("success", "border-gr-ui bg-gr-bg text-gr-tx", "Saved settings"),
            tone("warning", "border-ye-ui bg-ye-bg text-ye-tx", "Approval needed: run `rm -rf dist`"),
            tone("danger", "border-re-ui bg-re-bg text-re-tx", "Failed to start the thread"),
            tone("subagent", "border-pu bg-pu-bg-2 text-pu-tx", "Subagent · Explore"),
            tone("thinking", "border-dashed border-ui text-tx-2", "Thinking…"),
          ),
          Card("Diff").children(
            h.div
              .class("overflow-hidden rounded-md border border-ui bg-bg font-mono text-xs")
              .children(
                h.div
                  .class("grid grid-cols-[36px_1fr]", "bg-bl-bg", "text-bl-tx")
                  .children(
                    h.span.class("px-1.5 text-right text-tx-3"),
                    h.span.class("px-2 whitespace-pre").children("@@ -12,4 +12,4 @@ :root"),
                  ),
                h.div
                  .class("grid grid-cols-[36px_1fr]", "text-tx")
                  .children(
                    h.span.class("px-1.5 text-right text-tx-3").children("12"),
                    h.span.class("px-2 whitespace-pre").children("  --color-bg: #100f0f;"),
                  ),
                h.div
                  .class("grid grid-cols-[36px_1fr]", "bg-re-bg", "text-re-tx")
                  .children(
                    h.span.class("px-1.5 text-right text-tx-3", "bg-re-bg-2").children("13"),
                    h.span
                      .class("px-2 whitespace-pre")
                      .children("- --color-bl: ", h.span.class("rounded-xs", "bg-re-ui").children("#4c82fb"), ";"),
                  ),
                h.div
                  .class("grid grid-cols-[36px_1fr]", "bg-gr-bg", "text-gr-tx")
                  .children(
                    h.span.class("px-1.5 text-right text-tx-3", "bg-gr-bg-2").children("13"),
                    h.span
                      .class("px-2 whitespace-pre")
                      .children("+ --color-bl: ", h.span.class("rounded-xs", "bg-gr-ui").children("#4385be"), ";"),
                  ),
              ),
          ),
        ),
    );

    return h.div
      .class("flex flex-col gap-8 p-5 bg-bg text-tx text-sm border border-ui rounded-md")
      .children(
        h.header
          .class("flex flex-col gap-1")
          .children(
            h.h1.class("text-xl font-semibold").children("Palette"),
            h.p
              .class("text-tx-2")
              .children(
                "Every color in ",
                h.code.class("font-mono text-xs text-tx").children("src/renderer/styles/theme.css"),
                ", painted with the live variables. Edit the file and this page reloads.",
              ),
          ),
        surfaces,
        swatches,
        contrastTable,
        pairs,
        specimens,
      );
  },
});
