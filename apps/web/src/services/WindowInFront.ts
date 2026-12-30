import { Context, Layer, Stream } from "effect";
import { WindowBridge } from "@hiramake/protocol/window";
import { dataAttribute, rootAttribute } from "./rootAttribute";

/**
 * Whether the user has the app's window before them, at first and whenever that changes. The app says so on the page's
 * root (`PageBridge.swift`): the page itself has no focus while the composer has the keyboard.
 */
export class WindowInFront extends Context.Service<WindowInFront, Stream.Stream<boolean>>()(
  "hiramake/web/WindowInFront",
) {
  static readonly layer = Layer.sync(WindowInFront, () =>
    rootAttribute(
      dataAttribute(WindowBridge.dataset.inFront),
      () => document.documentElement.dataset[WindowBridge.dataset.inFront] === "true",
    ),
  );
}
