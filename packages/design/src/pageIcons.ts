import { join } from "node:path";

export const iconsDir = join(import.meta.dir, "../icons");
export const logosDir = join(import.meta.dir, "../logos");
export const appIconsDir = join(import.meta.dir, "../app-icons");

/** The icons that a `PageIcon.swift` names, as `folder-plus`. */
export const iconsNamedIn = (swift: string): ReadonlyArray<string> =>
  Array.from(swift.matchAll(/^ {2}case \w+ = "(.+)"$/gm), ([, name]) => name!);
