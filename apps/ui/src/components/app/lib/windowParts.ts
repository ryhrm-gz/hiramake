import { Effect, Option, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import {
  BranchMenuAction,
  BranchMenuState,
  PanelButtonsAction,
  PanelButtonsState,
  SidebarAction,
  SidebarState,
  SidePanelAction,
  SidePanelState,
  TabBarAction,
  TabBarState,
  type WindowParts,
  WorktreeGitState,
} from "@hiramake/protocol/window";

/*
 * The parts of the window's frame that the app draws (`WindowParts.swift`). A component has one where it would else
 * have drawn it itself, on an element that shows nothing: the app has the part for as long as that element lives,
 * always by the last state, and the mount reports what the user does with it. Outside the app, as in the workbench, there is
 * nothing to see of them.
 */

type PartName = keyof typeof WindowParts;

/** The event in which the app passes an action on, on the page's window (`PageWindow.swift`). */
export const WINDOW_ACTION = "hiramake-window-action";

/** What the app takes from the page. `state` is null once the part is gone. */
const post = (part: PartName, id: string, state: unknown) => {
  const { webkit } = globalThis as {
    readonly webkit?: {
      readonly messageHandlers?: { readonly frame?: { readonly postMessage: (message: string) => void } };
    };
  };
  webkit?.messageHandlers?.frame?.postMessage(JSON.stringify({ part, id, state }));
};

/** Who has each part now. A worktree's tab bar may be there before the last one's is gone, which then leaves it alone. */
const owners = new Map<string, symbol>();

/** Shows a part by each state in `changes`, until it is interrupted, and streams what the user does with it. */
export const showPart = <State, Action = never>(
  part: PartName,
  changes: Stream.Stream<{ readonly state: State }>,
  options: { readonly id?: string; readonly action?: Schema.ConstraintDecoder<Action> } = {},
): Stream.Stream<Action> =>
  Stream.callback<Action>(
    Effect.fnUntraced(function* (queue) {
      const { id = "", action } = options;
      const key = `${part}:${id}`;
      const owner = Symbol(key);
      const decode = action === undefined ? undefined : Schema.decodeUnknownOption(action);
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          owners.set(key, owner);
          const listening = new AbortController();
          const onAction = (event: Event) => {
            const { detail } = event as CustomEvent<{ readonly part: string; readonly action: unknown }>;
            if (decode === undefined || detail.part !== part || owners.get(key) !== owner) return;
            const taken = decode(detail.action);
            if (Option.isSome(taken)) Queue.offerUnsafe(queue, taken.value);
          };
          globalThis.addEventListener(WINDOW_ACTION, onAction, { signal: listening.signal });
          return listening;
        }),
        (listening) =>
          Effect.sync(() => {
            listening.abort();
            if (owners.get(key) !== owner) return;
            owners.delete(key);
            post(part, id, null);
          }),
      );
      yield* Stream.runForEach(changes, ({ state }) => Effect.sync(() => post(part, id, state)));
    }),
  );

export const ShowSidebar = Mount.makeStream(
  "ShowSidebar",
  { args: { state: SidebarState } },
  (_: HTMLElement, _args, changes) => showPart("Sidebar", changes, { action: SidebarAction }),
);

/** One for each worktree, by its path, which stays the same. */
export const ShowWorktreeGit = Mount.makeStream(
  "ShowWorktreeGit",
  { args: { state: WorktreeGitState } },
  (_: HTMLElement, { state }, changes) => showPart("WorktreeGit", changes, { id: state.path }),
);

export const ShowTabBar = Mount.makeStream(
  "ShowTabBar",
  { args: { state: TabBarState } },
  (_: HTMLElement, _args, changes) => showPart("TabBar", changes, { action: TabBarAction }),
);

export const ShowBranchMenu = Mount.makeStream(
  "ShowBranchMenu",
  { args: { state: BranchMenuState } },
  (_: HTMLElement, _args, changes) => showPart("BranchMenu", changes, { action: BranchMenuAction }),
);

export const ShowSidePanel = Mount.makeStream(
  "ShowSidePanel",
  { args: { state: SidePanelState } },
  (_: HTMLElement, _args, changes) => showPart("SidePanel", changes, { action: SidePanelAction }),
);

export const ShowPanelButtons = Mount.makeStream(
  "ShowPanelButtons",
  { args: { state: PanelButtonsState } },
  (_: HTMLElement, _args, changes) => showPart("PanelButtons", changes, { action: PanelButtonsAction }),
);
