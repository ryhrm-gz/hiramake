import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import copySvg from "@tabler/icons/outline/copy.svg" with { type: "text" };
import refreshSvg from "@tabler/icons/outline/refresh.svg" with { type: "text" };
import layoutSidebarRightExpandSvg from "@tabler/icons/outline/layout-sidebar-right-expand.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";

const CopyIcon = defineIcon(copySvg, { size: 14 });
const RefreshIcon = defineIcon(refreshSvg, { size: 14 });
const TreeIcon = defineIcon(layoutSidebarRightExpandSvg);

/** Copies the shown file's path. */
export const CopyPathButton = <M>(h: Html.H<M>, onPress: M) =>
  withTip(h, {
    key: "copy-file-path",
    label: "ファイルパスをコピー",
    trigger: Button(h, { onPress })
      .attr("aria-label", "ファイルパスをコピー")
      .class(iconButtonClass(), "shrink-0")
      .children(CopyIcon(h)),
  });

/** Reads the worktree again; its icon turns while that runs. */
export const RefreshButton = <M>(
  h: Html.H<M>,
  options: {
    readonly disabled: boolean;
    readonly refreshing: boolean;
    readonly onPress: M;
  },
) =>
  withTip(h, {
    key: "refresh",
    label: "更新",
    trigger: Button(h, { props: { disabled: options.disabled }, onPress: options.onPress })
      .attr("aria-label", "更新")
      .attr("aria-busy", options.refreshing ? "true" : undefined)
      .class(iconButtonClass(), "shrink-0")
      .children(RefreshIcon(h).class(options.refreshing && "motion-safe:animate-spin")),
  });

/** Shows and hides the tree at the pane's right edge. */
export const TreeToggle = <M>(h: Html.H<M>, options: { readonly open: boolean; readonly onPress: M }) =>
  withTip(h, {
    key: "tree",
    label: options.open ? "ファイルツリーを隠す" : "ファイルツリーを表示",
    trigger: Button(h, { onPress: options.onPress })
      .attr("aria-label", "ファイルツリー")
      .attr("aria-expanded", options.open ? "true" : "false")
      .class(iconButtonClass({ active: options.open }), "shrink-0")
      .children(TreeIcon(h)),
  });
