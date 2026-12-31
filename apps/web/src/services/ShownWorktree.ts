import { Context, Effect, Layer, Ref } from "effect";
import { HiramakeClient } from "./HiramakeClient";

const pageClientId = crypto.randomUUID();

/** Identifies this page session to the server, so `/events` disconnects clear its shown worktree. */
export const ClientId = Context.Reference<string>("hiramake/web/ClientId", {
  defaultValue: () => pageClientId,
});

/** The folder of the worktree in the main pane, once there is one. `App` sets it, and its git status is read first. */
export class ShownWorktree extends Context.Service<ShownWorktree, Ref.Ref<string | null>>()(
  "hiramake/web/ShownWorktree",
) {
  static readonly layer = Layer.effect(ShownWorktree, Ref.make<string | null>(null));
}

/** Tells the server which worktree this client shows now, so auto-delete leaves it alone while in view. */
export const ReportShownWorktree = Context.Reference<(path: string | null) => Effect.Effect<void>>(
  "hiramake/web/ReportShownWorktree",
  { defaultValue: () => () => Effect.void },
);

export const ReportShownWorktreeLive = Layer.effect(
  ReportShownWorktree,
  Effect.gen(function* () {
    const client = yield* HiramakeClient;
    const clientId = yield* ClientId;
    return (path) => client.reportShownWorktree({ payload: { clientId, path } }).pipe(Effect.ignore);
  }),
);
