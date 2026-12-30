import { join } from "node:path";

export const themeCssPath = join(import.meta.dir, "../theme.css");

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
