import { Effect, Queue, Stream } from "effect";
import { type CodeLine, type HighlightLanguage, MAX_HIGHLIGHT_LENGTH, plainLines } from "../parsers/CodeHighlighter";
import type { HighlightRequest, HighlightResponse } from "../workers/highlightProtocol";

const MAX_CACHE_ENTRIES = 256;
/** Caps total highlighted source characters kept on the main thread so large diffs/files cannot bloat JSC heap. */
const MAX_CACHE_CHARS = 500_000;
/** Terminates the highlight Web Worker once idle to release its VM and compiled TextMate grammars back to macOS. */
const WORKER_IDLE_MS = 60_000;

type HighlightListener = (revision: number) => void;

export interface HighlightResult {
  readonly lines: ReadonlyArray<CodeLine>;
  /** True when the result is final (cached or plain-only), false while waiting for the Web Worker. */
  readonly ready: boolean;
}

interface CacheEntry {
  readonly lines: ReadonlyArray<CodeLine>;
  readonly chars: number;
}

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, number>();
const pendingById = new Map<number, { readonly key: string; readonly chars: number }>();
const allListeners = new Set<HighlightListener>();
const keyListeners = new Map<string, Set<HighlightListener>>();
const completedKeys = new Set<string>();

let cachedChars = 0;
let nextRequestId = 1;
let revision = 0;
let flushScheduled = false;
let worker: Worker | null = null;
let workerFailed = false;
let workerIdleTimer: ReturnType<typeof setTimeout> | null = null;

/** Custom async dispatch hook for tests (defaults to the dedicated Web Worker in browsers). */
type HighlightDispatcher = (
  lines: ReadonlyArray<string>,
  language: HighlightLanguage,
  deliver: (highlighted: ReadonlyArray<CodeLine>) => void,
) => void;

let customDispatcher: HighlightDispatcher | null = null;

/** Compact hash key so the cache never retains a duplicate copy of the source text. */
const keyAndLength = (
  lines: ReadonlyArray<string>,
  language: HighlightLanguage | null,
): { readonly key: string; readonly chars: number } | null => {
  if (lines.length === 0 || language === null) return null;
  let totalLength = lines.length - 1;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    totalLength += line.length;
    if (totalLength > MAX_HIGHLIGHT_LENGTH) return null;
    for (let j = 0; j < line.length; j++) {
      const code = line.charCodeAt(j);
      h1 = Math.imul(h1 ^ code, 0x01000193);
      h2 = Math.imul(h2 ^ code, 0x85ebca6b) + (h2 >>> 13);
    }
    // Line separator marker so ["ab", "c"] and ["a", "bc"] never collide.
    h1 = Math.imul(h1 ^ 10, 0x01000193);
    h2 = Math.imul(h2 ^ 10, 0x85ebca6b) + (h2 >>> 13);
  }
  return {
    key: `${language}:${lines.length}:${totalLength}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`,
    chars: totalLength,
  };
};

/** Computes the cache key for `lines` + `language`, or null when the block should stay plain. */
export const highlightKey = (lines: ReadonlyArray<string>, language: HighlightLanguage | null): string | null =>
  keyAndLength(lines, language)?.key ?? null;

const readCache = (key: string): ReadonlyArray<CodeLine> | undefined => {
  const hit = cache.get(key);
  if (hit === undefined) return undefined;
  // Refresh recency for LRU eviction.
  cache.delete(key);
  cache.set(key, hit);
  return hit.lines;
};

const writeCache = (key: string, lines: ReadonlyArray<CodeLine>, chars: number): void => {
  const existing = cache.get(key);
  if (existing !== undefined) {
    cachedChars -= existing.chars;
    cache.delete(key);
  }
  cache.set(key, { lines, chars });
  cachedChars += chars;
  while (cache.size > MAX_CACHE_ENTRIES || (cachedChars > MAX_CACHE_CHARS && cache.size > 1)) {
    const oldest = cache.entries().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest[0]);
    cachedChars -= oldest[1].chars;
  }
};

const cancelWorkerIdleTimer = (): void => {
  if (workerIdleTimer === null) return;
  clearTimeout(workerIdleTimer);
  workerIdleTimer = null;
};

const terminateWorker = (): void => {
  cancelWorkerIdleTimer();
  if (worker === null) return;
  worker.terminate();
  worker = null;
};

