import type { Html } from "effect/ui/html"
import { Button } from "effect/ui/kit"
import type { Decision } from "@ade/protocol"
import { type ParsedToolInput, parseToolInput } from "../../parsers/ToolCallParser"
import type { ThreadState } from "../../state/WorkspaceState"
import { withTip } from "../kit/Tip"
import { type ApprovalCardState, DenyReasonInput } from "./ApprovalCard"
import { QuestionCard } from "./QuestionCard"
import { ThreadPanelMessage, type ThreadPanelModel } from "./lib/ThreadPanelModel"
import { renderToolInput } from "./ToolCallView"

type H = Html.H<ThreadPanelMessage>

/**
 * ```
 * section.thread-approvals-panel
 * └─ QuestionCard | ToolApprovalCard (one per pending approval)
 * ```
 */
export const ApprovalsPanel = (h: H, options: {
  readonly thread: ThreadState
  readonly model: ThreadPanelModel
  readonly connected: boolean
}) =>
  h.section
    .attr("aria-label", "Pending approvals")
    .class("thread-approvals-panel")
    .children(
      options.thread.pendingApprovals.map((approval) => {
        const resolving = options.model.resolvingApprovals.includes(approval.requestId)
        const state: ApprovalCardState = {
          approval,
          model: options.model,
          resolving,
          disabled: resolving || !options.connected,
        }
        const parsed = parseToolInput(approval.toolName, approval.inputJson)
        return parsed._tag === "AskQuestion"
          ? QuestionCard(h, state, parsed.questions)
          : ToolApprovalCard(h, state, parsed, options.thread.cwd)
      }),
    )

/**
 * ```
 * div.thread-approval-card
 * ├─ header.thread-approval-header  tool name, reason
 * ├─ input (renderToolInput)
 * ├─ div.thread-approval-hints      what each option means
 * └─ div.thread-approval-actions
 *    ├─ DenyReasonInput
 *    └─ ApprovalOptionButtons | AllowDenyButtons
 * ```
 */
const ToolApprovalCard = (h: H, state: ApprovalCardState, parsed: ParsedToolInput, cwd: string) => {
  const { approval } = state
  const options = approval.options ?? []
  const optionsWithDescriptions = options.filter((opt) => opt.description !== undefined && opt.description !== "")
  return h.div.key(approval.requestId).class("thread-approval-card").children(
    h.header.class("thread-approval-header").children(
      h.span.class("thread-approval-title").children(`Approval required: ${approval.toolName}`),
      approval.reason !== null &&
        h.span.class("thread-approval-reason").children(approval.reason),
    ),
    renderToolInput(h, {
      toolName: approval.toolName,
      inputJson: approval.inputJson,
      cwd,
      parsed,
    }),
    optionsWithDescriptions.length > 0 &&
      h.div.attr("data-testid", "approval-option-hints").class("thread-approval-hints").children(
        optionsWithDescriptions.map((opt) =>
          h.span.key(`hint-${opt.id}`).children(`${opt.label}: ${opt.description}`)
        ),
      ),
    h.div.class("thread-approval-actions").children(
      DenyReasonInput(h, state, "Optional deny reason…"),
      options.length > 0 ? ApprovalOptionButtons(h, state) : AllowDenyButtons(h, state),
    ),
  )
}

/** One button per option the agent offers, with its description as a tooltip. */
const ApprovalOptionButtons = (h: H, state: ApprovalCardState) => {
  const { approval, resolving, disabled } = state
  return (approval.options ?? []).map((opt) => {
    const decision: Decision = opt.kind === "reject_once" || opt.kind === "reject_always" ? "deny" : "allow"
    const btnTone = opt.kind === "allow_once"
      ? "btn-allow"
      : opt.kind === "allow_always"
      ? "btn-allow-always"
      : "btn-deny"
    const button = Button(h, {
      props: { disabled },
      onPress: ThreadPanelMessage.ClickedApproval({
        requestId: approval.requestId,
        decision,
        optionId: opt.id,
      }),
    })
      .class("btn", btnTone)
      .children(resolving ? "Sending…" : opt.label)
    return opt.description === undefined || opt.description === ""
      ? button.key(opt.id)
      : withTip(h, {
        key: `option:${approval.requestId}:${opt.id}`,
        label: opt.description,
        side: "top",
        describesTrigger: true,
        trigger: button,
      })
  })
}

/** Allow and Deny, for an approval that offers no options of its own. */
const AllowDenyButtons = (h: H, state: ApprovalCardState) => {
  const { approval, resolving, disabled } = state
  return [
    Button(h, {
      props: { disabled },
      onPress: ThreadPanelMessage.ClickedApproval({ requestId: approval.requestId, decision: "allow" }),
    })
      .key("allow")
      .class("btn", "btn-allow")
      .children(resolving ? "Sending…" : "Allow"),
    Button(h, {
      props: { disabled },
      onPress: ThreadPanelMessage.ClickedApproval({ requestId: approval.requestId, decision: "deny" }),
    })
      .key("deny")
      .class("btn", "btn-deny")
      .children(resolving ? "Sending…" : "Deny"),
  ]
}
