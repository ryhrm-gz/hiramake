import { Effect, Queue, Stream } from "effect";
import { type CodeLine, type HighlightLanguage, MAX_HIGHLIGHT_LENGTH, plainLines } from "../parsers/CodeHighlighter";
import type { HighlightRequest, HighlightResponse } from "../workers/highlightProtocol";

const MAX_CACHE_ENTRIES = 512;

type HighlightListener = (revision: number) => void;

export interface HighlightResult {
  readonly lines: ReadonlyArray<CodeLine>;
  /** True when the result is final (cached or plain-only), false while waiting for the Web Worker. */
  readonly ready: boolean;
}

const cache = new Map<string, ReadonlyArray<CodeLine>>();
const inFlight = new Map<string, number>();
const pendingById = new Map<number, string>();
const allListeners = new Set<HighlightListener>();
const keyListeners = new Map<string, Set<HighlightListener>>();
const completedKeys = new Set<string>();

let nextRequestId = 1;
let revision = 0;
let flushScheduled = false;
let worker: Worker | null = null;
let workerFailed = false;

/** Custom async dispatch hook for tests (defaults to the dedicated Web Worker in browsers). */
type HighlightDispatcher = (
  lines: ReadonlyArray<string>,
  language: HighlightLanguage,
  deliver: (highlighted: ReadonlyArray<CodeLine>) => void,
) => void;

let customDispatcher: HighlightDispatcher | null = null;

/** Computes the cache key for `lines` + `language`, or null when the block should stay plain. */
export const highlightKey = (lines: ReadonlyArray<string>, language: HighlightLanguage | null): string | null => {
  if (lines.length === 0 || language === null) return null;
  let totalLength = lines.length - 1;
  for (const line of lines) {
    totalLength += line.length;
    if (totalLength > MAX_HIGHLIGHT_LENGTH) return null;
  }
  return `${language}\0${lines.join("\n")}`;
};

const readCache = (key: string): ReadonlyArray<CodeLine> | undefined => {
  const hit = cache.get(key);
  if (hit === undefined) return undefined;
  // Refresh recency for LRU eviction.
  cache.delete(key);
  cache.set(key, hit);
  return hit;
};

const writeCache = (key: string, lines: ReadonlyArray<CodeLine>): void => {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, lines);
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
};

const flushNotifications = (): void => {
  flushScheduled = false;
  if (completedKeys.size === 0) return;
  const done = [...completedKeys];
  completedKeys.clear();
  revision++;
  for (const key of done) {
    const listeners = keyListeners.get(key);
    if (listeners === undefined) continue;
    keyListeners.delete(key);
    for (const listener of listeners) listener(revision);
  }
  for (const listener of allListeners) listener(revision);
};

const scheduleFlush = (): void => {
  if (flushScheduled) return;
  flushScheduled = true;
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(flushNotifications);
  } else {
    queueMicrotask(flushNotifications);
  }
};

const completeRequest = (key: string, lines: ReadonlyArray<CodeLine>): void => {
  const id = inFlight.get(key);
  if (id !== undefined) {
    inFlight.delete(key);
    pendingById.delete(id);
  }
  writeCache(key, lines);
  completedKeys.add(key);
  scheduleFlush();
};

const canUseWorker = (): boolean => typeof window !== "undefined" && typeof Worker !== "undefined" && !workerFailed;

const ensureWorker = (): Worker | null => {
  if (worker !== null) return worker;
  if (!canUseWorker()) return null;
  try {
    const instance = new Worker(new URL("../workers/highlight.worker.ts", import.meta.url), {
      type: "module",
    });
    instance.addEventListener("message", (event: MessageEvent<HighlightResponse>) => {
      const { id, lines } = event.data;
      const key = pendingById.get(id);
      if (key === undefined) return;
      completeRequest(key, lines);
    });
    instance.addEventListener("error", () => {
      workerFailed = true;
      instance.terminate();
      worker = null;
      inFlight.clear();
      pendingById.clear();
    });
    worker = instance;
    return instance;
  } catch {
    workerFailed = true;
    return null;
  }
};

