import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { AppLocale, t } from "../../services/AppLanguage";
import { ArtifactUrl } from "../../services/Artifacts";
import { FollowArtifactHeight } from "./lib/FollowArtifactHeight";

/** The least and the most a page gets, in px. One that is higher scrolls in its frame. */
const MIN_HEIGHT = 24;
const MAX_HEIGHT = 4000;

export const ArtifactFrameMessage = UiSchema.TaggedEnum({
  ResizedArtifact: { height: Schema.Finite },
});

/**
 * A page that an agent made, in its reply. It runs scripts, but as one of no site (`sandbox` without
 * `allow-same-origin`): the UI around it has the token, with which one can do whatever the user can. Never let it out of
 * that, and never act on what it says but for its height.
 *
 * ```
 * div
 * └─ iframe (once its URL is signed)
 * ```
 */
export const ArtifactFrame = Html.component({
  name: "ArtifactFrame",
  props: Schema.Struct({ id: Schema.String }),
  model: Schema.Struct({
    /** What the page takes, as it says; it has not said so yet at first. */
    height: Schema.NullOr(Schema.Finite),
  }),
  message: ArtifactFrameMessage,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    url: { query: ArtifactUrl, args: ({ props }) => ({ id: props.id }) },
  },
}).make({
  init: () => ({ height: null }),
  update: {
    ResizedArtifact: ($, { height }) => $.evolve({ height: Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, height)) }),
  },
  view: (h, { height }) => {
    const url = AsyncResult.getOrElse(h.queries.url, () => undefined);
    return h.div
      .class("my-[0.6em] first:mt-0 last:mb-0")
      .style({ height: `${height ?? 160}px` })
      .children(
        url !== undefined &&
          h.iframe
            .attrs({ src: url, sandbox: "allow-scripts", title: t(h.reads.lang)("artifact.frameTitle") })
            .class("block size-full border-0")
            .onMount(
              FollowArtifactHeight().pipe(Mount.map((height) => ArtifactFrameMessage.ResizedArtifact({ height }))),
            ),
      );
  },
});
