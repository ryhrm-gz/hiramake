/**
 * Writes what the app has of the page's look: its colors (`App/Kit/Flexoki.swift`), and the icons and logos
 * (`App/Assets.xcassets`). Run it with `bun run assets` after a change of any, or of the icons that `PageIcon.swift`
 * names. Xcode builds the app without Bun, so what it writes is in the repository, and `test/assets.test.ts` fails while
 * that is out of date.
 */
import { mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { flexokiColors } from "../macos/flexoki";
import { iconsNamedIn } from "../macos/pageIcons";

const here = import.meta.dir;
const web = join(here, "../web/src");

const flexokiSwift = (
  css: string,
): string => `// Written by \`assets.ts\` from \`apps/web/src/styles/theme.css\`, which says what each color is for.
import SwiftUI

/// SwiftUI asks for a color on whatever thread it draws on, so none of this is the main actor's.
nonisolated enum Flexoki {
${flexokiColors(css)}

  private static func color(light: Int, dark: Int) -> Color {
    Color(
      uiColor: UIColor { @Sendable traits in
        let rgb = traits.userInterfaceStyle == .dark ? dark : light
        let part = { (shift: Int) in CGFloat(rgb >> shift & 0xff) / 255 }
        return UIColor(red: part(16), green: part(8), blue: part(0), alpha: 1)
      })
  }
}
`;

const json = (value: object): string =>
  `${JSON.stringify({ ...value, info: { author: "xcode", version: 1 } }, null, 2)}\n`;

const imageSet = (filename: string, properties: object): string =>
  json({ images: [{ filename, idiom: "universal" }], properties });

/** The ground of the launch screen, before any code of the app runs. */
const launchColor = (css: string): string => {
  const [, light, dark] = /static let bg = color\(light: 0x(\w+), dark: 0x(\w+)\)/.exec(flexokiColors(css))!;
  const color = (hex: string) => ({
    "color-space": "srgb",
    components: {
      red: `0x${hex.slice(0, 2)}`,
      green: `0x${hex.slice(2, 4)}`,
      blue: `0x${hex.slice(4)}`,
      alpha: "1.000",
    },
  });
  return json({
    colors: [
      { idiom: "universal", color: color(light!) },
      { idiom: "universal", color: color(dark!), appearances: [{ appearance: "luminosity", value: "dark" }] },
    ],
  });
};

/** By their paths in `App`. */
export const generatedFiles = async (): Promise<ReadonlyMap<string, string | Uint8Array>> => {
  const css = await Bun.file(join(web, "styles/theme.css")).text();
  const icons = iconsNamedIn(await Bun.file(join(here, "App/Kit/PageIcon.swift")).text());
  const files = new Map<string, string | Uint8Array>([
    ["Kit/Flexoki.swift", flexokiSwift(css)],
    ["Assets.xcassets/Contents.json", json({})],
    ["Assets.xcassets/Launch.colorset/Contents.json", launchColor(css)],
  ]);
  for (const name of icons) {
    const folder = `Assets.xcassets/icon-${name}.imageset`;
    files.set(`${folder}/${name}.svg`, await Bun.file(join(web, `components/icon/svg/${name}.svg`)).text());
    files.set(
      `${folder}/Contents.json`,
      imageSet(`${name}.svg`, { "preserves-vector-representation": true, "template-rendering-intent": "template" }),
    );
  }
  const logos = {
    "claude.svg": join(web, "components/icon/claude.svg"),
    "antigravity.png": join(here, "../macos/Resources/antigravity.png"),
  };
  for (const [filename, path] of Object.entries(logos)) {
    const folder = `Assets.xcassets/${filename.split(".")[0]}.imageset`;
    files.set(`${folder}/${filename}`, await Bun.file(path).bytes());
    files.set(
      `${folder}/Contents.json`,
      imageSet(filename, { "preserves-vector-representation": true, "template-rendering-intent": "original" }),
    );
  }
  return files;
};

if (import.meta.main) {
  const files = await generatedFiles();
  // An icon that is no longer named goes too.
  await rm(join(here, "App/Assets.xcassets"), { recursive: true, force: true });
  for (const [path, content] of files) {
    const target = join(here, "App", path);
    await mkdir(dirname(target), { recursive: true });
    await Bun.write(target, content);
  }
}
