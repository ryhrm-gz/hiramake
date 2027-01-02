import { expect, test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Collapsible } from "effect/ui/kit";
import { Locator } from "effect/ui/testing";
import {
  INITIAL_VISIBLE_ENTRIES,
  ThreadTimeline,
  TimelineEvents,
  TimelineList,
} from "../../src/components/thread/Timeline";
import { TimelineItemEvents, TimelineItemMessage, TimelineItemView } from "../../src/components/thread/TimelineItem";
import { KeepAtEnd } from "../../src/components/thread/lib/KeepAtEnd";
import { ObserveNearViewport } from "../../src/components/thread/lib/ObserveNearViewport";
import { assistantMessage, thinking, toolCall, userMessage } from "../../src/fixtures/workspace";
import { childProps, hasChild, nth, pressedFold } from "./lib/scene";

const list = { provider: "claude", cwd: "/repo", mentionable: [], activeTurnId: null, steps: {}, shown: true } as const;
const latest = HtmlLocator.role("button", { name: "Scroll to latest" });

test("TimelineList shows what to do in an empty thread, until its first message", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineList, { ...list, items: [] });
    const hint = Locator.text("Send a message below to get started.");
    s.expectMount(KeepAtEnd({ returns: 0 }))
      .expect(hint)
      .toExist();
    const first = userMessage("First prompt");
    s.props({ ...list, items: [first] })
      .expect(hint)
      .toBeAbsent();
    expect(hasChild(s, TimelineItemView, first.id)).toBe(true);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineList leaves an empty thread of a project blank, as its agent begins by itself", () => {
  const project = { projectId: "p1", leadId: "lead", connected: true, threads: [], actions: [] };
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineList, { ...list, items: [], project });
    s.expectMount(KeepAtEnd({ returns: 0 }))
      .expect(Locator.text("Send a message below to get started."))
      .toBeAbsent();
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
  const rising = Locator.className("*:not-data-in-place:starting:opacity-0");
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

