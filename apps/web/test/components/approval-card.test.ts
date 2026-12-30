import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlCommand } from "effect/ui/html";
import { Checkbox, RadioGroup, RadioGroupEvents } from "effect/ui/kit";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { CommandError, RespondToApproval } from "../../src/services/Commands";
import { ApprovalCardNoDeps } from "../../src/components/thread/ApprovalCard";
import { ApprovalCardEvents } from "../../src/components/thread/lib/ApprovalCardModel";
import type { Elicitation } from "@hiramake/protocol";
import { approval } from "../../src/fixtures/workspace";
import { nth, toggled } from "./lib/scene";

test("ApprovalCard supports allow/deny with reason and emits Failed/ClearedError", () => {
  const bashApproval = approval("Bash", { command: "rm -rf tmp" }, { requestId: "req-1" });
  const writeApproval = approval("Write", { path: "a.txt" }, { requestId: "req-2" });

  Effect.gen(function* () {
    const denyScene = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: bashApproval,
      connected: true,
    });
    denyScene
      .click(HtmlLocator.role("button", { name: "Deny with a reason" }))
      .resolve(HtmlCommand.Focus, { found: true })
      .type(HtmlLocator.role("textbox", { name: "Reason for denying Bash" }), "Too risky")
      .submit(HtmlLocator.role("form", { name: "Reason for denying Bash" }))
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError());
    expect(denyScene.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-1",
      decision: "deny",
      message: "Too risky",
    });
    denyScene.resolve(RespondToApproval, Component.noop);

    const allowScene = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: writeApproval,
      connected: true,
    });
    allowScene
      .click(HtmlLocator.role("button", { name: "Allow" }))
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError());
    expect(allowScene.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-2",
      decision: "allow",
      message: null,
    });
    allowScene
      .fail(RespondToApproval, new CommandError({ message: "deny error" }))
      .emitted(ApprovalCardEvents.Failed({ message: "deny error" }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ApprovalCard renders choice-based permission option buttons and dispatches selected optionId", () => {
  const approvalOne = {
    requestId: "req-opts-1",
    toolName: "Bash",
    inputJson: JSON.stringify({ command: "git status" }),
    reason: "Run git command",
    options: [
      { id: "allow_once", label: "今回のみ許可", kind: "allow_once" },
      {
        id: "allow_always",
        label: "このセッションで許可",
        kind: "allow_always",
        description: "Bash(git:*)",
      },
      { id: "deny", label: "拒否", kind: "reject_once" },
    ],
    at: "2026-12-13T10:00:01.000Z",
  } as const;
  const approvalTwo = {
    requestId: "req-opts-2",
    toolName: "run_command",
    inputJson: JSON.stringify({ CommandLine: "curl https://example.com" }),
    reason: null,
    options: [
      { id: "acp-allow", label: "今回のみ許可", kind: "allow_once" },
      { id: "acp-reject-always", label: "常に拒否", kind: "reject_always" },
    ],
    at: "2026-12-13T10:00:02.000Z",
  } as const;

  Effect.gen(function* () {
    const s1 = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: approvalOne,
      connected: true,
    });

    s1.expect(Locator.testId("approval-option-hints"))
      .toHaveText(/このセッションで許可: Bash\(git:\*\)/)
      .expect(HtmlLocator.role("button", { name: "今回のみ許可" }))
      .toExist()
      .click(HtmlLocator.role("button", { name: "このセッションで許可" }))
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError());
    expect(s1.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-opts-1",
      decision: "allow",
      message: null,
      optionId: "allow_always",
    });
    s1.resolve(RespondToApproval, Component.noop);

    const s2 = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: approvalTwo,
      connected: true,
    });

    s2.click(HtmlLocator.role("button", { name: "Deny with a reason" }))
      .resolve(HtmlCommand.Focus, { found: true })
      .type(HtmlLocator.role("textbox", { name: "Reason for denying run_command" }), "Block external curl")
      .submit(HtmlLocator.role("form", { name: "Reason for denying run_command" }))
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError());
    expect(s2.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-opts-2",
      decision: "deny",
      message: "Block external curl",
      optionId: "acp-reject-always",
    });
    s2.resolve(RespondToApproval, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ApprovalCard asks for a reason only when the user wants to give one, and forgets it when they don't", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: approval("Bash", { command: "ls" }, { requestId: "req-1" }),
      connected: true,
    });
    const open = HtmlLocator.role("button", { name: "Deny with a reason" });
    const reason = HtmlLocator.role("textbox", { name: "Reason for denying Bash" });
    s.expect(reason)
      .toBeAbsent()
      .click(open)
      .expectExact(HtmlCommand.Focus)
      .resolve(HtmlCommand.Focus, { found: true })
      // Nothing can be allowed by mistake meanwhile
      .expect(HtmlLocator.role("button", { name: "Allow" }))
      .toBeAbsent()
      .type(reason, "Too risky")
      .click(HtmlLocator.role("button", { name: "Cancel" }))
      .expectExact(HtmlCommand.Focus)
      .resolve(HtmlCommand.Focus, { found: true })
      .expect(reason)
      .toBeAbsent()
      .click(HtmlLocator.role("button", { name: "Deny" }))
      .emitted(ApprovalCardEvents.ClearedError());
    expect(s.pending[0]?.command.args).toMatchObject({ decision: "deny", message: null });
    s.resolve(RespondToApproval, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ApprovalCard has the answers in one order, whatever the agent's is", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: approval(
        "Bash",
        { command: "ls" },
        {
          requestId: "req-1",
          options: [
            { id: "1", label: "Once", kind: "allow_once" },
            { id: "2", label: "Always", kind: "allow_always" },
            { id: "3", label: "No", kind: "reject_once" },
            { id: "4", label: "Never", kind: "reject_always" },
          ],
        },
      ),
      connected: true,
    });
    const labels = s
      .all(HtmlLocator.role("button"))
      .map((button) => Locator.textOf(button))
      .filter((label) => label !== "");
    expect(labels).toEqual(["Deny with a reason", "Never", "No", "Always", "Once"]);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ApprovalCard says what is to be done, and names a tool it does not know", () => {
  const titles: ReadonlyArray<readonly [string, unknown, string]> = [
    ["Bash", { command: "ls" }, "Run this command?"],
    ["Write", { file_path: "/repo/a.txt", content: "a" }, "Write this file?"],
    ["WebFetch", { url: "https://example.com", prompt: "Read" }, "Fetch this page?"],
    // It has a command too, but what it does with it is not known
    ["mcp__shell__exec", { command: "ls" }, "Use mcp__shell__exec?"],
  ];
  Effect.gen(function* () {
    for (const [toolName, input, title] of titles) {
      const s = yield* HtmlScene.make(ApprovalCardNoDeps, {
        threadId: "t1",
        cwd: "/repo",
        approval: approval(toolName, input, { requestId: "req-1" }),
        connected: true,
      });
      s.expect(HtmlLocator.role("heading", { name: title })).toExist();
    }
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ApprovalCard shows the JSON of the input when asked", () => {
  const input = { command: "ls", timeout: 1000 };
  const json = Locator.text(JSON.stringify(input));
  const raw = HtmlLocator.role("button", { name: "Raw JSON" });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: approval("Bash", input, { requestId: "req-1" }),
      connected: true,
    });
    s.expect(json)
      .toBeAbsent()
      .click(raw)
      .expect(json)
      .toExist()
      .expect(raw)
      .toHaveAttribute("aria-expanded", "true")
      .click(raw)
      .expect(json)
      .toBeAbsent();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ApprovalCard names the folder a command runs in only if it is not the thread's own", () => {
  const props = (cwd: string) => ({
    threadId: "t1",
    cwd: "/repo",
    approval: approval("Bash", { command: "ls", cwd }, { requestId: "req-1" }),
    connected: true,
  });
  Effect.gen(function* () {
    const own = yield* HtmlScene.make(ApprovalCardNoDeps, props("/repo"));
    own.expect(Locator.text(/^cwd:/)).toBeAbsent();
    const elsewhere = yield* HtmlScene.make(ApprovalCardNoDeps, props("/tmp"));
    elsewhere.expect(Locator.text("cwd: /tmp")).toExist();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ApprovalCard answers once: not while an answer is on its way, nor without a connection", () => {
  const props = {
    threadId: "t1",
    cwd: "/repo",
    approval: approval("Bash", { command: "ls" }, { requestId: "req-1" }),
    connected: true,
  };
  const allow = HtmlLocator.role("button", { name: "Allow" });
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ApprovalCardNoDeps, { ...props, connected: false });
    s.expect(allow)
      .toBeDisabled()
      .props(props)
      .click(allow)
      .emitted(ApprovalCardEvents.ClearedError())
      .expectExact(RespondToApproval);
    // Both buttons say so while it is sent
    const sending = HtmlLocator.role("button", { name: "Sending…" });
    s.expect(sending)
      .toHaveCount(2)
      .expect(nth(sending, 0))
      .toBeDisabled()
      .expect(nth(sending, 1))
      .toBeDisabled()
      .expect(allow)
      .toBeAbsent()
      // One that failed can be given again
      .fail(RespondToApproval, new CommandError({ message: "down" }))
      .emitted(ApprovalCardEvents.Failed({ message: "down" }))
      .expect(allow)
      .toBeDisabled(false)
      // One that arrived can't, though the card is there until the server's events tell of it
      .click(allow)
      .emitted(ApprovalCardEvents.ClearedError())
      .resolve(RespondToApproval, Component.noop)
      .expect(nth(sending, 0))
      .toBeDisabled();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ApprovalCard needs text for an answer of the user's own, and keeps the answers when sending fails", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: approval(
        "AskUserQuestion",
        { questions: [{ question: "Which features?", options: [{ label: "A" }, { label: "B" }], multiSelect: true }] },
        { requestId: "req-1" },
      ),
      connected: true,
    });
    const submit = HtmlLocator.role("button", { name: "Submit Answer" });
    const other = HtmlLocator.label('Other answer for "Which features?"');
    s.type(other, "  ")
      .expect(submit)
      .toBeDisabled()
      .type(other, " C ")
      .childEmit(Checkbox, "q-req-1-0:1", toggled(true))
      .expect(submit)
      .toBeDisabled(false)
      .click(submit)
      .emitted(ApprovalCardEvents.ClearedError())
      .expectExact(RespondToApproval);
    expect(s.pending[0]?.command.args).toMatchObject({ answers: { "Which features?": "B, C" } });
    s.fail(RespondToApproval, new CommandError({ message: "down" }))
      .emitted(ApprovalCardEvents.Failed({ message: "down" }))
      .expect(submit)
      .toBeDisabled(false)
      .expect(other)
      .toHaveValue(" C ");
  }).pipe(Effect.scoped, Effect.runSync);
});

