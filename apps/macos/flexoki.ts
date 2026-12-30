/**
 * Writes `Sources/hiramake/Flexoki.swift`, the semantic colors of the UI's theme for the app's own windows.
 * `dev.ts` and `build.ts` run it, so a color changes in one place.
 */
import { join } from "node:path";
import { flexokiColors, themeCssPath } from "@hiramake/design";

export const target = join(import.meta.dir, "Sources/hiramake/Flexoki.swift");

export const flexokiSwift = (
  css: string,
): string => `// Written by \`flexoki.ts\` from \`packages/design/theme.css\`, which says what each color is for.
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
  const swift = flexokiSwift(await Bun.file(themeCssPath).text());
  const file = Bun.file(target);
  if (!(await file.exists()) || (await file.text()) !== swift) await Bun.write(file, swift);
};

if (import.meta.main) await writeFlexoki();
