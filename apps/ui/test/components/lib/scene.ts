import type { ProviderKind } from "@hiramake/protocol";
import { PanelButtonsAction } from "@hiramake/protocol/window";
import { Effect } from "effect";
import { Component, type View } from "effect/ui";
import { CheckboxEvents, MenuEvents, TabsEvents } from "effect/ui/kit";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { SelectMenu, SelectMenuEvents } from "../../../src/components/kit/SelectMenu";
import { TimelineItemView } from "../../../src/components/thread/TimelineItem";
import type { ToolCallItem } from "../../../src/state/Timeline";

export const nth = (locator: Locator.Locator, index: number): Locator.Locator =>
  Locator.make(`${locator.description}[${index}]`, (root) => {
    const hit = locator.all(root)[index];
    return hit ? [hit] : [];
  });

const findChildNode = (
  node: View.Node<any, any>,
  component: unknown,
  key?: string,
): View.Child<any, any> | undefined => {
  if (node._tag === "Child") {
    if (node.component === component && (key === undefined || node.key === key)) return node;
    if (node.slots !== undefined) {
      for (const slot of Object.values(node.slots)) {
        if (!Array.isArray(slot)) continue;
        for (const child of slot) {
          const hit = findChildNode(child as View.Node<any, any>, component, key);
          if (hit !== undefined) return hit;
        }
      }
    }
    return undefined;
  }
  if (node._tag === "Element") {
    for (const child of node.children) {
      const hit = findChildNode(child, component, key);
      if (hit !== undefined) return hit;
    }
  }
  return undefined;
};

export const childProps = <C>(
  s: { readonly view: View.Node<any, any> },
  component: C,
  key?: string,
): Component.Props<C> => {
  const hit = findChildNode(s.view, component, key);
  if (hit === undefined) {
    throw new Error(`Expected child ${String(key ?? "")} to exist in view`);
  }
  return hit.props as Component.Props<C>;
};

export const hasChild = (s: { readonly view: View.Node<any, any> }, component: unknown, key?: string): boolean =>
  findChildNode(s.view, component, key) !== undefined;

/** What the App keeps bound for the side panel of each worktree visited. */
export const sidePanelChildren = (...paths: ReadonlyArray<string>) => ({ files: paths, changes: paths });

/** The button at the window's top right, which opens and closes the side panel, is pressed. */
export const togglePanel = PanelButtonsAction.Toggled();

/** A button of the launcher, which the side panel shows while no tab is open in it. */
export const launcherButton = (name: string) => HtmlLocator.role("button", { name });

/** A timeline row with its tool call opened: only then is the call's body drawn. */
export const openedToolCall = (props: {
  readonly item: ToolCallItem;
  readonly provider: ProviderKind;
  readonly cwd: string;
}) => Effect.map(HtmlScene.make(TimelineItemView, props), (s) => s.fire(toolCallFold, "toggle", { open: true }));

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

/** A kit select's trigger shows the picked option's label, then its chevron. */
export const showing = (label: string) => new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

export const pick = (value: string) => SelectMenuEvents.Picked({ value });

export const toggled = (checked: boolean) => CheckboxEvents.Toggled({ checked });

export const openMenu = MenuEvents.RequestedOpen({ reason: "trigger-press", triggerId: null });

export const pickItem = (value: string) => MenuEvents.Picked({ value });

export const selectTab = (value: string) => TabsEvents.Selected({ value, activationDirection: "none" });
