/** The room a button below the selection takes, with the gap to it. */
const BUTTON_ROOM = 40;

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

const within = (value: number, least: number, most: number) => Math.min(Math.max(value, least), most);

/**
 * Puts the element at the end of what is selected, whose last line is `line`. It has `data-above` where `area` has no
 * room for a button below the line, and `--room` is how far it is from the right edge of that. While the line is not in
 * `seen`, the part of the page that shows it, the element is hidden and stays at the edge.
 */
export const placeAtLine = (
  element: HTMLElement,
  line: Omit<Box, "left">,
  { seen, area }: { readonly seen: Box; readonly area: Pick<Box, "right" | "bottom"> },
): void => {
  const left = within(line.right, seen.left, seen.right);
  const top = within(line.top, seen.top, seen.bottom);
  const { style } = element;
  style.left = `${left}px`;
  style.top = `${top}px`;
  style.height = `${within(line.bottom, seen.top, seen.bottom) - top}px`;
  style.visibility = line.bottom > seen.top && line.top < seen.bottom ? "" : "hidden";
  style.setProperty("--room", `${area.right - left}px`);
  element.toggleAttribute("data-above", line.bottom + BUTTON_ROOM > area.bottom);
};
