import { cp } from "node:fs/promises";
import { join } from "node:path";
import { iconsDir, iconsNamedIn } from "@hiramake/design";

const here = import.meta.dir;

const pageIcons = async () => iconsNamedIn(await Bun.file(join(here, "Sources/hiramake/Window/PageIcon.swift")).text());

/** Puts the page's own icons that the app shows too into its `Resources`, `folder` as `icon-folder.svg`. */
export const copyPageIcons = async (resources: string) =>
  Promise.all(
    (await pageIcons()).map((name) => cp(join(iconsDir, `${name}.svg`), join(resources, `icon-${name}.svg`))),
  );
