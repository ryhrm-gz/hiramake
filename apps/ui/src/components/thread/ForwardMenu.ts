import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Menu } from "effect/ui/kit";
import type { FoundThread } from "@hiramake/protocol";
import { ForwardTargets } from "../../services/ThreadQueries";
import { providerLabel } from "../../state/WorkspaceState";
import { defineIcon } from "../icon/Icon";
import { LoadingIcon } from "../icon/LoadingIcon";
import { ProviderLogo } from "../icon/ProviderLogo";
import { agoLabel } from "../kit/lib/agoLabel";
import { iconButtonClass, popupMotionClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import { TIMELINE_ID } from "./lib/styles";
import arrowForwardSvg from "../icon/svg/arrow-forward.svg" with { type: "text" };
import plusSvg from "../icon/svg/plus.svg" with { type: "text" };

const ForwardIcon = defineIcon(arrowForwardSvg, { size: 14 });
const NewIcon = defineIcon(plusSvg, { size: 14 });

/** Stands in the menu for a thread that is yet to be started; no thread has it as its id. */
const NEW_THREAD = "new-thread";

const ForwardMenuMessage = UiSchema.TaggedEnum({
  RequestedOpenMenu: {},
  RequestedCloseMenu: {},
  PickedItem: { value: Schema.String },
});

export const ForwardMenuEvents = UiSchema.TaggedEnum({
  /** Null for a new thread. */
  Picked: { to: Schema.NullOr(Schema.String) },
});

/**
 * The button that forwards a reply, and the menu of where to. The threads are read only while it is open.
 *
 * ```
 * Menu
 * ├─ button  forward
 * └─ div  popup
 *    ├─ div  TargetItem (one per thread) | TargetsNotice
 *    ├─ separator
 *    └─ NewThreadItem
 * ```
 */
export const ForwardMenu = Html.component({
  name: "ForwardMenu",
  props: Schema.Struct({
    /** The thread that the reply is from. */
    from: Schema.String,
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ForwardMenuMessage,
  events: ForwardMenuEvents,
  queries: {
    targets: {
      query: ForwardTargets,
      args: ({ props, model }) => (model.open ? { from: props.from } : undefined),
    },
  },
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpenMenu: ($) => $.evolve({ open: true }),
    RequestedCloseMenu: ($) => $.evolve({ open: false }),
    PickedItem: ($, { value }) => $.emit(ForwardMenuEvents.Picked({ to: value === NEW_THREAD ? null : value })),
  },
  view: (h, { open }) => {
    const { targets } = h.queries;
    const { threads, now } = AsyncResult.isSuccess(targets) ? targets.value : { threads: [], now: "" };
    return Menu(h, {
      props: {
        open,
        items: [
          ...threads.map(({ threadId, title }) => ({ value: threadId, label: title })),
          { value: NEW_THREAD, label: "新しいスレッド" },
        ],
        // The app draws the composer over the page, below the timeline.
        side: "top",
        align: "start",
        sideOffset: 4,
        collisionBoundary: { id: TIMELINE_ID },
      },
      onEmit: {
        RequestedOpen: () => ForwardMenuMessage.RequestedOpenMenu(),
        RequestedClose: () => ForwardMenuMessage.RequestedCloseMenu(),
        Picked: ({ value }) => ForwardMenuMessage.PickedItem({ value }),
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Settled: () => undefined,
      },
      view: (menu) =>
        h.span.class("contents").children(
          withTip(h, {
            key: "forward",
            label: "別のスレッドに転送",
            side: "top",
            trigger: menu
              .trigger({ element: h.button })
              .attr("aria-label", "別のスレッドに転送")
              .class(iconButtonClass({ active: open }), "shrink-0 -mr-1.5")
              .children(ForwardIcon(h)),
          }),
          menu.positioner(h.div.class("z-50")).children(
            menu.mounted &&
              menu
                .popup(h.div)
                .class(
                  "flex flex-col w-86 max-w-(--available-width) max-h-[min(360px,var(--available-height))] p-1 border border-ui-2 rounded-xl bg-bg-2 shadow-popup text-sm text-tx outline-none",
                  popupMotionClass,
                )
                .children(
                  threads.length === 0
                    ? TargetsNotice(h, targets)
                    : h.div
                        .key("threads")
                        .class("min-h-0 overflow-y-auto")
                        .children(
                          threads.map((thread) =>
                            menu
                              .item({ element: h.div.key(thread.threadId).class(itemClass), value: thread.threadId })
                              .children(...TargetItem(h, thread, now)),
                          ),
                        ),
                  menu.separator(h.div.key("separator").class("shrink-0 h-px my-1 mx-2 bg-ui")),
                  menu
                    .item({ element: h.div.key(NEW_THREAD).class("shrink-0", itemClass), value: NEW_THREAD })
                    .children(
                      h.span.attr("aria-hidden", "true").class("shrink-0 inline-flex text-tx-2").children(NewIcon(h)),
                      "新しいスレッド",
                    ),
                ),
          ),
        ),
    });
  },
});

const itemClass =
  "flex items-center gap-2 py-1.5 px-2 rounded-lg cursor-pointer select-none outline-none data-highlighted:bg-ui";

/** The provider's logo, the thread's title above where it runs, and at the end whether it is at work or when it last was. */
const TargetItem = <M>(
  h: Html.H<M>,
  { title, provider, project, branch, running, lastReply }: FoundThread,
  now: string,
) => [
  ProviderLogo(h, provider, { size: "14px", label: providerLabel(provider) }),
  h.span.class("flex-1 min-w-0 flex flex-col").children(
    h.span.attr("title", title).class("truncate").children(title),
    h.span
      .class("truncate text-xs text-tx-2")
      .children(branch === null ? project : `${project} · ${branch}`),
  ),
  h.span
    .class("shrink-0 inline-flex items-center gap-1.5 text-xs text-tx-2 tabular-nums")
    .children(
      ...(running
        ? [LoadingIcon(h, { size: 12 }).class("text-bl"), "実行中"]
        : [lastReply !== null && agoLabel(lastReply.at, now)]),
    ),
];

/** `div`: that there is no thread to pick from, or not yet. */
const TargetsNotice = <M>(h: Html.H<M>, targets: AsyncResult.AsyncResult<unknown, unknown>) =>
  h.div
    .key("notice")
    .attr("role", "status")
    .class("py-1.5 px-2 text-tx-2")
    .children(
      AsyncResult.match(targets, {
        onInitial: () => "スレッドを読み込み中…",
        onFailure: () => "スレッドを読み込めませんでした。",
        onSuccess: () => "ほかのスレッドはありません。",
      }),
    );
