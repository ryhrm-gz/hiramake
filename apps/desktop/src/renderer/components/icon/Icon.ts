import { Predicate } from "effect"
import type { View } from "effect/ui"
import type { Html } from "effect/ui/html"
import { type ParsedSvg, parseSvg, type SvgChildNode } from "../../parsers/SvgParser"

export const DEFAULT_ICON_SIZE = 16

/** Thinner than the 2 that Tabler's own files carry. */
export const DEFAULT_ICON_STROKE_WIDTH = 1.5

export type IconSource = string | ParsedSvg

export interface IconOptions {
  readonly size?: number | string | undefined
  readonly strokeWidth?: number | string | undefined
  readonly label?: string | undefined
}

export type IconView = <Msg>(
  h: Html.H<Msg>,
  options?: IconOptions | undefined,
) => Html.SvgElement<Msg, never, SVGSVGElement, "svg">

const renderSvgChild = <Msg>(h: Html.H<Msg>, node: SvgChildNode): View.ContainerBuilder<Msg> => {
  let el = h.el(node.tag)
  if (Object.keys(node.attrs).length > 0) {
    el = el.attrs(node.attrs)
  }
  if (node.children.length > 0) {
    el = el.children(node.children.map((child) => renderSvgChild(h, child)))
  }
  return el
}

const mergeOptions = (
  defaults: IconOptions | undefined,
  options: IconOptions | undefined,
): IconOptions | undefined => {
  if (defaults === undefined) return options
  if (options === undefined) return defaults
  return {
    size: options.size ?? defaults.size,
    strokeWidth: options.strokeWidth ?? defaults.strokeWidth,
    label: options.label ?? defaults.label,
  }
}

/**
 * Renders a Tabler (or raw) SVG string/parsed tree as native `effect/ui` SVG elements.
 * Defaults to `size = 16`, `strokeWidth = 1.5` (whatever the SVG's root says) and
 * `aria-hidden="true"` unless a non-empty `label` is provided.
 */
export function Icon<Msg>(
  h: Html.H<Msg>,
  svg: IconSource,
  options?: IconOptions | undefined,
): Html.SvgElement<Msg, never, SVGSVGElement, "svg"> {
  const parsed = Predicate.isString(svg) ? parseSvg(svg) : svg
  const size = String(options?.size ?? DEFAULT_ICON_SIZE)

  const base = h.svg
    .class("inline-block shrink-0 align-middle overflow-hidden")
    .attrs({
      viewBox: parsed.viewBox,
      width: size,
      height: size,
      fill: parsed.fill,
      stroke: parsed.stroke,
      "stroke-width": String(options?.strokeWidth ?? DEFAULT_ICON_STROKE_WIDTH),
      "stroke-linecap": parsed.strokeLinecap,
      "stroke-linejoin": parsed.strokeLinejoin,
    })

  const root = options?.label !== undefined && options.label !== ""
    ? base.attrs({ role: "img", "aria-label": options.label })
    : base.attr("aria-hidden", "true")

  return parsed.children.length > 0
    ? root.children(parsed.children.map((child) => renderSvgChild(h, child)))
    : root
}

/**
 * Pre-parses a Tabler SVG once at module initialization and returns a reusable view helper.
 */
export function defineIcon(svg: IconSource, defaults?: IconOptions | undefined): IconView {
  const parsed = Predicate.isString(svg) ? parseSvg(svg) : svg
  return <Msg>(h: Html.H<Msg>, options?: IconOptions | undefined) =>
    Icon(h, parsed, mergeOptions(defaults, options))
}
