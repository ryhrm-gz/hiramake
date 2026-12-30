import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import type { UsageStop } from "@hiramake/protocol";
import { timeUntil } from "../../src/components/thread/lib/usageStop";
import { UsageStopCardEvents, UsageStopCardNoDeps } from "../../src/components/thread/UsageStopCard";
import {
  ClearUsageStop,
  CommandError,
  ContinueStoppedThread,
  InterruptThread,
  SetUsageResume,
} from "../../src/services/Commands";

const stop: UsageStop = { lines: [{ window: "fiveHour", remaining: 10 }], resume: false, reached: null };
const reached = { window: "fiveHour", remaining: 10, resetsAt: null, at: "2026-12-24T09:00:00.000Z" } as const;
const props = { threadId: "t1", provider: "claude", model: null, stop, atWork: true, connected: true } as const;
const button = (name: string) => HtmlLocator.role("button", { name });
const card = HtmlLocator.role("region", { name: "Usage limit pause" });

test("the card tells where the thread stops, that it finishes up, and that it stopped", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(UsageStopCardNoDeps, props);
    const windows = [{ kind: "fiveHour" as const, models: null, usedPercent: 66, resetsAt: null }];
    s.loaded("usage", { windows, error: null })
      .expect(card)
      .toHaveText(/Pause at 10% left \(5-hour\).*24% to go/);
    s.click(button("Clear")).emitted(UsageStopCardEvents.ClearedError()).expectExact(ClearUsageStop);
    s.expect(button("Clear")).toBeDisabled();
    s.fail(ClearUsageStop, new CommandError({ message: "gone" })).emitted(
      UsageStopCardEvents.Failed({ message: "gone" }),
    );

    s.props({ ...props, stop: { ...stop, reached } })
      .expect(card)
      .toHaveText(/Wrapping up….*Force-stops after 3m/);
    s.click(button("Stop Now"))
      .emitted(UsageStopCardEvents.ClearedError())
      .expectExact(InterruptThread)
      .resolve(InterruptThread, Component.noop);

    s.props({ ...props, atWork: false, stop: { ...stop, reached } })
      .expect(card)
      .toHaveText(/Paused at 10% left \(5-hour\)/);
    s.click(button("Continue Now"))
      .emitted(UsageStopCardEvents.ClearedError())
      .expectExact(ContinueStoppedThread)
      .resolve(ContinueStoppedThread, Component.noop);
    s.click(button("Resume on Reset")).emitted(UsageStopCardEvents.ClearedError());
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", resume: true });
    s.resolve(SetUsageResume, Component.noop);

    s.props({ ...props, atWork: false, stop: { ...stop, resume: true, reached } })
      .expect(card)
      .toHaveText(/Resumes on reset/);
    s.click(button("Cancel Resume")).emitted(UsageStopCardEvents.ClearedError());
    expect(s.pending[0]?.command.args).toEqual({ threadId: "t1", resume: false });
    s.resolve(SetUsageResume, Component.noop);

    s.props({ ...props, connected: false })
      .expect(button("Clear"))
      .toBeDisabled();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("the time until a limit starts over is told in its two largest units", () => {
  const now = "2026-12-24T09:00:00.000Z";
  const until = (minutes: number) => timeUntil(new Date(Date.parse(now) + minutes * 60_000).toISOString(), now);
  expect([0, 0.5, 59, 60, 134, 1440, 3000].map(until)).toEqual([null, "1m", "59m", "1h", "2h 14m", "1d", "2d 2h"]);
});
