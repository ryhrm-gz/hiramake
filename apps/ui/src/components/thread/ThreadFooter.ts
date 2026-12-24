import type { Html } from "effect/ui/html";
import { WorktreeBranchNoDeps } from "../git/WorktreeBranch";

/** `footer`: the line below a composer, for a new thread and for a reply: the branch of its folder. */
export const ThreadFooter = <M>(
  h: Html.H<M>,
  props: {
    readonly path: string;
    readonly branch?: string | null | undefined;
    readonly homeDir?: string | null | undefined;
    readonly connected: boolean;
  },
) =>
  h.footer.class("shrink-0").children(
    h.div.class(threadFooterRowClass).children(
      h.div.class("min-w-0").children(
        WorktreeBranchNoDeps(h, {
          key: "branch",
          props: {
            path: props.path,
            branch: props.branch ?? null,
            homeDir: props.homeDir ?? null,
            connected: props.connected,
          },
        }),
      ),
    ),
  );

export const threadFooterRowClass = "flex items-center gap-3 h-8 px-2 text-2xs text-tx-2";
