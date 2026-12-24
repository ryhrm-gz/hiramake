import { ComposerAction, type ComposerState } from "@hiramake/protocol/window";
import { Effect } from "effect";
import type { Mount, View } from "effect/ui";
import { ShowComposer, WINDOW_ACTION } from "../src/components/app/lib/windowParts";
import { HoldComposer } from "../src/components/thread/lib/HoldComposer";

/** The app passes on what the user does in the composer of the tab `id`. */
export const act = Effect.fnUntraced(function* (id: string, action: ComposerAction) {
  // Until the page listens, and then until it has taken the action in.
  yield* Effect.sleep(5);
  globalThis.dispatchEvent(new CustomEvent(WINDOW_ACTION, { detail: { part: "Composer", id, action } }));
  yield* Effect.sleep(5);
});

/** The user has typed `text`, in the app's first edit unless told otherwise. */
export const typed = (text: string, edit = 1) => ComposerAction.Edited({ text, edit });

const findState = (node: View.Node<any, any>): { readonly id: string; readonly state: ComposerState } | undefined => {
  if (node._tag !== "Element") return undefined;
  if (node.mount?.name === "ShowComposer") return node.mount.args as ReturnType<typeof findState>;
  for (const child of node.children) {
    const hit = findState(child);
    if (hit !== undefined) return hit;
  }
  return undefined;
};

/** What a scene's component has the app show as its composer. */
export const shownComposer = (s: {
  readonly view: View.Node<any, any>;
  expectMount(mount: Mount.Any): unknown;
}): ComposerState => {
  const hit = findState(s.view);
  if (hit === undefined) throw new Error("Expected a composer in the view");
  s.expectMount(HoldComposer({ id: hit.id }));
  s.expectMount(ShowComposer(hit));
  return hit.state;
};
