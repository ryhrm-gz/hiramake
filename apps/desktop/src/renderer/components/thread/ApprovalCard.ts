import type { Html } from "effect/ui/html"
import { Input } from "effect/ui/kit"
import type { PendingApproval } from "../../state/WorkspaceState"
import { ThreadPanelMessage, type ThreadPanelModel } from "./lib/ThreadPanelModel"

/** What a pending approval's card reads. */
export interface ApprovalCardState {
  readonly approval: PendingApproval
  readonly model: ThreadPanelModel
  /** Its answer is being sent. */
  readonly resolving: boolean
  /** Its controls are disabled: resolving, or offline. */
  readonly disabled: boolean
}

/** The note sent with a decline. */
export const DenyReasonInput = (h: Html.H<ThreadPanelMessage>, state: ApprovalCardState, placeholder: string) =>
  Input(h, {
    props: { value: state.model.denyReasons[state.approval.requestId] ?? "", disabled: state.disabled },
    onUpdate: ({ value }) => ThreadPanelMessage.UpdatedDenyReason({ requestId: state.approval.requestId, value }),
  })
    .attrs({
      type: "text",
      "aria-label": `Deny reason for ${state.approval.toolName}`,
      placeholder,
    })
    .class("input", "thread-approval-deny-input")
