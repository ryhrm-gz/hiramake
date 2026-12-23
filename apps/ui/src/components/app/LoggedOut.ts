import { Schema } from "effect";
import { Html } from "effect/ui/html";
import { EmptyState } from "./EmptyState";

/** What a page shows that has no login: opened from a bookmark, or left open while the server restarted. */
export const LoggedOut = Html.component({
  name: "LoggedOut",
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    h.main.class("h-full flex bg-bg").children(
      EmptyState(h, {
        heading: "hiramake に接続していません",
        description:
          "メニューバーの hiramake から「hiramake を開く」を選んでください。サーバーを手動で起動した場合は、起動時に表示された URL を開いてください。",
      }),
    ),
});
