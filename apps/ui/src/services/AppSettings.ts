import { Context, Effect, Layer, Option, Schema, Stream } from "effect";
import { Command } from "effect/ui";
import { defaultSendKey, SendKey } from "../state/SendKey";
import { rootAttribute } from "./rootAttribute";

const decode = Schema.decodeUnknownOption(SendKey);

/** What the app has set on the page's root (`PageSendKey.swift`); the workbench's pages have none. */
const readSendKey = (): SendKey =>
  Option.getOrElse(decode(document.documentElement.dataset.sendKey), () => defaultSendKey);

/** The send key, now and each time the user picks another in the app's settings. */
export class SendKeyChanges extends Context.Service<SendKeyChanges, Stream.Stream<SendKey>>()(
  "hiramake/ui/SendKeyChanges",
) {
  static readonly layer = Layer.sync(SendKeyChanges, () => rootAttribute("data-send-key", readSendKey));
}

/** Has the app open its settings window, or bring it to the front. The app takes this URL in (`LinkTarget.swift`). */
export class OpenSettings extends Command.Service<OpenSettings>()("hiramake/ui/OpenSettings", {}) {
  static readonly layer = this.toLayer(() =>
    Effect.sync(() => {
      window.open("hiramake:settings");
    }),
  );
}
