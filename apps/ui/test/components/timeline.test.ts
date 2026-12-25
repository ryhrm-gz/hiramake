import { expect, test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { ThreadTimeline, TimelineList } from "../../src/components/thread/Timeline";
import { TimelineItemView } from "../../src/components/thread/TimelineItem";
import { KeepAtEnd } from "../../src/components/thread/lib/KeepAtEnd";
import { assistantMessage } from "../../src/fixtures/workspace";
import { userMessage } from "./lib/builders";
import { childProps, hasChild, nth, toolCallFold } from "./lib/scene";

const list = { provider: "claude", cwd: "/repo", activeTurnId: null } as const;
const latest = HtmlLocator.role("button", { name: "最新へ移動" });

test("TimelineList shows what to do in an empty thread, until its first message", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineList, { ...list, items: [] });
    const hint = Locator.text("下の入力欄からメッセージを送って作業を開始してください。");
    s.expectMount(KeepAtEnd({ returns: 0 })).expect(hint).toExist();
    const first = userMessage("First prompt");
    s.props({ ...list, items: [first] })
      .expect(hint)
      .toBeAbsent();
    expect(hasChild(s, TimelineItemView, first.id)).toBe(true);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineList goes back to its end for a message of the user's, not for what the agent says", () => {
  const [first, answer, second] = [userMessage("First"), assistantMessage("Answer"), userMessage("Second")];
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineList, { ...list, items: [first] });
    s.expectMount(KeepAtEnd({ returns: 0 }))
      .props({ ...list, items: [first, answer] })
      .expectMount(KeepAtEnd({ returns: 0 }))
      .props({ ...list, items: [first, answer, second] })
      .expectMount(KeepAtEnd({ returns: 1 }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineList has a button back to its end while that is out of view", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineList, { ...list, items: [userMessage("First")] });
    s.expect(latest)
      .toBeAbsent()
      .mounted(KeepAtEnd, false)
      .click(latest)
      .expectMount(KeepAtEnd({ returns: 1 }))
      .mounted(KeepAtEnd, true)
      .expect(latest)
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineList lets entries rise only once they arrive in a conversation that is open", () => {
  const rising = Locator.className("*:starting:opacity-0");
  const [first, second, third] = [userMessage("First"), userMessage("Second"), userMessage("Third")];
  Effect.gen(function* () {
    const opened = yield* HtmlScene.make(TimelineList, { ...list, items: [first, second] });
    opened
      .expectMount(KeepAtEnd({ returns: 0 }))
      .expect(rising)
      .toBeAbsent()
      .props({ ...list, items: [first, second, third] })
      .expect(rising)
      .toExist();

    // A new thread is first shown with the message that was just sent.
    const started = yield* HtmlScene.make(TimelineList, { ...list, items: [first] });
    started
      .expectMount(KeepAtEnd({ returns: 0 }))
      .expect(rising)
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ThreadTimeline loads the thread's items, and draws the list once they are here", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadTimeline, {
      threadId: "t1",
      provider: "claude",
      cwd: "/repo",
      activeTurnId: null,
    });
    s.expect(HtmlLocator.role("status")).toHaveText("会話を読み込み中…");
    const items = [userMessage("First prompt")];
    s.loaded("items", items).expect(HtmlLocator.role("status")).toBeAbsent();
    expect(childProps(s, TimelineList)).toEqual({
      items,
      provider: "claude",
      cwd: "/repo",
      activeTurnId: null,
    });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView renders Markdown, thinking cards, and subagent badges", () => {
  const items = [
    {
      _tag: "Thinking",
      id: "seq-2",
      turnId: "turn-1",
      text: "Inspecting workspace first",
      streaming: false,
      parentToolUseId: null,
      at: "2026-12-13T10:00:02.000Z",
    },
    {
      _tag: "AssistantMessage",
      id: "seq-3",
      turnId: "turn-1",
      text: "# Summary\n\n- Check [docs](https://example.com)\n\n```ts\nconst x = 1\n```\n\n<div>raw</div>",
      streaming: false,
      parentToolUseId: null,
      at: "2026-12-13T10:00:03.000Z",
    },
    {
      _tag: "AssistantMessage",
      id: "seq-4",
      turnId: "turn-1",
      text: "Subagent **result**",
      streaming: false,
      parentToolUseId: "tu-agent",
      at: "2026-12-13T10:00:04.000Z",
    },
    {
      _tag: "ToolCall",
      id: "seq-5",
      turnId: "turn-1",
      toolUseId: "tu-sub-1",
      name: "Read",
      inputJson: "{}",
      status: "completed",
      output: "ok",
      parentToolUseId: "tu-agent",
      at: "2026-12-13T10:00:05.000Z",
    },
  ] as const;

  Effect.gen(function* () {
    const thinkingScene = yield* HtmlScene.make(TimelineItemView, {
      item: items[0],
      provider: "claude",
      cwd: "/repo",
    });
    thinkingScene
      .expect(Locator.text("思考プロセス"))
      .toExist()
      .expect(Locator.text("Inspecting workspace first"))
      .toExist();

    const assistantScene = yield* HtmlScene.make(TimelineItemView, {
      item: items[1],
      provider: "claude",
      cwd: "/repo",
    });
    assistantScene
      .expect(HtmlLocator.role("heading", { name: "Summary" }))
      .toExist()
      .expect(HtmlLocator.role("heading", { name: "Summary" }))
      .toHaveAttribute("class", /\S/)
      .expect(Locator.testId("md-code-header"))
      .toHaveText("ts")
      .expect(HtmlLocator.role("link", { name: "docs" }))
      .toHaveAttributes({
        href: "https://example.com",
        target: "_blank",
        rel: "noopener noreferrer",
      });

    const subagentMsgScene = yield* HtmlScene.make(TimelineItemView, {
      item: items[2],
      provider: "claude",
      cwd: "/repo",
    });
    subagentMsgScene.expect(Locator.text("Subagent")).toExist();

    const subagentToolScene = yield* HtmlScene.make(TimelineItemView, {
      item: items[3],
      provider: "claude",
      cwd: "/repo",
    });
    subagentToolScene.expect(Locator.testId("badge-subagent")).toHaveText("subagent");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView draws a tool call's input and output only while its fold is open", () => {
  const item = {
    _tag: "ToolCall",
    id: "seq-1",
    turnId: "turn-1",
    toolUseId: "tu-bash",
    name: "Bash",
    inputJson: JSON.stringify({ command: "bun test" }),
    status: "completed",
    output: "12 pass",
    parentToolUseId: null,
    at: "2026-12-13T10:00:01.000Z",
  } as const;

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, { item, provider: "claude", cwd: "/repo" });
    s.expect(Locator.testId("tool-summary-preview"))
      .toHaveText("$ bun test")
      .expect(Locator.testId("tool-bash-command"))
      .toBeAbsent()
      .expect(Locator.text("12 pass"))
      .toBeAbsent()
      .fire(toolCallFold, "toggle", { open: true })
      .expect(Locator.testId("tool-bash-command"))
      .toExist()
      .expect(Locator.text("12 pass"))
      .toExist()
      .fire(toolCallFold, "toggle", { open: false })
      .expect(Locator.testId("tool-bash-command"))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView safely renders incomplete Markdown code fences during streaming", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, {
      item: {
        _tag: "AssistantMessage",
        id: "seq-2",
        turnId: "turn-1",
        text: "Here is partial code:\n```ts\nconst partial = 42",
        streaming: true,
        parentToolUseId: null,
        at: "2026-12-13T10:00:02.000Z",
      },
      provider: "claude",
      cwd: "/repo",
    });
    s.expect(Locator.text("const partial = 42")).toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView renders Markdown tables, lists, and blockquotes with CSS classes", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, {
      item: {
        _tag: "AssistantMessage",
        id: "seq-2",
        turnId: "turn-1",
        text: [
          "> Important note",
          "",
          "- First item",
          "- Second item",
          "",
          "| Name | Status |",
          "| :--- | ---: |",
          "| build | ok |",
        ].join("\n"),
        streaming: false,
        parentToolUseId: null,
        at: "2026-12-13T10:00:02.000Z",
      },
      provider: "claude",
      cwd: "/repo",
    });
    s.expect(HtmlLocator.role("blockquote"))
      .toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("list"))
      .toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("table"))
      .toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("columnheader", { name: "Name" }))
      .toHaveAttribute("class", /\S/)
      .expect(HtmlLocator.role("cell", { name: "ok" }))
      .toHaveAttribute("class", /\S/);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView keeps all of a reply's text, and links only to where a browser can go", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, {
      item: {
        _tag: "AssistantMessage",
        id: "seq-2",
        turnId: "turn-1",
        text: [
          "See :Foo[bar] and [App.ts](src/App.ts).",
          ":::note\nKeep this\n:::",
          "::before",
          "![Chart](https://example.com/chart.png) ![Local](out/local.png)",
        ].join("\n\n"),
        streaming: false,
        parentToolUseId: null,
        at: "2026-12-13T10:00:02.000Z",
      },
      provider: "claude",
      cwd: "/repo",
    });
    for (const text of [":Foo[bar]", "App.ts", ":::note", "Keep this", "::before", "Local"]) {
      s.expect(Locator.text(text)).toExist();
    }
    s.expect(HtmlLocator.role("img"))
      .toBeAbsent()
      .expect(HtmlLocator.role("link"))
      .toHaveCount(1)
      .expect(HtmlLocator.role("link", { name: "Chart" }))
      .toHaveAttribute("href", "https://example.com/chart.png");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView renders Markdown task lists, and no link that could run something", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, {
      item: {
        _tag: "AssistantMessage",
        id: "seq-2",
        turnId: "turn-1",
        text: "- [x] Done\n- [ ] Open\n\n[docs](https://effect.website) and [run](javascript:run)",
        streaming: false,
        parentToolUseId: null,
        at: "2026-12-13T10:00:02.000Z",
      },
      provider: "claude",
      cwd: "/repo",
    });
    const checkbox = HtmlLocator.role("checkbox");
    s.expect(checkbox)
      .toHaveCount(2)
      .expect(nth(checkbox, 0))
      .toBeChecked()
      .expect(nth(checkbox, 1))
      .toBeChecked(false)
      .expect(nth(checkbox, 0))
      .toBeDisabled()
      .expect(HtmlLocator.role("link"))
      .toHaveCount(1)
      .expect(HtmlLocator.role("link", { name: "docs" }))
      .toHaveAttribute("rel", "noopener noreferrer")
      .expect(Locator.text("run"))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});
