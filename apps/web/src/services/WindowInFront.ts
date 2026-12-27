import { Context, Layer, Stream } from "effect";
import { rootAttribute } from "./rootAttribute";

/**
 * Whether the user has the app's window before them, at first and whenever that changes. The app says so on the page's
 * root (`PageWindow.swift`): the page itself has no focus while the composer has the keyboard.
 */
export class WindowInFront extends Context.Service<WindowInFront, Stream.Stream<boolean>>()(
  "hiramake/web/WindowInFront",
) {
  static readonly layer = Layer.sync(WindowInFront, () =>
    rootAttribute("data-in-front", () => document.documentElement.dataset.inFront === "true"),
  );
}
