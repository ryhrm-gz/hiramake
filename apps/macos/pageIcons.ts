import { cp } from "node:fs/promises";
import { join } from "node:path";

const here = import.meta.dir;
const files = join(here, "../ui/src/components/icon/svg");

/** The icons that `PageIcon.swift` names, as `folder-plus`. */
export const pageIcons = async () => {
  const swift = await Bun.file(join(here, "Sources/hiramake/Window/PageIcon.swift")).text();
  return Array.from(swift.matchAll(/^ {2}case \w+ = "(.+)"$/gm), ([, name]) => name!);
};

/** Puts the page's own icons that the app shows too into its `Resources`, `folder` as `icon-folder.svg`. */
export const copyPageIcons = async (resources: string) =>
  Promise.all((await pageIcons()).map((name) => cp(join(files, `${name}.svg`), join(resources, `icon-${name}.svg`))));
