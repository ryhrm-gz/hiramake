import { Schema } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { AppLocale, t } from "../../services/AppLanguage";
import { CenterState } from "../kit/CenterState";

/** What a page shows that has no login: opened outside the app, or left open while the server restarted. */
const LoggedOutInner = Html.component({
  name: "LoggedOut",
  model: Schema.Struct({}),
  message: Schema.Never,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const tr = t(h.reads.lang);
    return h.main.class("h-full flex bg-bg").children(
      CenterState(h, {
        heading: tr("app.loggedOutTitle"),
        text: tr("app.loggedOutText"),
      }),
    );
  },
});

export const LoggedOut = LoggedOutInner.pipe(Component.provide([AppLocale]));
