import type { ProviderKind } from "@hiramake/protocol";
import type { Html } from "effect/ui/html";
import { providerLabel } from "../../state/WorkspaceState";
import antigravityLogo from "./antigravity.svg";
import claudeLogo from "./claude.svg";

/** Each provider's logo file, and the class its `<img>` needs. */
export const providerLogos: Readonly<Record<ProviderKind, { readonly src: string; readonly class: string }>> = {
  claude: { src: claudeLogo, class: "shrink-0" },
  // The official file has a 12.5% margin around the mark and Claude's has none: show only the mark, so both look the same size.
  antigravity: { src: antigravityLogo, class: "shrink-0 [object-view-box:inset(12.5%)]" },
};

/**
 * `img`: the provider's logo in its brand colors, sized by a CSS length.
 * Pass `label` when no name is shown beside it.
 */
export const ProviderLogo = <M>(
  h: Html.H<M>,
  provider: ProviderKind,
  options: { readonly size: string; readonly label?: string | undefined },
) =>
  h.img
    .attrs({ src: providerLogos[provider].src, alt: options.label ?? "" })
    .class(providerLogos[provider].class)
    .style({ width: options.size, height: options.size });

/** `span`: the logo, sized to the text, and the provider's name. */
export const ProviderName = <M>(h: Html.H<M>, provider: ProviderKind) =>
  h.span
    .class("inline-flex items-center gap-[0.4em] align-top")
    .children(ProviderLogo(h, provider, { size: "1.2em" }), providerLabel(provider));
