import { ArtifactResized } from "@hiramake/protocol/artifact";
import { Effect, Option, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";

const decode = Schema.decodeUnknownOption(ArtifactResized);

/** Reports how high the page in the frame is, as it tells itself. What any other frame says is not for this one. */
export const FollowArtifactHeight = Mount.makeStream("FollowArtifactHeight", {}, (frame: HTMLIFrameElement) =>
  Stream.callback<number>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const listening = new AbortController();
        const onMessage = ({ source, data }: MessageEvent) => {
          if (source === null || source !== frame.contentWindow) return;
          const resized = decode(data);
          if (Option.isSome(resized)) Queue.offerUnsafe(queue, resized.value.height);
        };
        globalThis.addEventListener("message", onMessage, { signal: listening.signal });
        return listening;
      }),
      (listening) => Effect.sync(() => listening.abort()),
    ),
  ),
);
