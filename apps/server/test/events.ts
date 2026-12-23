import { Effect } from "effect";
import { Sse } from "effect/encoding";
import type { AppEvent, EventMessage, StoredEvent } from "@hiramake/protocol";

/** Follows `/events` at `url` (http), and gathers the events of the log that come. */
export const openEvents = (url: string) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const events: Array<StoredEvent> = [];
      let wake = () => {};
      const controller = new AbortController();
      const parser = Sse.makeParser((event) => {
        if (event._tag !== "Event") return;
        const message: EventMessage = JSON.parse(event.data);
        if ("_tag" in message) return;
        events.push(message);
        wake();
      });
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`No events at ${url}: ${response.status}`);
      (async () => {
        for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) parser.feed(chunk);
      })().catch(() => {});
      const waitFor = async (pred: (e: AppEvent) => boolean, fromIndex = 0) => {
        for (;;) {
          for (let i = fromIndex; i < events.length; i++) {
            const hit = events[i];
            if (hit && pred(hit.event)) return hit.event;
          }
          await new Promise<void>((r) => (wake = r));
        }
      };
      return { events, waitFor, close: () => controller.abort() };
    }),
    (opened) => Effect.sync(opened.close),
  );
