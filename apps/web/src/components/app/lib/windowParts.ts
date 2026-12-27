import { Effect, Option, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import {
  ComposerState,
  GitButtonAction,
  GitButtonState,
  type PagePlace,
  PanelButtonsAction,
  PanelButtonsState,
  SidebarAction,
  SidebarState,
  SidePanelAction,
  SidePanelState,
  TabBarAction,
  TabBarState,
  type WindowActions,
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

interface MessageHandler {
  readonly postMessage: (message: unknown) => void;
}

/** What the app takes from the page (`PageWindow.swift`). Outside the app there is none. */
const handlers = () =>
  (
    globalThis as {
      readonly webkit?: {
        readonly messageHandlers?: {
          readonly frame?: MessageHandler;
          readonly keyboard?: MessageHandler;
          readonly pane?: MessageHandler;
        };
      };
    }
  ).webkit?.messageHandlers;

/** `state` is null once the part is gone. */
const post = (part: PartName, id: string, state: unknown) =>
  handlers()?.frame?.postMessage(JSON.stringify({ part, id, state }));

/** Has the app give the page the keyboard, for what a script focuses in it: until then the composer may have it. */
export const takeKeyboard = () => handlers()?.keyboard?.postMessage(null);

/**
 * Tells the app each time the user goes on in the side panel or beside it, by a press, by the keyboard or by typing: a
 * shortcut is for the pane they are in. Told anew each time, as the app also knows of what they do in its own parts.
 */
export const tellPane = (panel: Pick<Node, "contains">): Stream.Stream<never> =>
  Stream.callback<never>(() =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const listening = new AbortController();
        const tell = (event: Event) =>
          handlers()?.pane?.postMessage(panel.contains(event.target as Node | null) ? "panel" : "main");
        // Without a text box that has the keyboard, a key goes to the page as a whole, which says nothing. Nor does the
        // ⌘ of a shortcut.
        const tellTyping = (event: Event) => {
          const { key, metaKey, ctrlKey, target } = event as KeyboardEvent;
          if (key.length === 1 && !metaKey && !ctrlKey && panel.contains(target as Node | null)) tell(event);
        };
        const options = { capture: true, signal: listening.signal };
        globalThis.addEventListener("pointerdown", tell, options);
        globalThis.addEventListener("focusin", tell, options);
        globalThis.addEventListener("keydown", tellTyping, options);
        return listening;
      }),
      (listening) => Effect.sync(() => listening.abort()),
    ),
  );

/** What the user does with a part, as the app tells it. `id` is which one, of a part there are many of. */
export const windowActions = <Action>(
  part: keyof typeof WindowActions,
  id: string,
  action: Schema.ConstraintDecoder<Action>,
): Stream.Stream<Action> => {
  const decode = Schema.decodeUnknownOption(action);
  return Stream.callback<Action>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const listening = new AbortController();
        const onAction = (event: Event) => {
          const { detail } = event as CustomEvent<{
            readonly part: string;
            readonly id: string;
            readonly action: unknown;
          }>;
          if (detail.part !== part || detail.id !== id) return;
          const taken = decode(detail.action);
          if (Option.isSome(taken)) Queue.offerUnsafe(queue, taken.value);
        };
        globalThis.addEventListener(WINDOW_ACTION, onAction, { signal: listening.signal });
        return listening;
      }),
      (listening) => Effect.sync(() => listening.abort()),
    ),
  );
};

/** Who has each part now. A worktree's tab bar may be there before the last one's is gone, which then leaves it alone. */
const owners = new Map<string, symbol>();

/** Shows a part by each state in `changes`, until it is interrupted. */
export const showPart = <State>(
  part: PartName,
  changes: Stream.Stream<{ readonly state: State }>,
  id: string,
): Stream.Stream<never> => showOwned(part, changes, id, Symbol(part));

const showOwned = <State>(
  part: PartName,
  changes: Stream.Stream<{ readonly state: State }>,
  id: string,
  owner: symbol,
): Stream.Stream<never> => {
  const key = `${part}:${id}`;
  return Stream.unwrap(
    Effect.acquireRelease(
      Effect.sync(() => void owners.set(key, owner)),
      () =>
        Effect.sync(() => {
          if (owners.get(key) !== owner) return;
          owners.delete(key);
          post(part, id, null);
        }),
    ).pipe(
      Effect.as(
        changes.pipe(
          Stream.mapEffect(({ state }) => Effect.sync(() => post(part, id, state))),
          Stream.drain,
        ),
      ),
    ),
  );
};

/** As `showPart`, and streams what the user does with the part while no other has taken it over. */
export const showActivePart = <State, Action>(
  part: PartName & keyof typeof WindowActions,
  changes: Stream.Stream<{ readonly state: State }>,
  action: Schema.ConstraintDecoder<Action>,
): Stream.Stream<Action> => {
  const owner = Symbol(part);
  return Stream.merge(
    windowActions(part, "", action).pipe(Stream.filter(() => owners.get(`${part}:`) === owner)),
    showOwned(part, changes, "", owner),
  );
};

/** Where the element is, now and whenever that changes. Looked at in each frame, as the timeline slides when it grows. */
export const placeChanges = (element: HTMLElement): Stream.Stream<PagePlace> =>
  Stream.callback<PagePlace>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        let nextFrame = 0;
        let last: DOMRect | undefined;
        const report = () => {
          nextFrame = requestAnimationFrame(report);
          const place = element.getBoundingClientRect();
          const { x, y, width, height } = place;
          if (last?.x === x && last.y === y && last.width === width && last.height === height) return;
          last = place;
          Queue.offerUnsafe(queue, { x, y, width, height });
        };
        report();
        return () => cancelAnimationFrame(nextFrame);
      }),
      (stop) => Effect.sync(stop),
    ),
  );

export const ShowSidebar = Mount.makeStream(
  "ShowSidebar",
  { args: { state: SidebarState } },
  (_: HTMLElement, _args, changes) => showActivePart("Sidebar", changes, SidebarAction),
);

/** One for each worktree, by its path, which stays the same. */
export const ShowWorktreeGit = Mount.makeStream(
  "ShowWorktreeGit",
  { args: { state: WorktreeGitState } },
  (_: HTMLElement, { state }, changes) => showPart("WorktreeGit", changes, state.path),
);

export const ShowTabBar = Mount.makeStream(
  "ShowTabBar",
  { args: { state: TabBarState } },
  (_: HTMLElement, _args, changes) => showActivePart("TabBar", changes, TabBarAction),
);

export const ShowGitButton = Mount.makeStream(
  "ShowGitButton",
  { args: { state: GitButtonState } },
  (_: HTMLElement, _args, changes) => showActivePart("GitButton", changes, GitButtonAction),
);

/** On an element right in the one that holds the panel. */
export const ShowSidePanel = Mount.makeStream(
  "ShowSidePanel",
  { args: { state: SidePanelState } },
  (element: HTMLElement, _args, changes) =>
    Stream.merge(showActivePart("SidePanel", changes, SidePanelAction), tellPane(element.parentElement!)),
);

export const ShowPanelButtons = Mount.makeStream(
  "ShowPanelButtons",
  { args: { state: PanelButtonsState } },
  (_: HTMLElement, _args, changes) => showActivePart("PanelButtons", changes, PanelButtonsAction),
);

/** By the id of its tab. What the user does in it comes from `windowActions`, also while another tab is shown. */
export const ShowComposer = Mount.makeStream(
  "ShowComposer",
  { args: { id: Schema.String, state: ComposerState } },
  (_: HTMLElement, { id }, changes) => showPart("Composer", changes, id),
);
