import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import type { UsageStop } from "@hiramake/protocol";
import { timeUntil } from "../../src/components/thread/lib/usageStop";
import { ProjectCardEvents, ProjectCardNoDeps } from "../../src/components/project/ProjectCards";
import { threadProjectOf, type ThreadProjectView } from "../../src/components/project/lib/threadProject";
import { sampleProject, sampleProjectWorkspace } from "../../src/fixtures/projects";
import { UsageStopCardEvents, UsageStopCardNoDeps } from "../../src/components/thread/UsageStopCard";
import {
  ClearUsageStop,
  CommandError,
  ContinueStoppedThread,
  InterruptThread,
  SetUsageResume,
} from "../../src/services/Commands";
import { ResumeProject, SetProjectUsageResume } from "../../src/services/ProjectCommands";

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

test("the card shows hard usage-limit pauses and unknown windows cleanly", () => {
  Effect.gen(function* () {
    const hardStop: UsageStop = {
      lines: [],
      resume: false,
      reached: { window: "fiveHour", remaining: 0, resetsAt: null, at: "2026-12-24T09:00:00.000Z" },
    };
    const s = yield* HtmlScene.make(UsageStopCardNoDeps, { ...props, atWork: false, stop: hardStop });
    s.expect(card).toHaveText(/Paused at 5-hour usage limit/);
    s.props({
      ...props,
      atWork: false,
      stop: { ...hardStop, reached: { ...hardStop.reached!, window: null } },
    })
      .expect(card)
      .toHaveText(/Paused at usage limit/);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ProjectCard shows auto-resume toggle and continue now when paused by usage", () => {
  Effect.gen(function* () {
    const project: ThreadProjectView = {
      role: "lead",
      timeline: { projectId: "p1", leadId: "lead", connected: true, threads: [], actions: [] },
      paused: "usage",
      usagePause: { resetsAt: null, resumes: false },
      limited: false,
      awaited: 0,
      timerAt: null,
      memberApprovals: [],
    };
    const region = HtmlLocator.role("region", { name: "Paused" });
    const s = yield* HtmlScene.make(ProjectCardNoDeps, project);
    s.expect(region).toHaveText(/Paused because the usage limit was reached/);
    s.click(button("Resume on Reset")).emitted(ProjectCardEvents.ClearedError());
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", resume: true });
    s.resolve(SetProjectUsageResume, Component.noop);

    s.props({ ...project, usagePause: { resetsAt: null, resumes: true } })
      .expect(region)
      .toHaveText(/Resumes on reset/);
    s.click(button("Cancel Resume")).emitted(ProjectCardEvents.ClearedError());
    expect(s.pending[0]?.command.args).toEqual({ projectId: "p1", resume: false });
    s.resolve(SetProjectUsageResume, Component.noop);

    s.click(button("Continue Now"))
      .emitted(ProjectCardEvents.ClearedError())
      .expectExact(ResumeProject)
      .resolve(ResumeProject, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("threadProjectOf reports the latest reset time among usage-stopped threads", () => {
  const early = "2026-12-24T11:00:00.000Z";
  const late = "2026-12-28T00:00:00.000Z";
  const base = sampleProjectWorkspace(sampleProject({ paused: "usage", usageResume: true }));
  const threads = new Map(base.threads);
  const a = threads.get("t-agents")!;
  const b = threads.get("t-notify")!;
  threads.set("t-agents", {
    ...a,
    usageStop: { lines: [], resume: false, reached: { window: "fiveHour", remaining: 0, resetsAt: early, at: early } },
  });
  threads.set("t-notify", {
    ...b,
    usageStop: { lines: [], resume: true, reached: { window: "weekly", remaining: 0, resetsAt: late, at: early } },
  });
  const workspace = { ...base, threads };
  expect(threadProjectOf(workspace, workspace.threads.get("lead")!, true)?.usagePause).toEqual({
    resetsAt: late,
    resumes: true,
  });
});

test("the time until a limit starts over is told in its two largest units", () => {
  const now = "2026-12-24T09:00:00.000Z";
  const until = (minutes: number) => timeUntil(new Date(Date.parse(now) + minutes * 60_000).toISOString(), now);
  expect([0, 0.5, 59, 60, 134, 1440, 3000].map(until)).toEqual([null, "1m", "59m", "1h", "2h 14m", "1d", "2d 2h"]);
});
