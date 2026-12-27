import { Schema } from "effect";
import { Html } from "effect/ui/html";
import { CenterState } from "../kit/CenterState";

/** What a page shows that has no login: opened outside the app, or left open while the server restarted. */
export const LoggedOut = Html.component({
  name: "LoggedOut",
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    h.main.class("h-full flex bg-bg").children(
      CenterState(h, {
        heading: "hiramake に接続していません",
        text: "メニューバーの hiramake から「hiramake を開く」を選んでください。",
      }),
    ),
});
