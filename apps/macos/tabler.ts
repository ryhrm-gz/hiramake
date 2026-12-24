import { join } from "node:path";

const here = import.meta.dir;
const files = join(here, "../ui/node_modules/@tabler/icons/icons");

/** The icons that `TablerIcon.swift` names, as `outline/folder`. */
export const tablerIcons = async () => {
  const swift = await Bun.file(join(here, "Sources/hiramake/Window/TablerIcon.swift")).text();
  return Array.from(swift.matchAll(/^ {2}case \w+ = "(.+)"$/gm), ([, name]) => name!);
};

/**
 * Puts the page's own icons that the sidebar and the composer show into the app's `Resources`, `outline/folder` as
 * `tabler-outline-folder.svg`, with the thinner lines the page draws them with (`DEFAULT_ICON_STROKE_WIDTH`).
 */
export const copyTablerIcons = async (resources: string) =>
  Promise.all(
    (await tablerIcons()).map(async (name) => {
      const svg = await Bun.file(join(files, `${name}.svg`)).text();
      await Bun.write(
        join(resources, `tabler-${name.replace("/", "-")}.svg`),
        svg.replace('stroke-width="2"', 'stroke-width="1.5"'),
      );
    }),
  );
