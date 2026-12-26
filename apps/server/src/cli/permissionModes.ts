import { type PermissionMode, type ProviderKind, ProviderPermissionModes } from "@hiramake/protocol";

/** From the one that lets an agent do the least without asking to the one that lets it do everything. */
const BY_FREEDOM: ReadonlyArray<PermissionMode> = [
  "plan",
  "dontAsk",
  "default",
  "acceptEdits",
  "auto",
  "bypassPermissions",
];

export const isFreer = (mode: PermissionMode, than: PermissionMode): boolean =>
  BY_FREEDOM.indexOf(mode) > BY_FREEDOM.indexOf(than);

/** `mode`, or if that is freer than `limit`, the freest mode the provider has that is not. */
export const limitMode = (provider: ProviderKind, mode: PermissionMode, limit: PermissionMode): PermissionMode =>
  isFreer(mode, limit)
    ? BY_FREEDOM.findLast((other) => !isFreer(other, limit) && ProviderPermissionModes[provider].includes(other))!
    : mode;
