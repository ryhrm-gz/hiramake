import { Context, Data, Duration, Effect, Exit, FiberHandle, Layer, Schema, Semaphore } from "effect";
import { artifactPage, PAGE_POLICY, PAGE_STYLES } from "./artifactPage";

/** The frames that a page is tried in, side by side: as in a wide chat, and as in a narrow one with the other theme. */
const FRAMES = [
  { theme: "light", width: 700 },
  { theme: "dark", width: 380 },
] as const;
const MARGIN = 16;
const WIDTH = FRAMES.reduce((width, frame) => width + frame.width + 2 * MARGIN, 0);

/** The most of a page that is in the picture, in px. A model gets a higher one scaled down until it can't read it. */
const MAX_HEIGHT = 1600;

/** How long a page may take until nothing in it changes any more, but for what never ends. */
const SETTLE_LIMIT = Duration.seconds(4);
/** How long to wait for the `load` of a page, which does not come once it tried to go elsewhere. */
const QUIET_LOAD_LIMIT = Duration.seconds(2);
/** How long until a page that says nothing at all is given up. */
export const ArtifactLoadLimit = Context.Reference<Duration.Input>("hiramake/server/ArtifactLoadLimit", {
  defaultValue: () => "10 seconds",
});
/** How long the page around it may take, which is there at once when nothing is wrong. */
const OPEN_LIMIT = Duration.seconds(3);
/** The process that draws the pages has some 200 MB, and is up again in half a second. */
const IDLE_LIMIT = Duration.minutes(1);

/** How often a page tells that it is still there, in ms, and how many times it may miss that. */
const ALIVE_INTERVAL = 200;
const MAX_MISSED = 8;

const MAX_PROBLEMS = 10;

export type Preview = Data.TaggedEnum<{
  /** `cut`: the page is higher than its picture. */
  Taken: { readonly problems: ReadonlyArray<string>; readonly screenshot: Uint8Array; readonly cut: boolean };
  /** The page kept its process busy, or brought it down. In the app that would be the whole window's. */
  Stuck: Record<never, never>;
  /** This Mac could not draw it, whatever the page. */
  Unavailable: Record<never, never>;
}>;
export const Preview = Data.taggedEnum<Preview>();

/**
 * Gives the page the theme of its frame, before anything in it reads a color, and tells the page around it what goes
 * wrong, and when the page has come to rest. A page that has only one theme keeps it. On one line, without comments.
 */
const REPORT = `<script>(() => {
  const root = document.documentElement;
  const takeTheme = () => {
    root.style.colorScheme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  };
  takeTheme();
  addEventListener("DOMContentLoaded", () => {
    root.style.colorScheme = "";
    if (/light.*dark|dark.*light/.test(getComputedStyle(root).colorScheme)) takeTheme();
  });
  const tell = (message) => parent.postMessage(message, "*");
  const problem = (text) => tell({ _tag: "Problem", text: String(text).slice(0, 500) });
  addEventListener("error", (event) => {
    if (!(event instanceof ErrorEvent) || event.message.startsWith("ResizeObserver loop")) return;
    /* What chart() refuses is thrown before the page's own lines, and names the element instead. */
    const placed = event.filename === location.href && event.lineno > 0 && !event.message.startsWith("Error: chart(");
    problem(event.message + (placed ? " (line " + event.lineno + ")" : ""));
  });
  addEventListener("unhandledrejection", ({ reason }) => problem("Unhandled rejection: " + (reason?.message ?? reason)));
  addEventListener("securitypolicyviolation", ({ effectiveDirective, blockedURI }) => {
    problem("Blocked, as the page is offline: " + blockedURI.slice(0, 200) + " (" + effectiveDirective + ")");
  });
  const consoleError = console.error;
  console.error = (...args) => {
    problem("console.error: " + args.map((arg) => arg?.message ?? String(arg)).join(" "));
    consoleError.apply(console, args);
  };
  tell({ _tag: "Alive" });
  setInterval(() => tell({ _tag: "Alive" }), ${ALIVE_INTERVAL});
  let isWatching = false;
  const watch = async () => {
    if (isWatching) return;
    isWatching = true;
    await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 1000))]);
    const start = performance.now();
    let changed = start;
    new MutationObserver(() => { changed = performance.now(); })
      .observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    const isMoving = () => document.getAnimations().some((animation) =>
      animation.playState === "running" && animation.effect?.getComputedTiming().endTime !== Infinity);
    const check = () => {
      const now = performance.now();
      const isResting = now - changed > 300 && !isMoving();
      if (!isResting && now - start < ${Duration.toMillis(SETTLE_LIMIT)}) return setTimeout(check, 50);
      const { scrollWidth, clientWidth } = root;
      if (scrollWidth > clientWidth + 1) {
        problem("Its content is " + scrollWidth + "px wide, in a frame of " + clientWidth + "px, and is cut off");
      }
      if (root.getBoundingClientRect().height < 1) problem("The page is empty");
      tell({ _tag: "Settled" });
    };
    check();
  };
  addEventListener("load", watch);
  setTimeout(watch, ${Duration.toMillis(QUIET_LOAD_LIMIT)});
})();</script>`.replaceAll(/\s*\n\s*/g, " ");

