import type { PermissionMode, ProviderPermissionMode } from "@hiramake/protocol";
import { Predicate } from "effect";

/** Antigravity has this as a flag to start with, and does not list it among its modes. */
export const SKIP_PERMISSIONS: PermissionMode = "--dangerously-skip-permissions";

/** The modes in the answer to `session/new`, and the flag. */
export function parseAcpModes(modes: unknown): ReadonlyArray<ProviderPermissionMode> {
  const available = Predicate.isObject(modes) && Array.isArray(modes.availableModes) ? modes.availableModes : [];
  return [
    ...available.flatMap((mode): ReadonlyArray<ProviderPermissionMode> => {
      if (!Predicate.isObject(mode) || !Predicate.isString(mode.id) || mode.id === "") return [];
      const { id, name, description } = mode;
      return [
        {
          id,
          name: Predicate.isString(name) && name.trim() !== "" ? name : id,
          ...(Predicate.isString(description) && description.trim() !== "" ? { description } : {}),
        },
      ];
    }),
    {
      id: SKIP_PERMISSIONS,
      name: SKIP_PERMISSIONS,
      // As in `agy --help`.
      description: "Auto-approve all tool permission requests without prompting",
    },
  ];
}

export const currentAcpMode = (modes: unknown): PermissionMode | undefined =>
  Predicate.isObject(modes) && Predicate.isString(modes.currentModeId) && modes.currentModeId !== ""
    ? modes.currentModeId
    : undefined;