const scheduleWorkerIdle = (): void => {
  cancelWorkerIdleTimer();
  if (worker === null || inFlight.size > 0) return;
  workerIdleTimer = setTimeout(() => {
    workerIdleTimer = null;
    if (inFlight.size === 0) terminateWorker();
  }, WORKER_IDLE_MS);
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

const completeRequest = (key: string, lines: ReadonlyArray<CodeLine>, chars: number): void => {
  const id = inFlight.get(key);
  if (id !== undefined) {
    inFlight.delete(key);
    pendingById.delete(id);
  }
  writeCache(key, lines, chars);
  completedKeys.add(key);
  scheduleFlush();
  scheduleWorkerIdle();
};

/** Null outside the browser, and once the worker has failed: code then stays plain. */
const ensureWorker = (): Worker | null => {
  cancelWorkerIdleTimer();
  if (worker !== null) return worker;
  if (workerFailed || typeof window === "undefined") return null;
  const instance = new Worker(new URL("../workers/highlight.worker.ts", import.meta.url), { type: "module" });
  instance.addEventListener("message", (event: MessageEvent<HighlightResponse>) => {
    const { id, lines } = event.data;
    const pending = pendingById.get(id);
    if (pending !== undefined) completeRequest(pending.key, lines, pending.chars);
  });
  instance.addEventListener("error", () => {
    workerFailed = true;
    terminateWorker();
    inFlight.clear();
    pendingById.clear();
  });
  worker = instance;
  return instance;
};

const registerRequest = (key: string, chars: number): number => {
  const id = nextRequestId++;
  inFlight.set(key, id);
  pendingById.set(id, { key, chars });
  return id;
};

const requestHighlight = (
  key: string,
  chars: number,
  lines: ReadonlyArray<string>,
  language: HighlightLanguage,
): void => {
  if (cache.has(key) || inFlight.has(key)) return;
  if (customDispatcher !== null) {
    const id = registerRequest(key, chars);
    customDispatcher(lines, language, (highlighted) => {
      if (pendingById.has(id)) completeRequest(key, highlighted, chars);
    });
    return;
  }
  const instance = ensureWorker();
  if (instance === null) return;
  const request: HighlightRequest = { id: registerRequest(key, chars), lines, language };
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
  const entry = keyAndLength(lines, language);
  if (entry === null || language === null) return { lines: plainLines(lines), ready: true };
  const hit = readCache(entry.key);
  if (hit !== undefined) return { lines: hit, ready: true };
  requestHighlight(entry.key, entry.chars, lines, language);
  return { lines: plainLines(lines), ready: false };
};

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
        const entry = keyAndLength(lines, language);
        if (entry === null || language === null) {
          Queue.endUnsafe(queue);
          return null;
        }
        if (cache.has(entry.key)) {
          Queue.offerUnsafe(queue, revision);
          Queue.endUnsafe(queue);
          return null;
        }
        const listener: HighlightListener = (rev) => {
          Queue.offerUnsafe(queue, rev);
          Queue.endUnsafe(queue);
        };
        let listeners = keyListeners.get(entry.key);
        if (listeners === undefined) {
          listeners = new Set();
          keyListeners.set(entry.key, listeners);
        }
        listeners.add(listener);
        requestHighlight(entry.key, entry.chars, lines, language);
        return { key: entry.key, listener };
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

/** Drops cached tokens and terminates an idle highlight worker to reclaim memory when the window hides. */
export const trimHighlightCache = (): void => {
  cache.clear();
  cachedChars = 0;
  if (inFlight.size === 0) terminateWorker();
};

/** Stores precomputed tokens in the main-thread cache (used in tests). */
export const primeHighlightCache = (
  lines: ReadonlyArray<string>,
  language: HighlightLanguage,
  highlighted: ReadonlyArray<CodeLine>,
): void => {
  const entry = keyAndLength(lines, language);
  if (entry !== null) writeCache(entry.key, highlighted, entry.chars);
};

/** Installs a custom async dispatcher in place of the Web Worker (used in tests). */
export const setHighlightDispatcher = (dispatcher: HighlightDispatcher | null): void => {
  customDispatcher = dispatcher;
};

/** Resets all cached highlight state and pending requests (used in tests). */
export const clearHighlightCache = (): void => {
  terminateWorker();
  cache.clear();
  cachedChars = 0;
  inFlight.clear();
  pendingById.clear();
  completedKeys.clear();
  keyListeners.clear();
  allListeners.clear();
  flushScheduled = false;
  revision = 0;
  customDispatcher = null;
};
