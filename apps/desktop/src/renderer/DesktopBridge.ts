import { Context, Effect, Layer } from "effect"
import type { AdeConfig } from "../preload/api"

/** Platform bridge wrapping Electron preload config and native dialogs. */
export class DesktopBridge extends Context.Service<DesktopBridge, {
  readonly config: AdeConfig
  readonly pickDirectory: Effect.Effect<string | null>
}>()("ade/desktop/DesktopBridge") {
  static readonly layer = (config: AdeConfig) =>
    Layer.succeed(
      DesktopBridge,
      DesktopBridge.of({
        config,
        pickDirectory:
          typeof window !== "undefined" && window.ade
            ? Effect.promise(() => window.ade.pickDirectory())
            : Effect.succeed(null),
      }),
    )
}
