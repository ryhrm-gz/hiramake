import { expect, test } from "bun:test"
import type { AppEvent, StoredEvent } from "@hiramake/protocol"
import { at } from "../src/renderer/fixtures/workspace"
import { applyToTimeline, type TimelineItem } from "../src/renderer/state/Timeline"

const log = (...events: ReadonlyArray<AppEvent>): ReadonlyArray<StoredEvent> =>
  events.map((event, i) => ({ seq: i + 1, at: at(i + 1), event }))

const turn = { threadId: "t1", turnId: "turn-1" }
const events = log(
  { _tag: "ThreadStarted", threadId: "t1", projectId: "p1", provider: "claude", cwd: "/repo" },
  { _tag: "TurnStarted", ...turn, text: "go" },
  { _tag: "SessionRebuilt", threadId: "t1" },
  { _tag: "ThinkingDelta", ...turn, text: "Hm" },
  { _tag: "MessageDelta", ...turn, text: "Main" },
  { _tag: "MessageDelta", ...turn, text: "Sub", parentToolUseId: "tu-agent" },
  { _tag: "MessageCompleted", ...turn, text: "Main, done" },
  { _tag: "ToolStarted", ...turn, toolUseId: "tu-1", name: "Read", input: {} },
  { _tag: "ToolCompleted", ...turn, toolUseId: "tu-1", isError: false, output: "ok" },
  { _tag: "TurnCompleted", ...turn, status: "completed" },
  { _tag: "TurnStarted", ...turn, turnId: "turn-2", text: "again" },
  { _tag: "MessageDelta", ...turn, turnId: "turn-2", text: "Par" },
  { _tag: "ThreadStopped", threadId: "t1" },
)

test("a timeline is the same whether its events come at once or one by one", () => {
  const once = applyToTimeline([], events)
  const oneByOne = events.reduce<ReadonlyArray<TimelineItem>>((items, stored) => applyToTimeline(items, [stored]), [])
  expect(once).toEqual(oneByOne)
  expect(once.map((item) => "text" in item ? item.text : item._tag)).toEqual([
    "go",
    "SessionRebuilt",
    "Hm",
    "Main, done",
    "Sub",
    "ToolCall",
    "TurnSummary",
    "again",
    "Par",
  ])
  expect(once.filter((item) => "streaming" in item && item.streaming)).toEqual([])
})

test("items an event doesn't touch stay the same objects, and one that shows nothing changes nothing", () => {
  const before = applyToTimeline([], events.slice(0, 5))
  const after = applyToTimeline(before, log({ _tag: "MessageDelta", ...turn, text: " more" }))
  expect(after.slice(0, 3).every((item, i) => item === before[i])).toBe(true)
  expect(after[3]).toMatchObject({ text: "Main more", streaming: true })
  expect(before[3]).toMatchObject({ text: "Main" })
  expect(applyToTimeline(before, log({ _tag: "ModelChanged", threadId: "t1", model: "opus" }))).toBe(before)
})
