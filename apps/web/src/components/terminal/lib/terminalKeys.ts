import type { Terminal as XTerm } from "@xterm/xterm";
import { Effect, Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import { shownTerminal } from "./shownTerminals";

/** What a terminal needs and the keyboard of a phone doesn't have. */
export const TERMINAL_KEYS = ["escape", "tab", "control", "left", "up", "down", "right", "hide"] as const;
export type TerminalKey = (typeof TERMINAL_KEYS)[number];

type ControlTerminal = Pick<XTerm, "input">;

/** The terminals in which the control key counts for what is typed next, with what lets go of it. */
const held = new WeakMap<object, () => void>();

/** What typing `data` sends with the control key held: a letter's control character, and anything else as it is. */
export const controlled = (data: string): string => {
  if (data.length !== 1) return data;
  const code = data.toUpperCase().charCodeAt(0);
  if (code === 0x20) return "\0";
  return code >= 0x40 && code <= 0x5f ? String.fromCharCode(code - 0x40) : data;
};

/** `data` as typed in the terminal, with the control key if that is held, which this lets go of. */
export const withHeldControl = (term: object, data: string): string => {
  const release = held.get(term);
  if (release === undefined) return data;
  release();
  return controlled(data);
};

/** What the key sends. A program that asked for it gets the arrows in their other form (DECCKM). */
export const sequenceOf = (key: TerminalKey, applicationCursor: boolean): string | null => {
  const arrow = (letter: string) => `\u001b${applicationCursor ? "O" : "["}${letter}`;
  switch (key) {
    case "escape":
      return "\u001b";
    case "tab":
      return "\t";
    case "up":
      return arrow("A");
    case "down":
      return arrow("B");
    case "right":
      return arrow("C");
    case "left":
      return arrow("D");
    case "control":
    case "hide":
      return null;
  }
};

const toggleControl = (term: ControlTerminal, button: HTMLElement) => {
  const release = held.get(term);
  if (release !== undefined) return release();
  held.set(term, () => {
    held.delete(term);
    button.setAttribute("aria-pressed", "false");
  });
  button.setAttribute("aria-pressed", "true");
};

const isKey = (key: string | undefined): key is TerminalKey => TERMINAL_KEYS.some((known) => known === key);

const press = (term: XTerm, button: HTMLElement) => {
  const key = button.dataset["key"];
  if (!isKey(key)) return;
  if (key === "hide") return term.blur();
  if (key === "control") {
    toggleControl(term, button);
    return term.focus();
  }
  const sequence = sequenceOf(key, term.modes.applicationCursorKeysMode);
  if (sequence !== null) term.input(sequence);
};

/** Has each button with a `data-key` in the element be that key of the terminal, which keeps the keyboard meanwhile. */
export const PressTerminalKeys = Mount.makeStream(
  "PressTerminalKeys",
  { args: { terminalId: Schema.String } },
  (element: HTMLElement, { terminalId }) =>
    shownTerminal(terminalId).pipe(
      Stream.switchMap((term) =>
        term === undefined
          ? Stream.empty
          : Stream.callback<never>(() =>
              Effect.acquireRelease(
                Effect.sync(() => {
                  const listening = new AbortController();
                  const { signal } = listening;
                  // Or the button would take the focus, and the phone its keyboard away.
                  element.addEventListener("pointerdown", (event) => event.preventDefault(), { signal });
                  element.addEventListener("mousedown", (event) => event.preventDefault(), { signal });
                  element.addEventListener(
                    "click",
                    ({ target }) => {
                      const button = target instanceof Element ? target.closest<HTMLElement>("[data-key]") : null;
                      if (button !== null) press(term, button);
                    },
                    { signal },
                  );
                  return listening;
                }),
                (listening) =>
                  Effect.sync(() => {
                    listening.abort();
                    held.get(term)?.();
                  }),
              ),
            ),
      ),
    ),
);

/** Has a finger scroll what xterm draws, which only knows a wheel. A program that takes the mouse gets it as one, too. */
export const scrollByTouch = (element: HTMLElement, signal: AbortSignal) => {
  let last: number | null = null;
  element.addEventListener(
    "touchstart",
    ({ touches }) => {
      last = touches.length === 1 ? touches[0]!.clientY : null;
    },
    { signal, passive: true },
  );
  element.addEventListener(
    "touchmove",
    (event) => {
      const touch = event.touches[0];
      if (last === null || touch === undefined) return;
      const deltaY = last - touch.clientY;
      last = touch.clientY;
      event.preventDefault();
      event.target?.dispatchEvent(
        new WheelEvent("wheel", {
          deltaY,
          clientX: touch.clientX,
          clientY: touch.clientY,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    { signal, passive: false },
  );
};
