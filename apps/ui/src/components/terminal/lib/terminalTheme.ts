import type { ITheme } from "@xterm/xterm";

const LIGHT_QUERY = "(prefers-color-scheme: light)";

/**
 * Calls `listener` when the window's appearance changes, which the app sets, or the scheme that the workbench
 * sets on the root element. Returns the function that stops it.
 */
export const onColorSchemeChange = (listener: () => void): (() => void) => {
  const media = matchMedia(LIGHT_QUERY);
  const root = new MutationObserver(listener);
  media.addEventListener("change", listener);
  root.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
  return () => {
    media.removeEventListener("change", listener);
    root.disconnect();
  };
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
