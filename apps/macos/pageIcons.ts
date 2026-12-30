import { cp } from "node:fs/promises";
import { join } from "node:path";

const here = import.meta.dir;
const files = join(here, "../web/src/components/icon/svg");

/** The icons that a `PageIcon.swift` names, as `folder-plus`. The one of `apps/ios` is read the same way. */
export const iconsNamedIn = (swift: string): ReadonlyArray<string> =>
  Array.from(swift.matchAll(/^ {2}case \w+ = "(.+)"$/gm), ([, name]) => name!);

const pageIcons = async () => iconsNamedIn(await Bun.file(join(here, "Sources/hiramake/Window/PageIcon.swift")).text());

/** Puts the page's own icons that the app shows too into its `Resources`, `folder` as `icon-folder.svg`. */
export const copyPageIcons = async (resources: string) =>
  Promise.all((await pageIcons()).map((name) => cp(join(files, `${name}.svg`), join(resources, `icon-${name}.svg`))));
