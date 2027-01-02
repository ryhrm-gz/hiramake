import { Context, Layer, Stream } from "effect";
import { WindowBridge } from "@hiramake/protocol/window";
import { dataAttribute, rootAttribute } from "./rootAttribute";

/**
 * Whether the app's window is visible on screen (false only when closed or miniaturized, not merely behind another
 * app). Defaults to true when the host does not set the attribute (e.g. workbench, tests, iOS).
 */
export class WindowVisible extends Context.Service<WindowVisible, Stream.Stream<boolean>>()(
  "hiramake/web/WindowVisible",
) {
  static readonly layer = Layer.sync(WindowVisible, () =>
    rootAttribute(
      dataAttribute(WindowBridge.dataset.windowVisible),
      () => document.documentElement.dataset[WindowBridge.dataset.windowVisible] !== "false",
    ),
  );
}
