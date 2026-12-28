import type { PermissionMode, ProviderKind } from "@hiramake/protocol";
import { SKIP_PERMISSIONS } from "../providers/antigravityModes";

/** A mode, which only means something together with the provider that has it. */
export interface ProviderMode {
  readonly provider: ProviderKind;
  readonly mode: PermissionMode;
}

/** How much each mode lets an agent do without asking, on one scale for all providers. */
const FREEDOM: Record<ProviderKind, ReadonlyMap<PermissionMode, number>> = {
  claude: new Map([
    ["plan", 0],
    ["dontAsk", 1],
    ["default", 2],
    ["acceptEdits", 3],
    ["auto", 4],
    ["bypassPermissions", 5],
  ]),
  antigravity: new Map([
    ["plan", 0],
    ["default", 2],
    ["accept-edits", 3],
    ["auto", 4],
    [SKIP_PERMISSIONS, 5],
  ]),
};

/** A mode that a provider has added since counts as freer than any, and allows no more than the least free one. */
export const isFreer = (mode: ProviderMode, than: ProviderMode): boolean => {
  if (mode.provider === than.provider && mode.mode === than.mode) return false;
  const freedom = FREEDOM[mode.provider].get(mode.mode) ?? Infinity;
  return freedom > (FREEDOM[than.provider].get(than.mode) ?? 0);
};

/** `mode`, or if that is freer than `limit`, the freest mode its provider has that is not. */
export const limitMode = ({ provider, mode }: ProviderMode, limit: ProviderMode): PermissionMode =>
  isFreer({ provider, mode }, limit)
    ? [...FREEDOM[provider].keys()].findLast((other) => !isFreer({ provider, mode: other }, limit))!
    : mode;