const requestHighlight = (key: string, lines: ReadonlyArray<string>, language: HighlightLanguage): void => {
  if (cache.has(key) || inFlight.has(key)) return;
  if (customDispatcher !== null) {
    const id = nextRequestId++;
    inFlight.set(key, id);
    pendingById.set(id, key);
    customDispatcher(lines, language, (highlighted) => {
      if (pendingById.get(id) === key) completeRequest(key, highlighted);
    });
    return;
  }
  const instance = ensureWorker();
  if (instance === null) return;
  const id = nextRequestId++;
  inFlight.set(key, id);
  pendingById.set(id, key);
  const request: HighlightRequest = { id, lines, language };
  instance.postMessage(request);
};

/** Whether `lines` in `language` already has its final tokens (cached or ineligible for highlighting). */
export const isHighlighted = (lines: ReadonlyArray<string>, language: HighlightLanguage | null): boolean => {
  const key = highlightKey(lines, language);
  return key === null || cache.has(key);
};

/**
 * Synchronous lookup for a highlighted block. Returns cached Shiki tokens immediately when ready; otherwise
 * schedules the block on the highlight Web Worker and returns plain lines until the result arrives.
 */
export const lookupHighlightedLines = (
  lines: ReadonlyArray<string>,
  language: HighlightLanguage | null,
): HighlightResult => {
  if (lines.length === 0) return { lines: [], ready: true };
  const key = highlightKey(lines, language);
  if (key === null) return { lines: plainLines(lines), ready: true };
  const hit = readCache(key);
  if (hit !== undefined) return { lines: hit, ready: true };
  requestHighlight(key, lines, language!);
  return { lines: plainLines(lines), ready: false };
};

/** Shorthand returning just the lines from `lookupHighlightedLines`. */
export const highlightLines = (
  lines: ReadonlyArray<string>,
  language: HighlightLanguage | null,
): ReadonlyArray<CodeLine> => lookupHighlightedLines(lines, language).lines;

/**
 * One-shot stream that emits a revision number as soon as `lines` in `language` finishes highlighting,
 * and ends immediately when no highlighting is needed.
 */
export const awaitHighlight = (
  lines: ReadonlyArray<string>,
  language: HighlightLanguage | null,
): Stream.Stream<number> =>
  Stream.callback<number>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const key = highlightKey(lines, language);
        if (key === null) {
          Queue.endUnsafe(queue);
          return null;
        }
        if (cache.has(key)) {
          Queue.offerUnsafe(queue, revision);
          Queue.endUnsafe(queue);
          return null;
        }
        const listener: HighlightListener = (rev) => {
          Queue.offerUnsafe(queue, rev);
          Queue.endUnsafe(queue);
        };
        let listeners = keyListeners.get(key);
        if (listeners === undefined) {
          listeners = new Set();
          keyListeners.set(key, listeners);
        }
        listeners.add(listener);
        requestHighlight(key, lines, language!);
        return { key, listener };
      }),
      (registered) =>
        Effect.sync(() => {
          if (registered === null) return;
          const listeners = keyListeners.get(registered.key);
          if (listeners === undefined) return;
          listeners.delete(registered.listener);
          if (listeners.size === 0) keyListeners.delete(registered.key);
        }),
    ),
  );

/** Stream that emits a revision number each time a batch of highlight jobs finishes. */
export const highlightUpdates = (): Stream.Stream<number> =>
  Stream.callback<number>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const listener: HighlightListener = (rev) => {
          Queue.offerUnsafe(queue, rev);
        };
        allListeners.add(listener);
        return listener;
      }),
      (listener) =>
        Effect.sync(() => {
          allListeners.delete(listener);
        }),
    ),
  );

/** Stores precomputed tokens in the main-thread cache (used in tests). */
export const primeHighlightCache = (
  lines: ReadonlyArray<string>,
  language: HighlightLanguage,
  highlighted: ReadonlyArray<CodeLine>,
): void => {
  const key = highlightKey(lines, language);
  if (key !== null) writeCache(key, highlighted);
};

/** Installs a custom async dispatcher in place of the Web Worker (used in tests). */
export const setHighlightDispatcher = (dispatcher: HighlightDispatcher | null): void => {
  customDispatcher = dispatcher;
};

/** Resets all cached highlight state and pending requests (used in tests). */
export const clearHighlightCache = (): void => {
  cache.clear();
  inFlight.clear();
  pendingById.clear();
  completedKeys.clear();
  keyListeners.clear();
  allListeners.clear();
  flushScheduled = false;
  revision = 0;
  customDispatcher = null;
};
