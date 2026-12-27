import { Context, Layer, Ref } from "effect";

/** The folder of the worktree in the main pane, once there is one. `App` sets it, and its git status is read first. */
export class ShownWorktree extends Context.Service<ShownWorktree, Ref.Ref<string | null>>()(
  "hiramake/web/ShownWorktree",
) {
  static readonly layer = Layer.effect(ShownWorktree, Ref.make<string | null>(null));
}
