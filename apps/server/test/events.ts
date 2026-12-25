import { Effect } from "effect";
import { Sse } from "effect/encoding";
import type { AppEvent, EventMessage, StoredEvent } from "@hiramake/protocol";

/** Follows `/events` at `url` (http), and gathers the events of the log that come. */
export const openEvents = (url: string) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const events: Array<StoredEvent> = [];
      let news = Promise.withResolvers<void>();
      const controller = new AbortController();
      const parser = Sse.makeParser((event) => {
        if (event._tag !== "Event") return;
        const message: EventMessage = JSON.parse(event.data);
        if ("_tag" in message) return;
        events.push(message);
        news.resolve();
        news = Promise.withResolvers();
      });
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`No events at ${url}: ${response.status}`);
      const ended = (async () => {
        for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) parser.feed(chunk);
        throw new Error(`The events at ${url} ended`);
      })();
      // Only a wait has to know.
      ended.catch(() => {});
      async function waitFor<E extends AppEvent>(pred: (e: AppEvent) => e is E, fromIndex?: number): Promise<E>;
      async function waitFor(pred: (e: AppEvent) => boolean, fromIndex?: number): Promise<AppEvent>;
      async function waitFor(pred: (e: AppEvent) => boolean, fromIndex = 0) {
        for (;;) {
          for (let i = fromIndex; i < events.length; i++) {
            const hit = events[i];
            if (hit && pred(hit.event)) return hit.event;
          }
          await Promise.race([news.promise, ended]);
        }
      }
      return { events, waitFor, close: () => controller.abort() };
    }),
    (opened) => Effect.sync(opened.close),
  );
