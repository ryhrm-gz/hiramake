import { Context, Layer, Option, Schema, Stream } from "effect";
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
