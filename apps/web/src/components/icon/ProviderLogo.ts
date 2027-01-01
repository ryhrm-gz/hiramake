import type { ProviderKind } from "@hiramake/protocol";
import type { Html } from "effect/ui/html";
import antigravityLogo from "@hiramake/design/logos/antigravity.svg";
import claudeLogo from "@hiramake/design/logos/claude.svg";
import grokLogo from "@hiramake/design/logos/grok.svg" with { type: "text" };
import { defineIcon } from "./Icon";

/** The file of each logo that has colors of its own, and the class its `<img>` needs. */
const coloredLogos: Readonly<Record<Exclude<ProviderKind, "grok">, { readonly src: string; readonly class: string }>> =
  {
    claude: { src: claudeLogo, class: "shrink-0" },
    // The official file has a 12.5% margin around the mark and Claude's has none: show only the mark, so both look the same size.
    antigravity: { src: antigravityLogo, class: "shrink-0 [object-view-box:inset(12.5%)]" },
  };

/** Grok's is in one color, that of the text around it. */
const GrokLogo = defineIcon(grokLogo);

interface LogoOptions {
  /** A CSS length. */
  readonly size: string;
  /** For where no name is shown beside it. */
  readonly label?: string | undefined;
}

const ColoredLogo = <M>(h: Html.H<M>, provider: keyof typeof coloredLogos, { size, label }: LogoOptions) =>
  h.img
    .attrs({ src: coloredLogos[provider].src, alt: label ?? "" })
    .class(coloredLogos[provider].class)
    .style({ width: size, height: size });

/** `img`, or `svg` for one in the color of the text: the provider's logo. */
export const ProviderLogo = <M>(h: Html.H<M>, provider: ProviderKind, options: LogoOptions) =>
  provider === "grok" ? GrokLogo(h, options) : ColoredLogo(h, provider, options);
