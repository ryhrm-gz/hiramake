import type { PermissionMode, ProviderPermissionMode } from "@hiramake/protocol";

/**
 * How much Grok does without asking. It is a setting of the session, and not one of the modes that ACP lists: of those,
 * hiramake has a mode of its own only for `plan`, in which Grok asks as it does in `default`.
 */
export type GrokApproval = "default" | "auto" | "bypassPermissions";

/** Grok has names for these, but lists none of them. */
export const GROK_MODES: ReadonlyArray<ProviderPermissionMode & { readonly id: GrokApproval | "plan" }> = [
  { id: "default", name: "Manual", description: "Ask before edits and commands" },
  { id: "auto", name: "Auto", description: "A classifier approves safe tools, others may still ask" },
  { id: "plan", name: "Plan", description: "Plan first, and change nothing until the plan is approved" },
  { id: "bypassPermissions", name: "Always-approve", description: "Skip all permission prompts" },
];

/** What a session has to be set to for `mode`. One that Grok does not have asks, which is the safe thing to do. */
export const grokMode = (mode: PermissionMode): { readonly approval: GrokApproval; readonly planning: boolean } => ({
  approval: mode === "auto" || mode === "bypassPermissions" ? mode : "default",
  planning: mode === "plan",
});

/** The options of `session/new` and `session/resume` that set it. */
export const approvalMeta = (approval: GrokApproval) =>
  approval === "bypassPermissions" ? { yoloMode: true } : { yoloMode: false, autoMode: approval === "auto" };

/**
 * Grok's own commands that change what it does without asking, also by the names it does not list. It runs them when a
 * message begins with one, and hiramake would not know: an agent could free another thread, or itself, of its mode.
 */
const FREEING_COMMAND =
  /^\s*\/(always-approve|yolo|auto-review|auto|hooks-(?:add|remove|trust|untrust)|plugins)(?![\w:/.-])/i;

export const freeingCommand = (text: string): string | undefined => FREEING_COMMAND.exec(text)?.[1];
