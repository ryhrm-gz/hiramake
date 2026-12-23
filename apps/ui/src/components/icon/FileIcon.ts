import type { Html } from "effect/ui/html";
import fileCodeSvg from "@tabler/icons/outline/file-code.svg" with { type: "text" };
import bracesSvg from "@tabler/icons/outline/braces.svg" with { type: "text" };
import lockSvg from "@tabler/icons/outline/lock.svg" with { type: "text" };
import photoSvg from "@tabler/icons/outline/photo.svg" with { type: "text" };
import fileSvg from "@tabler/icons/outline/file.svg" with { type: "text" };
import settingsSvg from "@tabler/icons/outline/settings.svg" with { type: "text" };
import { languageOf } from "../../parsers/CodeHighlighter";
import { defineIcon } from "./Icon";

const CodeIcon = defineIcon(fileCodeSvg, { size: 14 });
const DataIcon = defineIcon(bracesSvg, { size: 14 });
const ImageIcon = defineIcon(photoSvg, { size: 14 });
const LockIcon = defineIcon(lockSvg, { size: 14 });
const PageIcon = defineIcon(fileSvg, { size: 14 });
const SettingsIcon = defineIcon(settingsSvg, { size: 14 });

const IMAGE = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|icns|bmp)$/i;
const LOCK = /(?:\.lock|-lock\.(?:json|ya?ml))$/i;
const DATA = /\.jsonc?$/i;
const CONFIG = /\.(?:toml|ya?ml|ini|conf|env)$|^\.[^.]+$/i;
const PROSE = /\.(?:md|mdx|markdown|txt)$/i;

const iconFor = (name: string) => {
  if (IMAGE.test(name)) return ImageIcon;
  if (LOCK.test(name)) return LockIcon;
  if (DATA.test(name)) return DataIcon;
  if (CONFIG.test(name)) return SettingsIcon;
  return !PROSE.test(name) && languageOf(name) !== null ? CodeIcon : PageIcon;
};

/** The icon of a file by its name: code, data, settings, an image, a lock file, or a plain page. */
export const FileIcon = <M>(h: Html.H<M>, name: string) => iconFor(name)(h);
