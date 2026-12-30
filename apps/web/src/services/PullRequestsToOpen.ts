import { Context, Layer, type Stream } from "effect";
import { WindowBridge } from "@hiramake/protocol/window";
import { takenAttribute } from "./rootAttribute";

/** The worktrees whose pull request the user picks in a notification, by their paths. The app names each as a thread's. */
export class PullRequestsToOpen extends Context.Service<PullRequestsToOpen, Stream.Stream<string>>()(
  "hiramake/web/PullRequestsToOpen",
) {
  static readonly layer = Layer.sync(PullRequestsToOpen, () => takenAttribute(WindowBridge.dataset.openPullRequest));
}
