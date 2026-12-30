/**
 * Writes `Sources/hiramake/Flexoki.swift`, the semantic colors of the UI's theme for the app's own windows.
 * `dev.ts` and `build.ts` run it, so a color changes in one place.
 */
import { join } from "node:path";

const theme = join(import.meta.dir, "../web/src/styles/theme.css");
export const target = join(import.meta.dir, "Sources/hiramake/Flexoki.swift");

/** `re-bg-2` is `reBg2`. */
const swiftName = (name: string) => name.replace(/-(.)/g, (_, next: string) => next.toUpperCase());

/** A line of Swift for each color that `css` has in a light and a dark variant. */
export const flexokiColors = (css: string): string => {
  const palette = new Map([...css.matchAll(/--color-([\w-]+): #([0-9a-f]{6});/g)].map(([, name, hex]) => [name, hex]));
  const colors = css.matchAll(/--color-([\w-]+): light-dark\(var\(--color-([\w-]+)\), var\(--color-([\w-]+)\)\);/g);
  return Array.from(colors, ([, name, light, dark]) => {
    const [l, d] = [palette.get(light), palette.get(dark)];
    if (l === undefined || d === undefined) throw new Error(`--color-${name} is not of the palette`);
    return `  static let ${swiftName(name!)} = color(light: 0x${l}, dark: 0x${d})`;
  }).join("\n");
};

export const flexokiSwift = (
  css: string,
): string => `// Written by \`flexoki.ts\` from \`apps/web/src/styles/theme.css\`, which says what each color is for.
import SwiftUI

enum Flexoki {
${flexokiColors(css)}

  private static func color(light: Int, dark: Int) -> Color {
    Color(
      nsColor: NSColor(name: nil) { appearance in
        let isDark = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        let rgb = isDark ? dark : light
        let part = { (shift: Int) in CGFloat(rgb >> shift & 0xff) / 255 }
        return NSColor(srgbRed: part(16), green: part(8), blue: part(0), alpha: 1)
      })
  }
}
`;

/** Leaves the file alone when nothing changed, so that Swift does not build it again. */
export const writeFlexoki = async (): Promise<void> => {
  const swift = flexokiSwift(await Bun.file(theme).text());
  const file = Bun.file(target);
  if (!(await file.exists()) || (await file.text()) !== swift) await Bun.write(file, swift);
};

if (import.meta.main) await writeFlexoki();
