import type { ProviderKind } from "@hiramake/protocol";
import { PaneAction, type PaneState, type ToolKind } from "@hiramake/protocol/window";
import { Effect } from "effect";
import { Component, type Mount, type View } from "effect/ui";
import { CheckboxEvents, Collapsible, CollapsibleEvents } from "effect/ui/kit";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator, Scene } from "effect/ui/testing";
import { PaneViewNoDeps } from "../../../src/components/app/PaneView";
import { SelectMenu, SelectMenuEvents } from "../../../src/components/kit/SelectMenu";
import { MoveCards } from "../../../src/components/thread/lib/MoveCards";
import { SlideThreads } from "../../../src/components/thread/lib/SlideThreads";
import { ThreadPanelNoDeps } from "../../../src/components/thread/ThreadPanel";
import { TimelineItemView } from "../../../src/components/thread/TimelineItem";
import { sampleProviderCatalog } from "../../../src/fixtures/workspace";
import type { ToolCallItem } from "../../../src/state/Timeline";

/** What the App's `providerModels` are once every agent has answered. */
export const loadedModels = sampleProviderCatalog.map((value) => ({ args: { provider: value.provider }, value }));

export const nth = (locator: Locator.Locator, index: number): Locator.Locator =>
  Locator.make(`${locator.description}[${index}]`, (root) => {
    const hit = locator.all(root)[index];
    return hit ? [hit] : [];
  });

const findChild = (view: View.Node<any, any>, component: Component.Mountable.Any, key?: string) =>
  Scene.children(view, component).find((child) => key === undefined || child.key === key);

export const childProps = <C extends Component.Mountable.Any>(
  s: { readonly view: View.Node<any, any> },
  component: C,
  key?: string,
): Component.Props<C> => {
  const hit = findChild(s.view, component, key);
  if (hit === undefined) {
    throw new Error(`Expected child ${String(key ?? "")} to exist in view`);
  }
  return hit.props as Component.Props<C>;
};

export const hasChild = (
  s: { readonly view: View.Node<any, any> },
  component: Component.Mountable.Any,
  key?: string,
): boolean => findChild(s.view, component, key) !== undefined;

/** What the view gives `mount`, if an element in it has that. */
export const mountArgs = <Args>(node: View.Node<any, any>, mount: (args: Args) => Mount.Any): Args | undefined => {
  if (node._tag !== "Element") return undefined;
  if (node.mount?.name === mount.name) return node.mount.args as Args;
  for (const child of node.children) {
    const hit = mountArgs(child, mount);
    if (hit !== undefined) return hit;
  }
  return undefined;
};

/** What the App keeps bound besides threads and composers: of each worktree visited, and the form of a new project. */
export const worktreeChildren = (...paths: ReadonlyArray<string>) => ({
  files: paths,
  changes: paths,
  pullRequests: paths,
  projectForms: ["0"],
});

/** The key of a pane's view in the App. A worktree's first pane is `pane-0`. */
export const paneKey = (path: string, pane = "pane-0"): string => `pane-view:${path}:${pane}`;

/** What the App has the window show of a pane's tabs. */
export const paneState = (s: { readonly view: View.Node<any, any> }, path: string, pane = "pane-0"): PaneState =>
  childProps(s, PaneViewNoDeps, paneKey(path, pane)).state;

/** The panes on screen, by their ids. */
export const shownPaneIds = (s: { readonly view: View.Node<any, any> }): ReadonlyArray<string> =>
  Scene.children(s.view, PaneViewNoDeps).map((child) => (child.props as Component.Props<typeof PaneViewNoDeps>).id);

/** The keys of a pane's tabs, in their order. */
export const tabKeys = (
  s: { readonly view: View.Node<any, any> },
  path: string,
  pane = "pane-0",
): ReadonlyArray<string> => paneState(s, path, pane).tabs.map(({ key }) => key);

/** Something of the worktree is picked from the "+" of a pane's tabs. */
export const pickTool = (kind: ToolKind) => PaneAction.PickedTool({ kind });

/** A timeline row with its tool call opened: only then is the call's body drawn. */
export const openedToolCall = (props: {
  readonly item: ToolCallItem;
  readonly provider: ProviderKind;
  readonly cwd: string;
}) =>
  Effect.map(HtmlScene.make(TimelineItemView, { ...props, mentionable: [] }), (s) =>
    s.childEmit(Collapsible, pressedFold(true)),
  );

/** The user presses the line of a fold in the timeline, which is the only one in its scene. */
export const pressedFold = (open: boolean) => CollapsibleEvents.Toggled({ open, reason: "trigger-press" });

/** A thread's panel, whose own timeline is shown, with what runs in it all along. */
export const threadPanelScene = (props: Component.Props<typeof ThreadPanelNoDeps>) =>
  Effect.map(HtmlScene.make(ThreadPanelNoDeps, props), (s) =>
    s.expectMount(SlideThreads({ thread: "own:", depth: 0 })).expectMount(MoveCards()),
  );

type SceneOfSelects = Parameters<typeof childProps>[0];

/** The values a select offers. */
export const selectValues = (s: SceneOfSelects, key: string): ReadonlyArray<string> =>
  childProps(s, SelectMenu, key)
    .groups.flat()
    .map(({ value }) => value);

/** The value a select has picked. */
export const selectedValue = (s: SceneOfSelects, key: string): string => childProps(s, SelectMenu, key).value;

export const pick = (value: string) => SelectMenuEvents.Picked({ value });

export const toggled = (checked: boolean) => CheckboxEvents.Toggled({ checked });
