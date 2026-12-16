import type { Html } from "effect/ui/html"
import codeBracketsSquareSvg from "iconoir/icons/regular/code-brackets-square.svg" with { type: "text" }
import codeBracketsSvg from "iconoir/icons/regular/code-brackets.svg" with { type: "text" }
import lockSvg from "iconoir/icons/regular/lock.svg" with { type: "text" }
import mediaImageSvg from "iconoir/icons/regular/media-image.svg" with { type: "text" }
import pageSvg from "iconoir/icons/regular/page.svg" with { type: "text" }
import settingsSvg from "iconoir/icons/regular/settings.svg" with { type: "text" }
import { languageOf } from "../../parsers/CodeHighlighter"
import { defineIcon } from "./Icon"

const CodeIcon = defineIcon(codeBracketsSquareSvg, { size: 14 })
const DataIcon = defineIcon(codeBracketsSvg, { size: 14 })
const ImageIcon = defineIcon(mediaImageSvg, { size: 14 })
const LockIcon = defineIcon(lockSvg, { size: 14 })
const PageIcon = defineIcon(pageSvg, { size: 14 })
const SettingsIcon = defineIcon(settingsSvg, { size: 14 })

const IMAGE = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|icns|bmp)$/i
const LOCK = /(?:\.lock|-lock\.(?:json|ya?ml))$/i
const DATA = /\.jsonc?$/i
const CONFIG = /\.(?:toml|ya?ml|ini|conf|env)$|^\.[^.]+$/i
const PROSE = /\.(?:md|mdx|markdown|txt)$/i

const iconFor = (name: string) => {
  if (IMAGE.test(name)) return ImageIcon
  if (LOCK.test(name)) return LockIcon
  if (DATA.test(name)) return DataIcon
  if (CONFIG.test(name)) return SettingsIcon
  return !PROSE.test(name) && languageOf(name) !== null ? CodeIcon : PageIcon
}

/** The icon of a file by its name: code, data, settings, an image, a lock file, or a plain page. */
export const FileIcon = <M>(h: Html.H<M>, name: string) => iconFor(name)(h)
