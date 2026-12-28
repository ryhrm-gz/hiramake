import { MenuAction, MenuContent, type MenuItem, type MenuState } from "@hiramake/protocol/window";
import { Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import { showPart, windowActions } from "../../app/lib/windowParts";

/** An item that is there to be picked, with only its label unless told otherwise. */
export const menuItem = (item: Pick<MenuItem, "value" | "label"> & Partial<MenuItem>): MenuItem => ({
  thread: null,
  icon: null,
  picked: false,
  enabled: true,
  ...item,
});

/**
 * Has the app show a menu at the element, which is as large as the button that opened it, for as long as the element is
 * there. Reports what is picked, or that the menu is to close: the user did so in the app, or scrolls away from it. The
 * menu stays where it opened, as the timeline may grow under it.
 */
export const ShowMenu = Mount.makeStream(
  "ShowMenu",
  { args: { id: Schema.String, menu: MenuContent } },
  (element: HTMLElement, { id }, changes) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    const button = { x, y, width, height };
    return Stream.mergeAll(
      [
        windowActions("Menu", id, MenuAction),
        // Not `scroll`, which also comes when the timeline grows.
        Stream.fromEventListener(document, "wheel", { capture: true, passive: true }).pipe(
          Stream.map(() => MenuAction.Closed()),
        ),
        showPart(
          "Menu",
          Stream.map(changes, ({ menu }) => ({ state: { ...menu, button } satisfies MenuState })),
          id,
        ),
      ],
      { concurrency: "unbounded" },
    );
  },
);