/** The policy again, as a `data:` URL comes with no headers. */
const HEAD = `<meta http-equiv="Content-Security-Policy" content="${PAGE_POLICY}">${REPORT}`;

const dataUrl = (html: string): string => `data:text/html;charset=utf-8;base64,${Buffer.from(html).toString("base64")}`;

/**
 * What stands for the UI. The frames are as those of `ArtifactFrame` in `apps/web`, and can only be at `data:` URLs, so
 * that a page can't go elsewhere with what it knows. It is not `srcdoc`, in which an error doesn't say what it is.
 */
const AROUND = dataUrl(`<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${PAGE_POLICY}; frame-src data:">
<style>${PAGE_STYLES}
  body { display: flex; }
  div { padding: ${MARGIN}px; background: var(--color-bg); min-height: 100vh; box-sizing: content-box; }
  iframe { display: block; border: 0; width: 100%; height: 160px; }
</style>
<body>${FRAMES.map(({ theme, width }) => `<div style="color-scheme: ${theme}; width: ${width}px"></div>`).join("")}`);

const Report = Schema.Struct({
  height: Schema.Finite,
  problems: Schema.Array(Schema.Struct({ frame: Schema.Finite, text: Schema.String })),
});

/** Loads `url` in new frames in `AROUND`, in place of those of the page before, and answers once both have come to rest. */
const loadFrames = (url: string, limit: Duration.Input): string => `new Promise((resolve) => {
  const frames = [...document.querySelectorAll("div")].map((place) => {
    const frame = document.createElement("iframe");
    frame.sandbox = "allow-scripts";
    // What the page's media queries go by. Its colors would still be those of the system's theme, so see takeTheme.
    frame.style.colorScheme = place.style.colorScheme;
    place.replaceChildren(frame);
    return frame;
  });
  const listeners = new AbortController();
  const heights = frames.map(() => 0);
  const problems = [];
  const waiting = new Set(frames.keys());
  const missed = frames.map(() => undefined);
  const finish = () => {
    clearTimeout(timer);
    clearInterval(listening);
    listeners.abort();
    resolve({ height: Math.max(...heights), problems });
  };
  const timer = setTimeout(() => {
    for (const frame of waiting) problems.push({ frame, text: "The page did not finish loading" });
    finish();
  }, ${Duration.toMillis(limit) - 1000});
  addEventListener("securitypolicyviolation", ({ blockedURI }) => {
    const text = "The page tried to go to another address, which is not possible: " + blockedURI.slice(0, 200);
    for (const frame of frames.keys()) problems.push({ frame, text });
  }, listeners);
  const settle = (frame) => {
    if (waiting.delete(frame) && waiting.size === 0) finish();
  };
  const listening = setInterval(() => {
    for (const frame of waiting) {
      if (missed[frame] === undefined || ++missed[frame] <= ${MAX_MISSED}) continue;
      problems.push({ frame, text: "The page replaced itself with another" });
      settle(frame);
    }
  }, ${ALIVE_INTERVAL});
  addEventListener("message", ({ source, data }) => {
    const frame = frames.findIndex(({ contentWindow }) => contentWindow === source);
    if (frame === -1) return;
    missed[frame] = 0;
    if (data?._tag === "Problem" && problems.length < 100) problems.push({ frame, text: String(data.text) });
    if (data?._tag === "ArtifactResized" && Number.isFinite(data.height)) {
      heights[frame] = data.height;
      frames[frame].style.height = Math.min(4000, Math.max(24, data.height)) + "px";
    }
    if (data?._tag === "Settled") settle(frame);
  }, listeners);
  for (const frame of frames) frame.src = "${url}";
})`;

