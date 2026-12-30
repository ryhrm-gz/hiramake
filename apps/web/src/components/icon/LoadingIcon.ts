import type { Html } from "effect/ui/html";
import { parseSvg } from "../../parsers/SvgParser";
import loadingSvg from "@hiramake/design/icons/loading.svg" with { type: "text" };

const { viewBox, fill, paths } = parseSvg(loadingSvg);

/** How each part of the "h" moves, in the order of the file: the stem, the shoulder and the leg (`theme.css`). */
const partClasses = [
  "[transform-box:fill-box] motion-safe:animate-loading-stem",
  "[transform-box:fill-box] motion-safe:animate-loading-shoulder",
  "[transform-box:fill-box] motion-safe:animate-loading-leg",
];

/**
 * The "h" of the app's icon, which folds out of a strip and away again for as long as something is under way. It is
 * decorative, so say beside it what that is. The app draws the same one (`LoadingIcon.swift`).
 */
export const LoadingIcon = <M>(h: Html.H<M>, { size }: { readonly size: number }) =>
  h.svg
    .class("inline-block shrink-0 align-middle overflow-hidden")
    .attrs({ viewBox, width: String(size), height: String(size), fill, "aria-hidden": "true" })
    .children(paths.map((attrs, index) => h.el("path").attrs({ ...attrs, class: partClasses[index] })));
