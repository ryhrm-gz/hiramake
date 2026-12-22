import { expect, test } from "bun:test"
import { Effect } from "effect"
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing"
import { Locator } from "effect/ui/testing"
import { CommandError, RespondToApproval } from "../../src/renderer/services/Commands"
import { ApprovalCardEvents, ApprovalCardNoDeps } from "../../src/renderer/components/thread/ApprovalCard"

test("ApprovalCard supports allow/deny with reason and emits Failed/ClearedError", () => {
  const bashApproval = {
    requestId: "req-1",
    toolName: "Bash",
    inputJson: '{\n  "command": "rm -rf tmp"\n}',
    reason: "Needs shell permission",
    at: "2026-12-13T10:00:02.000Z",
  }
  const writeApproval = {
    requestId: "req-2",
    toolName: "Write",
    inputJson: '{\n  "path": "a.txt"\n}',
    reason: null,
    at: "2026-12-13T10:00:03.000Z",
  }

  Effect.gen(function*() {
    const denyScene = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: bashApproval,
      connected: true,
    })
    const denyInput = HtmlLocator.label("Bash の拒否理由")
    denyScene.type(denyInput, "Too risky")
      .click(HtmlLocator.role("button", { name: "拒否" }))
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError())
    expect(denyScene.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-1",
      decision: "deny",
      message: "Too risky",
    })
    denyScene.resolve(RespondToApproval, { requestId: "req-1" })

    const allowScene = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: writeApproval,
      connected: true,
    })
    allowScene.click(HtmlLocator.role("button", { name: "許可" }))
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError())
    expect(allowScene.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-2",
      decision: "allow",
      message: null,
    })
    allowScene.fail(RespondToApproval, new CommandError({ message: "deny error" }))
      .emitted(ApprovalCardEvents.Failed({ message: "deny error" }))
  }).pipe(Effect.scoped, Effect.runSync)
})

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
  } as const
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
  } as const

  Effect.gen(function*() {
    const s1 = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: approvalOne,
      connected: true,
    })

    s1.expect(Locator.testId("approval-option-hints")).toHaveText(/このセッションで許可: Bash\(git:\*\)/)
      .expect(HtmlLocator.role("button", { name: "今回のみ許可" })).toExist()
      .click(HtmlLocator.role("button", { name: "このセッションで許可" }))
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError())
    expect(s1.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-opts-1",
      decision: "allow",
      message: null,
      optionId: "allow_always",
    })
    s1.resolve(RespondToApproval, { requestId: "req-opts-1" })

    const s2 = yield* HtmlScene.make(ApprovalCardNoDeps, {
      threadId: "t1",
      cwd: "/repo",
      approval: approvalTwo,
      connected: true,
    })

    s2.type(HtmlLocator.label("run_command の拒否理由"), "Block external curl")
      .click(HtmlLocator.role("button", { name: "常に拒否" }))
      .expectExact(RespondToApproval)
      .emitted(ApprovalCardEvents.ClearedError())
    expect(s2.pending[0]?.command.args).toEqual({
      threadId: "t1",
      requestId: "req-opts-2",
      decision: "deny",
      message: "Block external curl",
      optionId: "acp-reject-always",
    })
    s2.resolve(RespondToApproval, { requestId: "req-opts-2" })
  }).pipe(Effect.scoped, Effect.runSync)
})
