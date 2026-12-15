import type { ProviderKind } from "@ade/protocol"
import type { Html } from "effect/ui/html"
import { providerLabel } from "../../state/WorkspaceState"
import antigravityLogo from "./antigravity.svg"
import claudeLogo from "./claude.svg"
import "./ProviderLogo.css"

const providerLogos: Readonly<Record<ProviderKind, string>> = {
  claude: claudeLogo,
  antigravity: antigravityLogo,
}

/**
 * `img.provider-logo`: the provider's logo in its brand colors, sized by a CSS length.
 * Pass `label` when no name is shown beside it.
 */
export const ProviderLogo = <M>(
  h: Html.H<M>,
  provider: ProviderKind,
  options: { readonly size: string; readonly label?: string | undefined },
) =>
  h.img
    .attrs({ src: providerLogos[provider], alt: options.label ?? "" })
    .class("provider-logo", `provider-logo-${provider}`)
    .style({ width: options.size, height: options.size })

/** `span.provider-name`: the logo, sized to the text, and the provider's name. */
export const ProviderName = <M>(h: Html.H<M>, provider: ProviderKind) =>
  h.span.class("provider-name").children(
    ProviderLogo(h, provider, { size: "1.2em" }),
    providerLabel(provider),
  )
