import { Effect, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { AppLocale, t } from "../../services/AppLanguage";
import { ArtifactUrl } from "../../services/Artifacts";
import { FollowArtifactHeight } from "./lib/FollowArtifactHeight";
import { ObserveNearViewport } from "./lib/ObserveNearViewport";

/** The least and the most a page gets, in px. One that is higher scrolls in its frame. */
const MIN_HEIGHT = 24;
const MAX_HEIGHT = 4000;
/** How long an off-screen artifact stays mounted before releasing its iframe, so quick scrolls keep interactive state. */
const OFFSCREEN_UNMOUNT_DELAY = "10 seconds";
const MAX_REMEMBERED_HEIGHTS = 200;

/** Remembers measured artifact heights by id so returning to a frame never jumps from the default 160px. */
const rememberedHeights = new Map<string, number>();

const rememberHeight = (id: string, height: number): void => {
  rememberedHeights.delete(id);
  rememberedHeights.set(id, height);
  if (rememberedHeights.size > MAX_REMEMBERED_HEIGHTS) {
    const oldest = rememberedHeights.keys().next().value;
    if (oldest !== undefined) rememberedHeights.delete(oldest);
  }
};

export const ArtifactFrameMessage = UiSchema.TaggedEnum({
  ResizedArtifact: { height: Schema.Finite },
  VisibilityChanged: { visible: Schema.Boolean },
  UnmountedOffscreen: {},
});

/**
 * A page that an agent made, in its reply. It runs scripts, but as one of no site (`sandbox` without
 * `allow-same-origin`): the UI around it has the token, with which one can do whatever the user can. Never let it out of
 * that, and never act on what it says but for its height.
 *
 * Frames that stay scrolled out of view unmount their `<iframe>` after a short grace period while preserving their
 * measured height so long timelines never keep dozens of WebKit sub-documents alive in memory.
 *
 * ```
 * div  ObserveNearViewport
 * └─ iframe (while mounted and once its URL is signed)
 * ```
 */
export const ArtifactFrame = Html.component({
  name: "ArtifactFrame",
  props: Schema.Struct({ id: Schema.String }),
  model: Schema.Struct({
    /** What the page takes, as it says; initialized from the last remembered height for this id when available. */
    height: Schema.NullOr(Schema.Finite),
    /** Whether this frame is currently within the scroll container's viewport margin. */
    near: Schema.Boolean,
    /** Whether the iframe is currently mounted (stays true for a grace period after leaving view). */
    mounted: Schema.Boolean,
  }),
  message: ArtifactFrameMessage,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    url: { query: ArtifactUrl, args: ({ props, model }) => (model.mounted ? { id: props.id } : undefined) },
  },
}).make({
  // In real browsers IntersectionObserver updates visibility immediately; in test hosts without it, render right away.
  init: ($) => {
    const initial = typeof IntersectionObserver !== "function";
    return { height: rememberedHeights.get($.props.id) ?? null, near: initial, mounted: initial };
  },
  subscriptions: ({ model: { near, mounted } }) => [
    !near &&
      mounted &&
      Subscription.make(
        "unmount-offscreen",
        Stream.fromEffect(Effect.as(Effect.sleep(OFFSCREEN_UNMOUNT_DELAY), ArtifactFrameMessage.UnmountedOffscreen())),
      ),
  ],
  update: {
    ResizedArtifact: ($, { height }) => {
      const clamped = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, height));
      rememberHeight($.props.id, clamped);
      return $.evolve({ height: clamped });
    },
    VisibilityChanged: ($, { visible }) =>
      $.model.near === visible ? $.model : $.evolve({ near: visible, ...(visible ? { mounted: true } : {}) }),
    UnmountedOffscreen: ($) => ($.model.near ? $.model : $.evolve({ mounted: false })),
  },
  view: (h, { height, mounted }) => {
    const url = mounted ? AsyncResult.getOrElse(h.queries.url, () => undefined) : undefined;
    return h.div
      .class("my-[0.6em] first:mt-0 last:mb-0")
      .style({ height: `${height ?? 160}px` })
      .onMount(
        ObserveNearViewport({ rootMargin: "300px 0px" }).pipe(
          Mount.map((visible) => ArtifactFrameMessage.VisibilityChanged({ visible })),
        ),
      )
      .children(
        mounted &&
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
