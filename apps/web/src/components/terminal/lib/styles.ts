/**
 * xterm's scrollbar as a thin pill: the slider keeps its 14px to be grabbed by, and is only filled inside its border.
 * xterm sets its `background` in a stylesheet of its own, which would undo the clip.
 */
export const terminalScrollbarClass =
  "[&_.slider]:rounded-full [&_.slider]:border-4 [&_.slider]:border-transparent [&_.slider]:bg-clip-padding!";
