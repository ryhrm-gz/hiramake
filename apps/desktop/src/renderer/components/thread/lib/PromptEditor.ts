import { Effect, Queue, Schema, Stream } from "effect";
import { Mount, UiSchema } from "effect/ui";
import { ProviderKind } from "@hiramake/protocol";
import { DEFAULT_ICON_STROKE_WIDTH } from "../../icon/Icon";
import { providerLogos } from "../../icon/ProviderLogo";
import {
  caretAfter,
  formatPrompt,
  locateCaret,
  mentionLabel,
  parsePrompt,
  type PromptMention,
  type PromptPart,
  tidyParts,
} from "./promptText";
import { PromptCaret } from "./promptTrigger";
import { promptChipClasses } from "./styles";
import folderSvg from "@tabler/icons/outline/folder.svg" with { type: "text" };
import fileSvg from "@tabler/icons/outline/file.svg" with { type: "text" };

/** A picked suggestion to write: the message with `text` in it, and the caret after it. */
export const PromptPick = Schema.Struct({
  /** Tells one pick from the next. */
  id: Schema.Int,
  text: Schema.String,
  value: Schema.String,
  caret: Schema.Int,
});
export type PromptPick = typeof PromptPick.Type;

export const PromptEditorEvent = UiSchema.TaggedEnum({
  Edited: { value: Schema.String, caret: Schema.NullOr(PromptCaret) },
  /** `caret` is null while text is selected. */
  MovedCaret: { caret: Schema.NullOr(PromptCaret) },
});
export type PromptEditorEvent = typeof PromptEditorEvent.Type;

interface Snapshot {
  readonly parts: ReadonlyArray<PromptPart>;
  readonly at: number;
}

const MAX_UNDO_STEPS = 200;
/** Typing without a pause this long is undone as one step. */
const UNDO_PAUSE_MS = 800;

/**
 * Makes an element with `contenteditable="plaintext-only"` the text box of a message, with its mentions
 * as chips. A chip is one character to the caret, and is copied as the text it stands for.
 *
 * The element holds text nodes, chips and one last `<br>`, which gives an empty last line its height.
 * The browser types and deletes in it; line breaks, pastes and undo rewrite it, because chips put there
 * by a script are not in the browser's own undo history.
 */
export const EditPrompt = Mount.makeStream(
  "EditPrompt",
  { args: { value: Schema.String, pick: Schema.NullOr(PromptPick), provider: ProviderKind } },
  (root: HTMLElement, args, changes) =>
    Stream.callback<PromptEditorEvent>(
      Effect.fnUntraced(function* (queue) {
        const editor = yield* Effect.acquireRelease(
          Effect.sync(() => attachEditor(root, args, (event) => Queue.offerUnsafe(queue, event))),
          (editor) => Effect.sync(() => editor.detach()),
        );
        yield* Stream.runForEach(changes, (next) => Effect.sync(() => editor.update(next))).pipe(Effect.forkScoped);
      }),
    ),
);

interface EditorArgs {
  readonly value: string;
  readonly pick: PromptPick | null;
  readonly provider: ProviderKind;
}

