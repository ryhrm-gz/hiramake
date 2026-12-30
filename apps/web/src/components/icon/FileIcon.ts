import type { FileKind } from "@hiramake/protocol/window";
import type { Html } from "effect/ui/html";
import fileCodeSvg from "@hiramake/design/icons/code.svg" with { type: "text" };
import bracesSvg from "@hiramake/design/icons/braces.svg" with { type: "text" };
import lockSvg from "@hiramake/design/icons/lock.svg" with { type: "text" };
import photoSvg from "@hiramake/design/icons/photo.svg" with { type: "text" };
import fileSvg from "@hiramake/design/icons/file.svg" with { type: "text" };
import settingsSvg from "@hiramake/design/icons/settings.svg" with { type: "text" };
import { languageOf } from "../../parsers/CodeHighlighter";
import { defineIcon, type IconView } from "./Icon";

const ICONS: Readonly<Record<FileKind, IconView>> = {
  code: defineIcon(fileCodeSvg, { size: 14 }),
  data: defineIcon(bracesSvg, { size: 14 }),
  image: defineIcon(photoSvg, { size: 14 }),
  lock: defineIcon(lockSvg, { size: 14 }),
  settings: defineIcon(settingsSvg, { size: 14 }),
  text: defineIcon(fileSvg, { size: 14 }),
};

const IMAGE = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|icns|bmp)$/i;
const LOCK = /(?:\.lock|-lock\.(?:json|ya?ml))$/i;
const DATA = /\.jsonc?$/i;
const CONFIG = /\.(?:toml|ya?ml|ini|conf|env)$|^\.[^.]+$/i;
const PROSE = /\.(?:md|mdx|markdown|txt)$/i;

/** What a file is by its name. The app picks the icon of its tab by it (`PaneTabs.swift`). */
export const fileKind = (name: string): FileKind => {
  if (IMAGE.test(name)) return "image";
  if (LOCK.test(name)) return "lock";
  if (DATA.test(name)) return "data";
  if (CONFIG.test(name)) return "settings";
  return !PROSE.test(name) && languageOf(name) !== null ? "code" : "text";
};

/** The icon of a file by its name: code, data, settings, an image, a lock file, or a plain page. */
export const FileIcon = <M>(h: Html.H<M>, name: string) => ICONS[fileKind(name)](h);
