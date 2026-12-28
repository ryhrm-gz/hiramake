import type { ComposerState } from "@hiramake/protocol/window";
import type { Html } from "effect/ui/html";
import { ShowComposer } from "../app/lib/windowParts";
import { composerHeightCss } from "./lib/composerRoom";
import { HoldComposer } from "./lib/HoldComposer";

/**
 * `div`: the room for the composer of the tab `id`, which the app draws (`Composer/` in `apps/macos`), as high as the
 * app says that one is.
 */
export const ComposerRoom = <M>(h: Html.H<M>, id: string, state: ComposerState) =>
  h.div
    // Or something that comes or goes before it would take it away from the app for a moment.
    .key("composer")
    .attr("data-composer", state.variant)
    .style({ height: composerHeightCss(id) })
    .onMount(HoldComposer({ id }))
    .children(h.div.class("hidden").onMount(ShowComposer({ id, state })));
