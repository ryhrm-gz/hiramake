import { Effect, Option, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import {
  ComposerState,
  type DraftsState,
  GitButtonAction,
  GitButtonState,
  type PagePlace,
  PaneAction,
  PaneState,
  ProjectFormAction,
  ProjectFormState,
  SidebarAction,
  SidebarState,
  ToolbarButtonsAction,
  ToolbarButtonsState,
  type WindowActions,
  WindowBridge,
  type WindowParts,
  WorktreeGitState,
  WorktreeRunsState,
} from "@hiramake/protocol/window";
import { isAnyWritten } from "../../../services/WrittenDrafts";

/*
 * The parts of the window's frame that the app draws (`WindowParts.swift`). A component has one where it would else
 * have drawn it itself, on an element that shows nothing: the app has the part for as long as that element lives,
 * always by the last state, and the mount reports what the user does with it. Outside the app, as in the workbench, there is
 * nothing to see of them.
 */

type PartName = keyof typeof WindowParts;

/** The event in which the app passes an action on, on the page's window (`PageBridge.swift`). */
export const WINDOW_ACTION = WindowBridge.actionEvent;

interface MessageHandler {
  readonly postMessage: (message: unknown) => void;
}

/** What the app takes from the page (`PageBridge.swift`). Outside the app there is none. */
const handlers = () =>
  (
    globalThis as {
      readonly webkit?: {
        readonly messageHandlers?: {
          readonly [WindowBridge.handlers.frame]?: MessageHandler;
          readonly [WindowBridge.handlers.keyboard]?: MessageHandler;
        };
      };
    }
  ).webkit?.messageHandlers;

/** `state` is null once the part is gone. */
const post = (part: PartName, id: string, state: unknown) =>
  handlers()?.[WindowBridge.handlers.frame]?.postMessage(JSON.stringify({ part, id, state }));

/** Has the app give the page the keyboard, for what a script focuses in it: until then the composer may have it. */
export const takeKeyboard = () => handlers()?.[WindowBridge.handlers.keyboard]?.postMessage(null);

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

/** Who has each part now. A worktree's panes may be there before the last one's are gone, which then leave them alone. */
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
  id = "",
): Stream.Stream<Action> => {
  const owner = Symbol(part);
  return Stream.merge(
    windowActions(part, id, action).pipe(Stream.filter(() => owners.get(`${part}:${id}`) === owner)),
    showOwned(part, changes, id, owner),
  );
};

/** Tells the app whether a message is half written in any of the tabs, for as long as it runs. */
export const tellDrafts: Effect.Effect<void> = showPart(
  "Drafts",
  isAnyWritten.pipe(Stream.map((written) => ({ state: { written } satisfies DraftsState }))),
  "",
).pipe(Stream.runDrain);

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

/** One for each worktree with a run command that runs, by its path. */
export const ShowWorktreeRuns = Mount.makeStream(
  "ShowWorktreeRuns",
  { args: { state: WorktreeRunsState } },
  (_: HTMLElement, { state }, changes) => showPart("WorktreeRuns", changes, state.path),
);

/** One for each pane of the shown worktree, by its id. */
export const ShowPane = Mount.makeStream(
  "ShowPane",
  { args: { id: Schema.String, state: PaneState } },
  (_: HTMLElement, { id }, changes) => showActivePart("Pane", changes, PaneAction, id),
);

/**
 * Where a pane element is, without running a 60fps rAF loop. Watches `ResizeObserver` on the pane and its ancestors
 * (which fires across sidebar animations and split drags) plus window resizes.
 */
const panePlaceChanges = (element: HTMLElement): Stream.Stream<PagePlace> =>
  Stream.callback<PagePlace>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        let last: DOMRect | undefined;
        const report = () => {
          const place = element.getBoundingClientRect();
          const { x, y, width, height } = place;
          if (last?.x === x && last.y === y && last.width === width && last.height === height) return;
          last = place;
          Queue.offerUnsafe(queue, { x, y, width, height });
        };

        const observer = new ResizeObserver(report);
        for (let node: Element | null = element; node !== null; node = node.parentElement) observer.observe(node);

        const listening = new AbortController();
        window.addEventListener("resize", report, { signal: listening.signal });

        report();
        return () => {
          observer.disconnect();
          listening.abort();
        };
      }),
      (stop) => Effect.sync(stop),
    ),
  );

/** Tells the app where the pane of this id is: the element, with the room at its top for the tabs. */
export const HoldPane = Mount.makeStream("HoldPane", { args: { id: Schema.String } }, (element: HTMLElement, { id }) =>
  showPart("PanePlace", panePlaceChanges(element).pipe(Stream.map((state) => ({ state }))), id),
);

/**
 * Tells each time the user goes on in the element, by a press or by the keyboard. What they do in the parts of it that
 * the app draws, the app tells (`PaneAction.Focused`).
 */
export const FollowFocus = Mount.makeStream("FollowFocus", {}, (element: HTMLElement) =>
  Stream.callback<void>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const listening = new AbortController();
        const tell = () => Queue.offerUnsafe(queue, undefined);
        const options = { capture: true, signal: listening.signal };
        element.addEventListener("pointerdown", tell, options);
        element.addEventListener("focusin", tell, options);
        return listening;
      }),
      (listening) => Effect.sync(() => listening.abort()),
    ),
  ),
);

export const ShowGitButton = Mount.makeStream(
  "ShowGitButton",
  { args: { state: GitButtonState } },
  (_: HTMLElement, _args, changes) => showActivePart("GitButton", changes, GitButtonAction),
);

export const ShowToolbarButtons = Mount.makeStream(
  "ShowToolbarButtons",
  { args: { state: ToolbarButtonsState } },
  (_: HTMLElement, _args, changes) => showActivePart("ToolbarButtons", changes, ToolbarButtonsAction),
);

export const ShowProjectForm = Mount.makeStream(
  "ShowProjectForm",
  { args: { state: ProjectFormState } },
  (_: HTMLElement, _args, changes) => showActivePart("ProjectForm", changes, ProjectFormAction),
);

/** By the id of its tab. What the user does in it comes from `windowActions`, also while another tab is shown. */
export const ShowComposer = Mount.makeStream(
  "ShowComposer",
  { args: { id: Schema.String, state: ComposerState } },
  (_: HTMLElement, { id }, changes) => showPart("Composer", changes, id),
);
