import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AdeClient } from "./AdeClient"
import { ServerHealth } from "./ServerHealth"

const AppMessage = UiSchema.TaggedEnum({})

export const App = Html.component({
  name: "App",
  model: Schema.Struct({}),
  message: AppMessage,
  queries: { health: { query: ServerHealth, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    h.main(
      h.h1("ade"),
      AsyncResult.match(h.queries.health, {
        onInitial: () => h.p("Connecting to the server…"),
        onFailure: () => h.p.attr("role", "alert").children("Server is not reachable. Run `bun run dev`."),
        onSuccess: () => h.p("Server: ok"),
      }),
    ),
}).pipe(
  Component.provide(ServerHealth.layer.pipe(Layer.provide(AdeClient.layer))),
)
