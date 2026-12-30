import type { Html } from "effect/ui/html";
import { type ParsedSvg, parseSvg } from "../../parsers/SvgParser";

const DEFAULT_ICON_SIZE = 16;

export interface IconOptions {
  readonly size?: number | string | undefined;
  readonly label?: string | undefined;
}

export type IconView = <Msg>(
  h: Html.H<Msg>,
  options?: IconOptions | undefined,
) => Html.SvgElement<Msg, never, SVGSVGElement, "svg">;

const draw = <Msg>(
  h: Html.H<Msg>,
  { viewBox, fill, paths }: ParsedSvg,
  options: IconOptions | undefined,
): Html.SvgElement<Msg, never, SVGSVGElement, "svg"> => {
  const size = String(options?.size ?? DEFAULT_ICON_SIZE);
  const base = h.svg
    .class("inline-block shrink-0 align-middle overflow-hidden")
    .attrs({ viewBox, width: size, height: size, fill })
    .children(paths.map((attrs) => h.el("path").attrs(attrs)));
  return options?.label !== undefined && options.label !== ""
    ? base.attrs({ role: "img", "aria-label": options.label })
    : base.attr("aria-hidden", "true");
};

/**
 * Draws an icon's file (`@hiramake/design/icons/*`) inline. Defaults to `size = 16`, and to `aria-hidden="true"` unless
 * a non-empty `label` is provided.
 */
export const Icon: <Msg>(h: Html.H<Msg>, svg: string, options?: IconOptions) => ReturnType<typeof draw<Msg>> = (
  h,
  svg,
  options,
) => draw(h, parseSvg(svg), options);

/** A view of the icon, read once, with its own defaults. */
export const defineIcon = (svg: string, defaults?: IconOptions): IconView => {
  const parsed = parseSvg(svg);
  return (h, options) =>
    draw(h, parsed, { size: options?.size ?? defaults?.size, label: options?.label ?? defaults?.label });
};