const asked = (elicitation: Partial<Elicitation>, connected = true) => ({
  threadId: "t1",
  cwd: "/repo",
  approval: approval(
    "linear",
    {},
    { requestId: "req-1", elicitation: { server: "linear", message: "Go on?", fields: [], url: null, ...elicitation } },
  ),
  connected,
});

test("ApprovalCard sends what is filled in for an MCP server, once what it requires is there and valid", () => {
  const options = [
    { value: "app", label: "App" },
    { value: "infra", label: "Infra" },
  ];
  const fields: Elicitation["fields"] = [
    {
      name: "team",
      label: "Team",
      description: null,
      required: true,
      input: { _tag: "Choice", options, initial: null },
    },
    {
      name: "tags",
      label: "Tags",
      description: null,
      required: false,
      input: { _tag: "Choices", options, minItems: null, maxItems: null, initial: ["app"] },
    },
    {
      name: "points",
      label: "Points",
      description: "How much work",
      required: false,
      input: { _tag: "Number", integer: true, minimum: 1, maximum: 8, initial: null },
    },
  ];
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ApprovalCardNoDeps, asked({ fields }));
    const submit = HtmlLocator.role("button", { name: "Submit Answer" });
    s.expect(Locator.testId("elicitation-card"))
      .toHaveText(/Request from the MCP server "linear".*Go on\?.*How much work/s)
      .expect(submit)
      .toBeDisabled()
      .childEmit(RadioGroup, "e-req-1-0", RadioGroupEvents.Picked({ value: "infra" }))
      .expect(submit)
      .toBeDisabled(false)
      .type(HtmlLocator.label("Points"), "9")
      .expect(submit)
      .toBeDisabled()
      .type(HtmlLocator.label("Points"), "8")
      .childEmit(Checkbox, "e-req-1-1:1", toggled(true))
      .click(submit)
      .emitted(ApprovalCardEvents.ClearedError())
      .expectExact(RespondToApproval);
    expect(s.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-1",
      decision: "allow",
      message: null,
      content: { team: "infra", tags: ["app", "infra"], points: 8 },
    });
    s.resolve(RespondToApproval, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ApprovalCard lets the user allow or deny what an MCP server asks without a form", () => {
  Effect.gen(function* () {
    for (const [name, decision] of [
      ["Allow", "allow"],
      ["Deny", "deny"],
    ] as const) {
      const s = yield* HtmlScene.make(ApprovalCardNoDeps, asked({}));
      s.click(HtmlLocator.role("button", { name })).emitted(ApprovalCardEvents.ClearedError());
      expect(s.pending[0]?.command.args).toMatchObject({ decision, message: null });
      s.resolve(RespondToApproval, Component.noop);
    }
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ApprovalCard shows the whole address of a page an MCP server wants opened, and opening it is the answer", () => {
  const url = "https://pay.example/start?a=1";
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ApprovalCardNoDeps, asked({ url }));
    const link = HtmlLocator.role("link", { name: "Open pay.example" });
    s.expect(Locator.testId("elicitation-card"))
      .toHaveText(/https:\/\/pay\.example\/start\?a=1/)
      .expect(link)
      .toHaveAttribute("href", url)
      .click(link)
      .emitted(ApprovalCardEvents.ClearedError());
    expect(s.pending[0]?.command.args).toMatchObject({ decision: "allow" });
    // It can't be opened again while the answer is on its way.
    s.expect(link).toBeAbsent().resolve(RespondToApproval, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});
