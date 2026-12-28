import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { Checkbox } from "effect/ui/kit";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { CommandError, RespondToApproval } from "../../src/services/Commands";
import { ApprovalCardNoDeps } from "../../src/components/thread/ApprovalCard";
import { ApprovalCardEvents } from "../../src/components/thread/lib/ApprovalCardModel";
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
    const denyInput = HtmlLocator.label("Reason for denying Bash");
    denyScene
      .type(denyInput, "Too risky")
      .click(HtmlLocator.role("button", { name: "Deny" }))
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

    s2.type(HtmlLocator.label("Reason for denying run_command"), "Block external curl")
      .click(HtmlLocator.role("button", { name: "常に拒否" }))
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