/** Each problem once, with where it is if it is in one of the frames only. */
const describeProblems = (problems: (typeof Report.Type)["problems"]): ReadonlyArray<string> => {
  const framesOf = Map.groupBy(problems, ({ text }) => text);
  return [...framesOf]
    .slice(0, MAX_PROBLEMS)
    .map(([text, found]) =>
      FRAMES.every((_, index) => found.some(({ frame }) => frame === index))
        ? text
        : `${text} (${FRAMES[found[0]!.frame]?.width}px wide)`,
    );
};

/** Ends the page, or what it does later would be taken for the next one's. */
const CLEAR = 'document.querySelectorAll("iframe").forEach((frame) => frame.remove())';

/** Two frames later what was resized is drawn. */
const DRAWN = "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))";

/**
 * Draws a page before the user sees it, in a web view without a window: the system's WebKit, the same as in the app, in
 * a process of its own. So the agent sees what it made, and a page that would freeze the app never gets there.
 */
export class ArtifactPreview extends Context.Service<
  ArtifactPreview,
  {
    /** `html` is what the agent gave. */
    take(html: string): Effect.Effect<Preview>;
  }
>()("hiramake/server/ArtifactPreview") {
  static readonly layer = Layer.effect(
    ArtifactPreview,
    Effect.gen(function* () {
      const loadLimit = yield* ArtifactLoadLimit;
      const lock = Semaphore.makeUnsafe(1);
      const closing = yield* FiberHandle.make();
      let view: Bun.WebView | undefined;

      /** Ends the process, and with it a script that never does. */
      const close = Effect.suspend(() => {
        if (view === undefined) return Effect.void;
        view = undefined;
        Bun.WebView.closeAll();
        // A view that is made at once would still go to the process that ends.
        return Effect.sleep("100 millis");
      });
      yield* Effect.addFinalizer(() => close);

      /**
       * One view for all pages, which goes nowhere again: now and then `navigate` never answers, the more often if another
       * view was just closed. For the same reason the first one gets another try.
       */
      const open = Effect.gen(function* () {
        if (view !== undefined) return view;
        const opened = yield* Effect.try(() => new Bun.WebView({ width: WIDTH, height: 600 }));
        view = opened;
        yield* Effect.tryPromise(() => opened.navigate(AROUND)).pipe(Effect.timeout(OPEN_LIMIT));
        return opened;
      }).pipe(
        Effect.onExit((exit) => (Exit.isFailure(exit) ? close : Effect.void)),
        Effect.retry({ times: 2 }),
      );

      const draw = Effect.fnUntraced(function* (html: string) {
        const url = dataUrl(artifactPage(html, HEAD));
        const view = yield* open;
        return yield* Effect.gen(function* () {
          const answer = yield* Effect.tryPromise(() => view.evaluate(loadFrames(url, loadLimit)));
          const { height, problems } = yield* Schema.decodeUnknownEffect(Report)(answer);
          const shown = Math.min(MAX_HEIGHT, Math.max(24, height));
          yield* Effect.tryPromise(() => view.resize(WIDTH, Math.ceil(shown) + 2 * MARGIN));
          yield* Effect.tryPromise(() => view.evaluate(DRAWN));
          const screenshot = yield* Effect.tryPromise(() => view.screenshot({ format: "jpeg", quality: 85 }));
          yield* Effect.tryPromise(() => view.evaluate(CLEAR));
          return Preview.Taken({
            problems: describeProblems(problems),
            screenshot: new Uint8Array(yield* Effect.promise(() => screenshot.arrayBuffer())),
            cut: height > MAX_HEIGHT,
          });
        }).pipe(
          Effect.timeout(loadLimit),
          // Nor may a page go on that nobody waits for any more.
          Effect.onExit((exit) => (Exit.isFailure(exit) ? close : Effect.void)),
          Effect.catch((error) => Effect.logDebug("A page got stuck", error).pipe(Effect.as(Preview.Stuck()))),
        );
      });

      const closeWhenIdle = FiberHandle.run(
        closing,
        close.pipe(Semaphore.withPermits(lock, 1), Effect.delay(IDLE_LIMIT)),
      );

      return ArtifactPreview.of({
        take: Effect.fn("ArtifactPreview.take")(function* (html: string) {
          return yield* draw(html).pipe(
            Effect.catch((error) =>
              Effect.logWarning("Could not draw a page", error).pipe(Effect.as(Preview.Unavailable())),
            ),
            Semaphore.withPermits(lock, 1),
            Effect.ensuring(closeWhenIdle),
          );
        }),
      });
    }),
  );
}