test("TimelineList windows long threads by start id, keeps reading anchor on append and hide, and resets on latest", () => {
  const total = INITIAL_VISIBLE_ENTRIES + 25;
  const items = Array.from({ length: total }, (_, i) => userMessage(`Msg ${i + 1}`, { id: `m-${i + 1}` }));
  const firstVisible = `m-${25 + 1}`;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineList, { ...list, items });
    s.expectMount(KeepAtEnd({ returns: 0 })).expectMount(ObserveNearViewport({ rootMargin: "400px 0px" }));
    expect(hasChild(s, TimelineItemView, "m-1")).toBe(false);
    expect(hasChild(s, TimelineItemView, firstVisible)).toBe(true);
    expect(hasChild(s, TimelineItemView, `m-${total}`)).toBe(true);
    s.expect(Locator.attr("data-earlier-sentinel")).toExist();

    // Appending new agent replies never drops the entry at the top of the current window.
    const appended = [...items, assistantMessage("Extra", { id: "m-extra" })];
    s.props({ ...list, items: appended });
    expect(hasChild(s, TimelineItemView, firstVisible)).toBe(true);
    expect(hasChild(s, TimelineItemView, "m-extra")).toBe(true);

    // Reaching the top sentinel loads earlier entries.
    s.mounted(ObserveNearViewport, true);
    expect(hasChild(s, TimelineItemView, "m-1")).toBe(true);
    s.expect(Locator.attr("data-earlier-sentinel")).toBeAbsent();

    // Hiding for a subagent or delegate keeps the loaded reading window intact.
    s.props({ ...list, items: appended, shown: false }).props({ ...list, items: appended, shown: true });
    expect(hasChild(s, TimelineItemView, "m-1")).toBe(true);

    // Returning to latest trims back to the initial trailing window.
    s.mounted(KeepAtEnd, false)
      .click(latest)
      .expectMount(KeepAtEnd({ returns: 1 }))
      .expectMount(ObserveNearViewport({ rootMargin: "400px 0px" }));
    expect(hasChild(s, TimelineItemView, "m-1")).toBe(false);
    expect(hasChild(s, TimelineItemView, "m-extra")).toBe(true);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ThreadTimeline loads the thread's items, and draws the list once they are here", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadTimeline, {
      threadId: "t1",
      provider: "claude",
      mentionable: [],
      cwd: "/repo",
      activeTurnId: null,
      subagent: null,
      shown: true,
    });
    s.expect(HtmlLocator.role("status")).toHaveText("Loading thread…");
    const items = [userMessage("First prompt")];
    s.loaded("items", items).expect(HtmlLocator.role("status")).toBeAbsent();
    expect(childProps(s, TimelineList)).toEqual({
      threadId: "t1",
      items,
      provider: "claude",
      mentionable: [],
      cwd: "/repo",
      activeTurnId: null,
      steps: {},
      files: [],
      shown: true,
    });
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ThreadTimeline takes a subagent that is done to be at work no more, though the turn goes on", () => {
  const call = (status: "running" | "completed") =>
    toolCall("Agent", { description: "Look", prompt: "Look" }, { toolUseId: "agent", status, output: null });
  const said = assistantMessage("Found it.", { parentToolUseId: "agent" });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadTimeline, {
      threadId: "t1",
      provider: "claude",
      mentionable: [],
      cwd: "/repo",
      activeTurnId: "turn-1",
      subagent: "agent",
      shown: true,
    });
    const turns = () => ["own", "subagent:agent"].map((key) => childProps(s, TimelineList, key).activeTurnId);
    s.loaded("items", [userMessage("go"), call("running"), said]);
    expect(turns()).toEqual(["turn-1", "turn-1"]);
    s.loaded("items", [userMessage("go"), call("completed"), said]);
    expect(turns()).toEqual(["turn-1", null]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView renders Markdown, thinking cards, and who a subagent's message is from", () => {
  const items = [
    thinking("Inspecting workspace first"),
    assistantMessage("# Summary\n\n- Check [docs](https://example.com)\n\n```ts\nconst x = 1\n```\n\n<div>raw</div>"),
    assistantMessage("Subagent **result**", { parentToolUseId: "tu-agent" }),
  ] as const;

  Effect.gen(function* () {
    const thinkingScene = yield* HtmlScene.make(TimelineItemView, {
      item: items[0],
      provider: "claude",
      mentionable: [],
      cwd: "/repo",
    });
    thinkingScene
      .expect(Locator.text("Thinking process"))
      .toExist()
      .expect(Locator.text("Inspecting workspace first"))
      .toExist();

    const assistantScene = yield* HtmlScene.make(TimelineItemView, {
      item: items[1],
      provider: "claude",
      mentionable: [],
      cwd: "/repo",
    });
    assistantScene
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
      mentionable: [],
      cwd: "/repo",
    });
    subagentMsgScene.expect(Locator.testId("msg-role")).toHaveText("Subagent");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView draws a tool call's input and output only while its fold is open", () => {
  const item = toolCall("Bash", { command: "bun test" }, { output: "12 pass" });

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, { item, provider: "claude", cwd: "/repo", mentionable: [] });
    s.expect(Locator.testId("tool-summary-preview"))
      .toHaveText("$ bun test")
      .expect(Locator.testId("tool-bash-command"))
      .toBeAbsent()
      .expect(Locator.text("12 pass"))
      .toBeAbsent()
      .childEmit(Collapsible, pressedFold(true))
      .expect(Locator.testId("tool-bash-command"))
      .toExist()
      .expect(Locator.text("12 pass"))
      .toExist()
      .childEmit(Collapsible, pressedFold(false))
      .expect(Locator.testId("tool-bash-command"))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a reply's words fade in as they come, and those that are there stay as they are", () => {
  const reply = (text: string, seconds: string, streaming = true) => ({
    item: assistantMessage(text, { id: "reply", streaming, at: `2026-12-13T10:00:${seconds}Z` }),
    provider: "claude" as const,
    mentionable: [],
    cwd: "/repo",
  });
  const writing = Locator.text("Responding");

  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, reply("Two files", "01.000"));
    const fading = () => s.all(Locator.attr("class", /starting:opacity-0/)).map((word) => Locator.textOf(word));
    // What was there when the reply was first shown is just there.
    expect(fading()).toEqual([]);

    s.props(reply("Two files changed", "02.000"));
    expect(fading()).toEqual([" ", "changed"]);

    // The piece before goes on without being told to again.
    s.props(reply("Two files changed today", "02.100"));
    expect(fading()).toEqual([" ", "today"]);
    s.expect(Locator.text("changed")).toExist();

    // It is over: the mark leaves with the last words, and then the text is as plain as any other.
    s.props(reply("Two files changed today", "02.200", false))
      .expect(writing)
      .toExist()
      .subscription("arrival", TimelineItemMessage.FinishedArrival())
      .expect(writing)
      .toBeAbsent()
      .expect(Locator.text("Two files changed today"))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView safely renders incomplete Markdown code fences during streaming", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, {
      item: assistantMessage("Here is partial code:\n```ts\nconst partial = 42", { streaming: true }),
      provider: "claude",
      mentionable: [],
      cwd: "/repo",
    });
    s.expect(Locator.text("const partial = 42")).toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView shows the skill a message starts with as a chip", () => {
  const chip = Locator.testId("skill-chip");
  const props = { provider: "claude", cwd: "/repo", mentionable: [] } as const;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, {
      ...props,
      item: userMessage("/review src を見て\n\n> a\n\nb"),
    });
    s.expect(chip)
      .toHaveText("/review")
      .expect(HtmlLocator.role("article"))
      .toHaveText(/\/review src を見て/)
      .props({ ...props, item: userMessage("run /review") })
      .expect(chip)
      .toBeAbsent()
      .props({ ...props, item: userMessage("> /review\n\n/review") })
      .expect(chip)
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineItemView renders Markdown tables, lists, and blockquotes with CSS classes", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, {
      item: assistantMessage(
        [
          "> Important note",
          "",
          "- First item",
          "- Second item",
          "",
          "| Name | Status |",
          "| :--- | ---: |",
          "| build | ok |",
        ].join("\n"),
      ),
      provider: "claude",
      mentionable: [],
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
      item: assistantMessage(
        [
          "See :Foo[bar] and [App.ts](src/App.ts).",
          ":::note\nKeep this\n:::",
          "::before",
          "![Chart](https://example.com/chart.png) ![Local](out/local.png)",
        ].join("\n\n"),
      ),
      provider: "claude",
      mentionable: [],
      cwd: "/repo",
    });
    for (const text of [":Foo[bar]", "App.ts", ":::note", "Keep this", "::before", "Local"]) {
      s.expect(Locator.text(text, { exact: false })).toExist();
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
      item: assistantMessage("- [x] Done\n- [ ] Open\n\n[docs](https://effect.website) and [run](javascript:run)"),
      provider: "claude",
      mentionable: [],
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
      .expect(Locator.text("run", { exact: false }))
      .toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

const itemProps = { provider: "claude", cwd: "/repo", mentionable: [] } as const;

test("a message has a chip for a thread that it names, which opens it, unless that is gone", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, {
      ...itemProps,
      item: userMessage("@thread:t2 と @thread:t3 を読んで"),
      threads: [{ threadId: "t2", title: "Fix it", provider: "claude" }],
    });
    s.expect(Locator.text("を読んで", { exact: false })).toExist();
    s.click(HtmlLocator.role("button", { name: "Fix it" })).emitted(
      TimelineItemEvents.OpenedThread({ threadId: "t2" }),
    );
    expect(s.all(Locator.testId("thread-chip"))).toHaveLength(2);
    expect(s.all(HtmlLocator.role("button"))).toHaveLength(1);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a message shows which thread a forwarded reply is from, and the reply as Markdown", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, {
      ...itemProps,
      item: userMessage("> @thread:t2\n> ## Done\n>\n> - one\n\nCheck it"),
      threads: [{ threadId: "t2", title: "Fix it", provider: "claude" }],
    });
    s.expect(HtmlLocator.role("heading", { name: "Done" })).toExist();
    s.click(HtmlLocator.role("button", { name: 'Forwarded from "Fix it"' })).emitted(
      TimelineItemEvents.OpenedThread({ threadId: "t2" }),
    );
    s.props({ ...itemProps, item: userMessage("> @thread:t2\n> Done") });
    s.expect(Locator.text("Forwarded from another thread")).toExist().expect(HtmlLocator.role("button")).toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a message has a chip for a terminal that it names, by its title while that is known", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(TimelineItemView, {
      ...itemProps,
      item: userMessage("@terminal:run-dev と @terminal:terminal-4 を見て"),
      terminals: [{ name: "run-dev", title: "Run: dev", run: "running" }],
    });
    expect(s.all(Locator.testId("terminal-chip"))).toHaveLength(2);
    s.expect(Locator.text("Run: dev")).toExist().expect(Locator.text("Terminal")).toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a message shows what was selected in a terminal, and of a long selection only the start until it is opened", () => {
  Effect.gen(function* () {
    const quote = Locator.testId("terminal-quote");
    const s = yield* HtmlScene.make(TimelineItemView, {
      ...itemProps,
      item: userMessage("> @terminal:terminal-1\n> 1 fail\n>   at a.ts\n\nWhy?"),
      terminals: [{ name: "terminal-1", title: "Terminal", run: null }],
    });
    s.expect(quote).toHaveText("Terminal1 fail at a.ts").expect(Locator.tag("details")).toBeAbsent();
    s.props({ ...itemProps, item: userMessage("> @terminal:terminal-1\n> a\n> b\n> c\n> d\n> e") });
    s.expect(Locator.tag("summary")).toHaveText(/2 more lines/);
    expect(s.all(Locator.tag("pre"))).toHaveLength(2);
  }).pipe(Effect.scoped, Effect.runSync);
});

