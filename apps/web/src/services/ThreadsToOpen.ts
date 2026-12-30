import { Context, Layer, type Stream } from "effect";
import { WindowBridge } from "@hiramake/protocol/window";
import { takenAttribute } from "./rootAttribute";

/**
 * The threads the user picks in a notification or in the menu bar. The app names each on the page's root
 * (`PageBridge.swift`), where it stays until this is run.
 */
export class ThreadsToOpen extends Context.Service<ThreadsToOpen, Stream.Stream<string>>()(
  "hiramake/web/ThreadsToOpen",
) {
  static readonly layer = Layer.sync(ThreadsToOpen, () => takenAttribute(WindowBridge.dataset.openThread));
}
