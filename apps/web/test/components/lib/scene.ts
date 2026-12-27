import type { ProviderKind } from "@hiramake/protocol";
import { PanelButtonsAction } from "@hiramake/protocol/window";
import { Effect } from "effect";
import { Component, type Mount, type View } from "effect/ui";
import { CheckboxEvents } from "effect/ui/kit";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Scene } from "effect/ui/testing";
import { SelectMenu, SelectMenuEvents } from "../../../src/components/kit/SelectMenu";
import { TimelineItemView } from "../../../src/components/thread/TimelineItem";
import type { ToolCallItem } from "../../../src/state/Timeline";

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

/** What the App keeps bound for the side panel of each worktree visited. */
export const sidePanelChildren = (...paths: ReadonlyArray<string>) => ({ files: paths, changes: paths, pullRequests: paths });

/** The button at the window's top right, which opens and closes the side panel, is pressed. */
export const togglePanel = PanelButtonsAction.Toggled();

/** A button of the launcher, which the side panel shows while no tab is open in it. */
export const launcherButton = (name: string) => HtmlLocator.role("button", { name });

/** A timeline row with its tool call opened: only then is the call's body drawn. */
export const openedToolCall = (props: {
  readonly item: ToolCallItem;
  readonly provider: ProviderKind;
  readonly cwd: string;
}) => Effect.map(HtmlScene.make(TimelineItemView, { ...props, mentionable: [] }), (s) => s.fire(toolCallFold, "toggle", { open: true }));

export const toolCallFold = Locator.testId("tool-call");

interface SceneOfSelects {
  givenChild(child: typeof SelectMenu, key: string, model: unknown): unknown;
  all(locator: Locator.Locator): ReadonlyArray<Locator.Node>;
}

/** The values a kit select offers, read by opening it for one render. */
export const selectValues = (s: SceneOfSelects, key: string, name: string): ReadonlyArray<string> => {
  s.givenChild(SelectMenu, key, { open: true });
  const values = s
    .all(HtmlLocator.role("option").pipe(Locator.inside(HtmlLocator.role("listbox", { name }))))
    .map((node) => String(node.attrs?.["data-value"]));
  s.givenChild(SelectMenu, key, { open: false });
  return values;
};

/** The value of the option a kit select has selected. */
export const selectedValue = (s: SceneOfSelects, key: string, name: string): string | undefined => {
  s.givenChild(SelectMenu, key, { open: true });
  const selected = s
    .all(HtmlLocator.role("option").pipe(Locator.inside(HtmlLocator.role("listbox", { name }))))
    .find((node) => node.attrs?.["aria-selected"] === "true");
  s.givenChild(SelectMenu, key, { open: false });
  return selected === undefined ? undefined : String(selected.attrs?.["data-value"]);
};

export const pick = (value: string) => SelectMenuEvents.Picked({ value });

export const toggled = (checked: boolean) => CheckboxEvents.Toggled({ checked });
