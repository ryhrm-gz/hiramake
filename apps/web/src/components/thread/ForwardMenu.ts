import { MenuAction, type MenuContent, type MenuItem } from "@hiramake/protocol/window";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import type { FoundThread } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { ForwardTargets } from "../../services/ThreadQueries";
import { defineIcon } from "../icon/Icon";
import { menuItem, ShowMenu } from "../kit/lib/ShowMenu";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";
import arrowForwardSvg from "../icon/svg/arrow-forward.svg" with { type: "text" };

const ForwardIcon = defineIcon(arrowForwardSvg, { size: 14 });

/** Stands in the menu for a thread that is yet to be started; no thread has it as its id. */
const NEW_THREAD = "new-thread";

const ForwardMenuMessage = UiSchema.TaggedEnum({
  ClickedForward: {},
  Acted: { action: MenuAction },
});

export const ForwardMenuEvents = UiSchema.TaggedEnum({
  /** Null for a new thread. */
  Picked: { to: Schema.NullOr(Schema.String) },
});

/**
 * The button that forwards a reply, and the menu of where to, which the app draws (`PageMenu.swift`). The threads are
 * read only while it is open.
 *
 * ```
 * button forward
 * └─ span (while open)  ShowMenu
 * ```
 */
export const ForwardMenu = Html.component({
  name: "ForwardMenu",
  props: Schema.Struct({
    /** The thread that the reply is from. */
    from: Schema.String,
    /** It is that of a project's lead, which is in no worktree where a new thread could start. */
    ofLead: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ForwardMenuMessage,
  events: ForwardMenuEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: {
    targets: {
      query: ForwardTargets,
      args: ({ props, model }) => (model.open ? { from: props.from } : undefined),
    },
  },
}).make({
  init: () => ({ open: false }),
  update: {
    ClickedForward: ($) => $.evolve({ open: !$.model.open }),
    Acted: ($, { action }) => {
      const closed = $.evolve({ open: false });
      if (action._tag === "Closed") return closed;
      return closed.emit(ForwardMenuEvents.Picked({ to: action.value === NEW_THREAD ? null : action.value }));
    },
  },
  view: (h, { open }) => {
    const lang = h.reads.lang;
    const label = t(lang)("thread.forward");
    return withTip(h, {
      key: "forward",
      label,
      // The app draws the composer over the page, right below the last reply.
      side: "top",
      trigger: Button(h, { onPress: ForwardMenuMessage.ClickedForward() })
        .attrs({ "aria-label": label, "aria-haspopup": "menu", "aria-expanded": open ? "true" : "false" })
        .class("relative", iconButtonClass({ active: open }), "shrink-0 -mr-1.5")
        .children(
          ForwardIcon(h),
          open &&
            h.span
              .class("absolute inset-0 pointer-events-none")
              .onMount(
                ShowMenu({ id: h.id("menu"), menu: targetsMenu(h.queries.targets, h.props.ofLead !== true, lang) }).pipe(
                  Mount.map((action) => ForwardMenuMessage.Acted({ action })),
                ),
              ),
        ),
    });
  },
});

/** A new thread, if one can start, which is in sight however many there are, and then the others. */
const targetsMenu = (
  targets: AsyncResult.AsyncResult<ReadonlyArray<FoundThread>, unknown>,
  canStart: boolean,
  language?: Language,
): MenuContent => ({
  groups: [
    ...(canStart ? [[menuItem({ value: NEW_THREAD, label: t(language)("common.newThread"), icon: "plus" })]] : []),
    threadItems(targets, language),
  ],
  width: 344,
  side: "top",
});

/** The threads, or that there is none to pick from, or not yet. */
const threadItems = (
  targets: AsyncResult.AsyncResult<ReadonlyArray<FoundThread>, unknown>,
  language?: Language,
): ReadonlyArray<MenuItem> => {
  const tr = t(language);
  const notice = (label: string) => [menuItem({ value: "notice", label, enabled: false })];
  return AsyncResult.match(targets, {
    onInitial: () => notice(tr("thread.loadingThreads")),
    onFailure: () => notice(tr("thread.loadThreadsFailed")),
    onSuccess: ({ value: threads }) =>
      threads.length === 0
        ? notice(tr("thread.noOtherThreads"))
        : threads.map((thread) => menuItem({ value: thread.threadId, label: thread.title, thread })),
  });
};
