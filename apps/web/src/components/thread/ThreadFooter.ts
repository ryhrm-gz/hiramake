import type { Html } from "effect/ui/html";
import { WorktreeBranchNoDeps } from "../git/WorktreeBranch";
import { usageWidthCss } from "./lib/composerRoom";

/**
 * `footer`: the line below a composer, for a new thread and for a reply: the branch of its folder with what is
 * uncommitted in it, and room for what is used of the user's plan, which the app draws (`UsageLine.swift` in `apps/macos`).
 */
export const ThreadFooter = <M>(
  h: Html.H<M>,
  props: {
    /** The tab of the composer it is below. */
    readonly composer: string;
    /** Null where there is none that is the user's. */
    readonly path: string | null;
    readonly branch?: string | null | undefined;
    readonly branchNaming?: boolean | undefined;
    readonly homeDir?: string | null | undefined;
    readonly connected: boolean;
  },
) =>
  h.footer.class("@container shrink-0").children(
    h.div.class(threadFooterRowClass).children(
      // Goes where there is no room for more than its icon.
      props.path !== null &&
        h.div.class("min-w-0 @max-3xs:hidden").children(
          WorktreeBranchNoDeps(h, {
            key: "branch",
            props: {
              path: props.path,
              branch: props.branch ?? null,
              naming: props.branchNaming ?? false,
              homeDir: props.homeDir ?? null,
              connected: props.connected,
            },
          }),
        ),
      h.div.class("ml-auto shrink-0").style({ width: usageWidthCss(props.composer) }),
    ),
  );

/** As high as the app counts on (`UsageLine.height`). */
export const threadFooterRowClass = "flex items-center gap-3 h-8 px-2 text-2xs text-tx-2";