const rewind = HtmlLocator.role("button", { name: "Rewind to here" });

test("a message has a button that takes the thread back to before it, where that can be done", () => {
  Effect.gen(function* () {
    const props = { provider: "claude", cwd: "/repo", mentionable: [] } as const;
    const item = userMessage("Fix the bug", { turnId: "turn-2" });
    const s = yield* HtmlScene.make(TimelineItemView, { ...props, item });
    s.expect(rewind)
      .toBeAbsent()
      .props({ ...props, item, rewindable: true })
      .click(rewind)
      .emitted(TimelineItemEvents.RequestedRewind({ turnId: "turn-2", text: "Fix the bug" }));
    // Only a message can be gone back to.
    s.props({ ...props, item: assistantMessage("Done"), rewindable: true })
      .expect(rewind)
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("TimelineList lets the thread go back only to a message that began a turn, and not while one runs", () => {
  const began = userMessage("First");
  const others = [
    userMessage("and this", { steered: true }),
    userMessage("from another", { fromThread: "t0" }),
    userMessage("for a delegate", { delegated: true }),
    userMessage("# コミット", { gitAction: "commit" }),
  ];
  const rewindableOf = (s: Parameters<typeof childProps>[0], id: string) =>
    childProps(s, TimelineItemView, id).rewindable === true;
  Effect.gen(function* () {
    const items = [began, ...others];
    const s = yield* HtmlScene.make(TimelineList, { ...list, items, rewindable: true });
    expect(items.map(({ id }) => rewindableOf(s, id))).toEqual([true, false, false, false, false]);
    s.expectMount(KeepAtEnd({ returns: 0 }))
      .childEmit(
        TimelineItemView,
        began.id,
        TimelineItemEvents.RequestedRewind({ turnId: began.turnId, text: "First" }),
      )
      .emitted(TimelineEvents.RequestedRewind({ turnId: began.turnId, text: "First" }));

    s.props({ ...list, items, rewindable: true, activeTurnId: "turn-1" });
    expect(rewindableOf(s, began.id)).toBe(false);
    s.props({ ...list, items });
    expect(rewindableOf(s, began.id)).toBe(false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a reply's files are buttons that open them, once the files of the folder are read", () => {
  const reply = assistantMessage("`Git.ts:15-18` と `bun test` を見てください。");
  const props = {
    threadId: "t1",
    provider: "claude",
    cwd: "/repo",
    activeTurnId: null,
    subagent: null,
    mentionable: [],
    shown: true,
  } as const;
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ThreadTimeline, props);
    s.loaded("items", [reply]);
    const listed = () => childProps(s, TimelineList).files;
    expect(listed()).toEqual([]);
    s.loaded("files", { files: ["src/git/Git.ts"], outside: [] });
    expect(listed()).toEqual(["src/git/Git.ts"]);
    const reference = { text: "Git.ts:15-18", file: "src/git/Git.ts", lines: { from: 15, to: 18 } };
    s.childEmit(TimelineList, "own", TimelineEvents.OpenedFile({ reference })).emitted(
      TimelineEvents.OpenedFile({ reference }),
    );

    const items = yield* HtmlScene.make(TimelineList, { ...list, items: [reply], files: ["src/git/Git.ts"] });
    items.expectMount(KeepAtEnd({ returns: 0 }));
    expect(childProps(items, TimelineItemView, reply.id).files).toEqual([reference]);
    const item = yield* HtmlScene.make(TimelineItemView, { ...list, item: reply, files: [reference] });
    item
      .click(HtmlLocator.role("button", { name: "Git.ts:15-18" }))
      .emitted(TimelineItemEvents.OpenedFile({ reference }))
      .expect(HtmlLocator.role("button", { name: "bun test" }))
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});
