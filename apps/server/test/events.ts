import { Effect } from "effect";
import type { AppEvent, EventMessage, StoredEvent } from "@hiramake/protocol";

/** Follows `/events` at `url` (http), and gathers the events of the log that come. */
export const openEvents = (url: string) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const events: Array<StoredEvent> = [];
      let wake = () => {};
      const socket = new WebSocket(url.replace(/^http/, "ws"));
      socket.onmessage = ({ data }) => {
        const message: EventMessage = JSON.parse(data);
        if ("_tag" in message) return;
        events.push(message);
        wake();
      };
      await new Promise<void>((resolve, reject) => {
        socket.onopen = () => resolve();
        socket.onerror = () => reject(new Error(`No WebSocket at ${url}`));
      });
      const waitFor = async (pred: (e: AppEvent) => boolean, fromIndex = 0) => {
        for (;;) {
          for (let i = fromIndex; i < events.length; i++) {
            const hit = events[i];
            if (hit && pred(hit.event)) return hit.event;
          }
          await new Promise<void>((r) => (wake = r));
        }
      };
      return { events, waitFor, close: () => socket.close() };
    }),
    (opened) => Effect.sync(opened.close),
  );