const attachEditor = (root: HTMLElement, initial: EditorArgs, report: (event: PromptEditorEvent) => void) => {
  const listeners = new AbortController();
  const picked = new Set(initial.pick === null ? [] : [initial.pick.text]);
  let { provider, pick } = initial;
  let composing = false;
  /** Values reported that have not come back as `value` yet: one that does is an echo, not a change to show. */
  let unechoed: Array<string> = [];
  let reportedCaret: PromptCaret | null = null;

  let undoSteps: Array<Snapshot> = [];
  let redoSteps: Array<Snapshot> = [];
  let typing: { readonly kind: string; readonly time: number } | null = null;

  const markEmpty = (parts: ReadonlyArray<PromptPart>) => root.toggleAttribute("data-empty", parts.length === 0);

  /** Shows `parts`, with the caret at `at` if the text box has the focus. */
  const write = (parts: ReadonlyArray<PromptPart>, at: number) => {
    const nodes = parts.map((part) =>
      part._tag === "Text" ? document.createTextNode(part.text) : drawChip(part, provider),
    );
    const lastBreak = document.createElement("br");
    root.replaceChildren(...nodes, lastBreak);
    markEmpty(parts);
    if (document.activeElement !== root) return;
    const place = locateCaret(parts, at);
    const node = place === null ? lastBreak : nodes[place.index]!;
    if (place !== null && node instanceof Text) getSelection()?.collapse(node, place.offset);
    else getSelection()?.collapse(root, [...root.childNodes].indexOf(node));
    revealCaret(root);
  };

  /** The selection in the text box, or null when it is elsewhere. */
  const selection = (): Range | null => {
    const current = getSelection();
    if (current === null || current.rangeCount === 0) return null;
    const range = current.getRangeAt(0);
    return root.contains(range.startContainer) && root.contains(range.endContainer) ? range : null;
  };

  const partsBefore = (range: StaticRange): ReadonlyArray<PromptPart> =>
    readRange(root, 0, range.startContainer, range.startOffset);
  const partsAfter = (range: StaticRange): ReadonlyArray<PromptPart> =>
    readRange(range.endContainer, range.endOffset, root, root.childNodes.length);

  const caret = (): PromptCaret | null => {
    const range = selection();
    return range === null || !range.collapsed ? null : caretAfter(partsBefore(range));
  };

  const snapshot = (): Snapshot => {
    const range = selection();
    const parts = readParts(root);
    return { parts, at: range === null ? formatPrompt(parts).length : caretAfter(partsBefore(range)).at };
  };

  /** Keeps the message as it is for undo, before a change. Typing that goes on is one step. */
  const remember = (kind: string) => {
    const time = Date.now();
    const goesOn = typing !== null && typing.kind === kind && time - typing.time < UNDO_PAUSE_MS;
    typing = { kind, time };
    redoSteps = [];
    if (!goesOn) undoSteps = [...undoSteps, snapshot()].slice(-MAX_UNDO_STEPS);
  };

  const reportEdit = () => {
    const value = formatPrompt(readParts(root));
    reportedCaret = caret();
    unechoed.push(value);
    report(PromptEditorEvent.Edited({ value, caret: reportedCaret }));
  };

  const travel = (from: Array<Snapshot>, to: Array<Snapshot>) => {
    // The browser also asks for an undo while the text box is disabled.
    if (composing || !root.isContentEditable) return;
    const step = from.pop();
    if (step === undefined) return;
    to.push(snapshot());
    typing = null;
    write(step.parts, step.at);
    reportEdit();
  };
  const undo = () => travel(undoSteps, redoSteps);
  const redo = () => travel(redoSteps, undoSteps);

  /** Puts `text` in place of what `range` selects. */
  const replace = (range: StaticRange, text: string) => {
    remember(text === "\n" ? "break" : "replace");
    const before = partsBefore(range);
    // A skill is one only at the start of the message, which `tidyParts` sees to.
    const head = [...before, ...parsePrompt(text, picked)];
    const { at } = caretAfter(tidyParts(head));
    write(tidyParts([...head, ...partsAfter(range)]), at);
    reportEdit();
  };

  /** Puts back the shape the browser's own editing may have changed. */
  const tidy = () => {
    const children = [...root.childNodes];
    const isTidy =
      children.at(-1) instanceof HTMLBRElement &&
      children.slice(0, -1).every((child) => child instanceof Text || isChip(child));
    const parts = readParts(root);
    const tidied = tidyParts(parts);
    if (isTidy && mentionCount(tidied) === mentionCount(parts)) return markEmpty(parts);
    write(tidied, snapshot().at);
  };

  const onBeforeInput = (event: InputEvent) => {
    if (event.isComposing || composing) return;
    const range = event.getTargetRanges()[0] ?? selection();
    const take = (act: () => void) => {
      event.preventDefault();
      act();
    };
    switch (event.inputType) {
      case "historyUndo":
        return take(undo);
      case "historyRedo":
        return take(redo);
      case "insertParagraph":
      case "insertLineBreak":
        return take(() => range && replace(range, "\n"));
      case "insertFromPaste":
      case "insertFromPasteAsQuotation":
      case "insertFromDrop":
      case "insertFromYank": {
        const text = (event.dataTransfer?.getData("text/plain") || event.data || "").replace(/\r\n?/g, "\n");
        return take(() => range && text !== "" && replace(range, text));
      }
      default:
        remember(event.inputType);
    }
  };

  const onInput = () => {
    if (composing) markEmpty(readParts(root));
    else tidy();
    reportEdit();
  };

  const onSelectionChange = () => {
    if (document.activeElement !== root) return;
    const moved = caret();
    if (moved?.at === reportedCaret?.at && moved?.typedFrom === reportedCaret?.typedFrom) return;
    reportedCaret = moved;
    typing = null;
    report(PromptEditorEvent.MovedCaret({ caret: moved }));
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && !(key === "y" && event.ctrlKey)) return;
    event.preventDefault();
    if (key === "y" || event.shiftKey) redo();
    else undo();
  };

  /** Gives `transfer` the text the selected chips stand for, not their short names. */
  const exportSelection = (transfer: DataTransfer | null): Range | null => {
    const range = selection();
    if (range === null || range.collapsed || transfer === null) return null;
    const { startContainer, startOffset, endContainer, endOffset } = range;
    transfer.setData("text/plain", formatPrompt(readRange(startContainer, startOffset, endContainer, endOffset)));
    return range;
  };

  const onCopy = (event: ClipboardEvent) => {
    const range = exportSelection(event.clipboardData);
    if (range === null) return;
    event.preventDefault();
    if (event.type === "cut" && root.isContentEditable) replace(range, "");
  };

  const { signal } = listeners;
  root.addEventListener("beforeinput", onBeforeInput, { signal });
  root.addEventListener("input", onInput, { signal });
  root.addEventListener("keydown", onKeyDown, { signal });
  root.addEventListener("copy", onCopy, { signal });
  root.addEventListener("cut", onCopy, { signal });
  root.addEventListener("dragstart", (event) => void exportSelection(event.dataTransfer), { signal });
  root.addEventListener(
    "compositionstart",
    () => {
      remember("compose");
      composing = true;
    },
    { signal },
  );
  root.addEventListener(
    "compositionend",
    () => {
      composing = false;
      tidy();
    },
    { signal },
  );
  document.addEventListener("selectionchange", onSelectionChange, { signal });

  write(parsePrompt(initial.value, picked), initial.value.length);

  return {
    detach: () => listeners.abort(),
    update: (next: EditorArgs) => {
      if (next.pick !== null && next.pick.id !== pick?.id) {
        pick = next.pick;
        picked.add(pick.text);
        typing = null;
        remember("pick");
        write(parsePrompt(pick.value, picked), pick.caret);
        reportedCaret = caret();
        // The caller may not have stored the new message yet.
        unechoed = next.value === pick.value ? [] : [pick.value];
      } else {
        const echo = unechoed.lastIndexOf(next.value);
        unechoed = unechoed.slice(echo + 1);
        if (echo < 0 && next.value !== formatPrompt(readParts(root))) {
          undoSteps = [];
          redoSteps = [];
          typing = null;
          write(parsePrompt(next.value, picked), next.value.length);
        }
      }
      if (next.provider !== provider) {
        provider = next.provider;
        const { parts, at } = snapshot();
        write(parts, at);
      }
    },
  };
};

