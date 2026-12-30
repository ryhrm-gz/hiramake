/** One of the app's icon files (`packages/design/icons`): paths in one color, on a canvas. */
export interface ParsedSvg {
  readonly viewBox: string;
  readonly fill: string;
  /** The attributes of each path. */
  readonly paths: ReadonlyArray<Readonly<Record<string, string>>>;
}

const attrsOf = (tag: string): Partial<Record<string, string>> =>
  Object.fromEntries(Array.from(tag.matchAll(/([\w-]+)="([^"]*)"/g), ([, name, value]) => [name, value]));

export const parseSvg = (source: string): ParsedSvg => {
  const { viewBox, fill } = attrsOf(/<svg\b[^>]*>/.exec(source)?.[0] ?? "");
  const paths = Array.from(source.matchAll(/<path\b[^>]*>/g), ([tag]) => attrsOf(tag) as Record<string, string>);
  if (viewBox === undefined || fill === undefined || paths.length === 0) {
    throw new Error(`Not an icon of the app: ${source}`);
  }
  return { viewBox, fill, paths };
};
