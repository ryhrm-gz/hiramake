import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { t } from "../../services/AppLanguage";
import copySvg from "@hiramake/design/icons/copy.svg" with { type: "text" };
import refreshSvg from "@hiramake/design/icons/refresh.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import { iconButtonClass } from "../kit/lib/styles";
import { withTip } from "../kit/Tip";

const CopyIcon = defineIcon(copySvg, { size: 14 });
const RefreshIcon = defineIcon(refreshSvg, { size: 14 });

/** Copies a file's path. In a list of files each needs a `key` of its own. */
export const CopyPathButton = <M>(h: Html.H<M>, onPress: M, language?: Language, key = "copy-file-path") => {
  const label = t(language)("files.copyPath");
  return withTip(h, {
    key,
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