const mentionCount = (parts: ReadonlyArray<PromptPart>): number =>
  parts.filter((part) => part._tag === "Mention").length;

const isChip = (node: Node): node is HTMLElement => node instanceof HTMLElement && node.dataset.mention !== undefined;

/** The text and mentions under `parent`. A `<br>` only holds a line open: line breaks are characters. */
const readParts = (parent: Node): ReadonlyArray<PromptPart> =>
  [...parent.childNodes].flatMap((node): ReadonlyArray<PromptPart> => {
    if (node instanceof Text) return node.data === "" ? [] : [{ _tag: "Text", text: node.data }];
    if (!isChip(node)) return readParts(node);
    return [{ _tag: "Mention", kind: node.dataset.mention as PromptMention["kind"], text: node.dataset.text ?? "" }];
  });

const readRange = (start: Node, startOffset: number, end: Node, endOffset: number): ReadonlyArray<PromptPart> => {
  const range = document.createRange();
  range.setStart(start, startOffset);
  range.setEnd(end, endOffset);
  return readParts(range.cloneContents());
};

const drawChip = (mention: PromptMention, provider: ProviderKind): HTMLElement => {
  const chip = document.createElement("span");
  chip.contentEditable = "false";
  chip.dataset.mention = mention.kind;
  chip.dataset.text = mention.text;
  const { name, title } = mentionLabel(mention);
  chip.title = title;
  chip.className = promptChipClasses[mention.kind];
  const label = document.createElement("span");
  label.className = "truncate leading-[1.4]";
  label.textContent = name;
  chip.append(drawChipIcon(mention.kind, provider), label);
  return chip;
};

const drawChipIcon = (kind: PromptMention["kind"], provider: ProviderKind): Element => {
  if (kind === "skill") {
    const logo = document.createElement("img");
    logo.src = providerLogos[provider].src;
    logo.alt = "";
    logo.className = `size-3 ${providerLogos[provider].class}`;
    return logo;
  }
  const svg = kind === "directory" ? folderSvg : fileSvg;
  const icon = document.importNode(new DOMParser().parseFromString(svg, "image/svg+xml").documentElement, true);
  icon.setAttribute("class", "shrink-0 size-3.5 text-tx-2");
  icon.setAttribute("stroke-width", String(DEFAULT_ICON_STROKE_WIDTH));
  icon.setAttribute("aria-hidden", "true");
  return icon;
};

/** Scrolls the text box to the caret, which a script that moves it doesn't do. */
const revealCaret = (root: HTMLElement) => {
  const range = getSelection()?.getRangeAt(0);
  const line = range?.getClientRects()[0];
  // A caret on an empty line has no box; there it is nearly always on the last one.
  if (line === undefined) {
    root.scrollTop = root.scrollHeight;
    return;
  }
  const box = root.getBoundingClientRect();
  if (line.bottom > box.bottom) root.scrollTop += line.bottom - box.bottom + 4;
  else if (line.top < box.top) root.scrollTop -= box.top - line.top + 4;
};
