import type { FileContent } from "@hiramake/protocol";

/** What a file is drawn as beside its lines: Markdown laid out, or a picture. */
export type FilePreview =
  | { readonly _tag: "Markdown"; readonly text: string }
  | {
      readonly _tag: "Image";
      /** Data URL when inlined (SVGs and tiny images); null when served directly from `/git/file-raw`. */
      readonly url: string | null;
      /** In bytes. */
      readonly size: number;
      /** Cache-busting token for `/git/file-raw`. */
      readonly version?: string | undefined;
    };

const isMarkdown = (file: string): boolean => /\.(md|mdx|markdown)$/i.test(file);
const isSvg = (file: string): boolean => /\.svg$/i.test(file);

/** How many bytes the data of a `data:…;base64,` URL has. */
const sizeOfDataUrl = (url: string): number => {
  const data = url.slice(url.indexOf(",") + 1);
  return Math.floor((data.length * 3) / 4) - (/=*$/.exec(data)?.[0].length ?? 0);
};

/** What the file can be drawn as; null for one with nothing but lines, or without any of its content. */
export const previewOf = ({
  file,
  content,
  image,
  imageSize,
  imageVersion,
  truncated,
}: FileContent): FilePreview | null => {
  if (image !== null) return { _tag: "Image", url: image, size: sizeOfDataUrl(image) };
  if (imageSize !== undefined) return { _tag: "Image", url: null, size: imageSize, version: imageVersion };
  if (content.trim() === "") return null;
  if (isMarkdown(file)) return { _tag: "Markdown", text: content };
  // Half of a drawing can't be drawn.
  if (isSvg(file) && !truncated) {
    return {
      _tag: "Image",
      url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(content)}`,
      size: new TextEncoder().encode(content).length,
    };
  }
  return null;
};

/** Such as `340 B`, `12 KB` and `1.4 MB`. */
export const fileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};
