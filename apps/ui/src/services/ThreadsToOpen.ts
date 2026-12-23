import { Context, Layer, Stream } from "effect";
import { rootAttribute } from "./rootAttribute";

/** Takes the thread that the app has asked for, so that the page does not open it again when it is loaded anew. */
const takeThread = (): string | null => {
  const { dataset } = document.documentElement;
  const threadId = dataset.openThread ?? null;
  delete dataset.openThread;
  return threadId;
};

/**
 * The threads the user picks in a notification or in the menu bar. The app names each on the page's root
 * (`MainWindow.swift`), where it stays until this is run.
 */
export class ThreadsToOpen extends Context.Service<ThreadsToOpen, Stream.Stream<string>>()(
  "hiramake/ui/ThreadsToOpen",
) {
  static readonly layer = Layer.sync(ThreadsToOpen, () =>
    rootAttribute("data-open-thread", takeThread).pipe(Stream.filter((threadId) => threadId !== null)),
  );
}
