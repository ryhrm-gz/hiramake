import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { t } from "../../services/AppLanguage";
import copySvg from "../icon/svg/copy.svg" with { type: "text" };
import refreshSvg from "../icon/svg/refresh.svg" with { type: "text" };
import layoutSidebarRightExpandSvg from "../icon/svg/panel-right-expand.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";

const CopyIcon = defineIcon(copySvg, { size: 14 });
const RefreshIcon = defineIcon(refreshSvg, { size: 14 });
const TreeIcon = defineIcon(layoutSidebarRightExpandSvg);

/** Copies the shown file's path. */
export const CopyPathButton = <M>(h: Html.H<M>, onPress: M, language?: Language) => {
  const label = t(language)("files.copyPath");
  return withTip(h, {
    key: "copy-file-path",
    label,
    trigger: Button(h, { onPress })
      .attr("aria-label", label)
      .class(iconButtonClass(), "shrink-0")
      .children(CopyIcon(h)),
  });
};

/** Reads the worktree again; its icon turns while that runs. */
export const RefreshButton = <M>(
  h: Html.H<M>,
  options: {
    readonly disabled: boolean;
    readonly refreshing: boolean;
    readonly onPress: M;
    readonly language?: Language | undefined;
  },
) => {
  const label = t(options.language)("common.refresh");
  return withTip(h, {
    key: "refresh",
    label,
    trigger: Button(h, { props: { disabled: options.disabled }, onPress: options.onPress })
      .attr("aria-label", label)
      .attr("aria-busy", options.refreshing ? "true" : undefined)
      .class(iconButtonClass(), "shrink-0")
      .children(RefreshIcon(h).class(options.refreshing && "motion-safe:animate-spin")),
  });
};

/** Shows and hides the tree at the pane's right edge. */
export const TreeToggle = <M>(
  h: Html.H<M>,
  options: { readonly open: boolean; readonly onPress: M; readonly language?: Language | undefined },
) => {
  const tr = t(options.language);
  return withTip(h, {
    key: "tree",
    label: options.open ? tr("files.hideTree") : tr("files.showTree"),
    trigger: Button(h, { onPress: options.onPress })
      .attr("aria-label", tr("files.treeLabel"))
      .attr("aria-expanded", options.open ? "true" : "false")
      .class(iconButtonClass({ active: options.open }), "shrink-0")
      .children(TreeIcon(h)),
  });
};
