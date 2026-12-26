import type { ITheme } from "@xterm/xterm";

const LIGHT_QUERY = "(prefers-color-scheme: light)";

/** Calls `listener` when the window's appearance changes, which the app sets. Returns the function that stops it. */
export const onColorSchemeChange = (listener: () => void): (() => void) => {
  const media = matchMedia(LIGHT_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};

/**
 * Flexoki's terminal theme for the color scheme `node` is drawn in. xterm paints on a canvas and
 * takes no CSS variables, so this reads the palette's values (`styles/theme.css`) when it opens and
 * whenever {@link onColorSchemeChange} reports another scheme.
 */
export const terminalTheme = (node: HTMLElement): ITheme => {
  const styles = getComputedStyle(node);
  const light = styles.colorScheme === "light" || (styles.colorScheme !== "dark" && matchMedia(LIGHT_QUERY).matches);
  const color = (name: string) => styles.getPropertyValue(`--color-${name}`).trim();
  const background = color(light ? "paper" : "black");
  const foreground = color(light ? "black" : "base-200");
  const normal = light ? 600 : 400;
  const bright = light ? 400 : 600;
  return {
    background,
    foreground,
    cursor: foreground,
    cursorAccent: background,
    selectionBackground: color(light ? "base-150" : "base-850"),
    scrollbarSliderBackground: color(light ? "base-300" : "base-700"),
    scrollbarSliderHoverBackground: color(light ? "base-400" : "base-600"),
    scrollbarSliderActiveBackground: color("base-500"),
    black: color("black"),
    red: color(`red-${normal}`),
    green: color(`green-${normal}`),
    yellow: color(`yellow-${normal}`),
    blue: color(`blue-${normal}`),
    magenta: color(`magenta-${normal}`),
    cyan: color(`cyan-${normal}`),
    white: color(light ? "base-600" : "base-500"),
    brightBlack: color(light ? "base-300" : "base-700"),
    brightRed: color(`red-${bright}`),
    brightGreen: color(`green-${bright}`),
    brightYellow: color(`yellow-${bright}`),
    brightBlue: color(`blue-${bright}`),
    brightMagenta: color(`magenta-${bright}`),
    brightCyan: color(`cyan-${bright}`),
    brightWhite: color("base-200"),
  };
};
