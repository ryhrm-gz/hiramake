import { Stream } from "effect";
import { Mount } from "effect/ui";

/** Reports how large the picture is by itself, in px, once it has loaded. */
export const ReadImageSize = Mount.makeStream("ReadImageSize", {}, (image: HTMLImageElement) =>
  Stream.concat(
    image.complete ? Stream.make(undefined) : Stream.empty,
    Stream.fromEventListener(image, "load"),
  ).pipe(
    Stream.map(() => ({ width: image.naturalWidth, height: image.naturalHeight })),
    // An SVG without a size of its own has none to tell.
    Stream.filter(({ width, height }) => width > 0 && height > 0),
  ),
);
