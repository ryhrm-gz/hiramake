import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import type { ProjectMemoVersion } from "@hiramake/protocol";
import { t } from "../../services/AppLanguage";
import { paneHeaderClass } from "../files/lib/styles";
import chevronLeftSvg from "@hiramake/design/icons/chevron-left.svg" with { type: "text" };
import pencilSvg from "@hiramake/design/icons/pencil.svg" with { type: "text" };
import trashSvg from "@hiramake/design/icons/trash.svg" with { type: "text" };
import { defineIcon, type IconView } from "../icon/Icon";
import { dateTimeLabel } from "../kit/lib/dateTimeLabel";
import { buttonClass, iconButtonClass } from "../kit/lib/styles";
import { selectMenu } from "../kit/SelectMenu";
import { withTip } from "../kit/Tip";
import { renderMarkdown } from "../thread/MarkdownView";
import { type MemoRow, ProjectMemosMessage } from "./lib/ProjectMemosModel";
import type { MemoContext } from "./ProjectMemos";

const BackIcon = defineIcon(chevronLeftSvg, { size: 14 });
const EditIcon = defineIcon(pencilSvg, { size: 14 });
const DeleteIcon = defineIcon(trashSvg, { size: 14 });

type H = Html.H<ProjectMemosMessage>;

interface ShownMemo {
  readonly memo: MemoRow;
  /** The newest first. */
  readonly versions: readonly [ProjectMemoVersion, ...ReadonlyArray<ProjectMemoVersion>];
  /** The one that is shown; null for the newest. */
  readonly version: number | null;
}

/**
 * One memo.
 *
 * ```
 * header
 * ├─ button  back to the list
 * ├─ h3  the title
 * ├─ button  edits it
 * └─ button  deletes it
 * div  scrolls
 * ├─ VersionLine
 * └─ div  the text
 * ```
 */
export const MemoView = (h: H, { memo, versions, version }: ShownMemo, context: MemoContext) => {
  const tr = t(context.language);
  const [newest] = versions;
  const shown = versions.find((other) => other.version === version) ?? newest;
  const { memoId } = memo;
  const icon = (key: string, label: string, icon: IconView, onPress: ProjectMemosMessage, disabled = false) =>
    withTip(h, {
      key,
      label,
      trigger: Button(h, { props: { disabled }, onPress })
        .attr("aria-label", label)
        .class("shrink-0", iconButtonClass())
        .children(icon(h)),
    });
  return [
    h.header.class(paneHeaderClass).children(
      h.span
        .class("flex-1 min-w-0 flex items-center gap-1 -ml-1.5")
        .children(
          icon("back", tr("project.backToMemos"), BackIcon, ProjectMemosMessage.ClickedBack()),
          h.h3.attr("title", shown.title).class("min-w-0 truncate text-sm font-medium").children(shown.title),
        ),
      h.span.class("shrink-0 flex items-center gap-0.5").children(
        icon(
          "edit",
          tr("project.editMemo"),
          EditIcon,
          ProjectMemosMessage.ClickedEdit({
            draft: { memoId, title: newest.title, text: newest.text, base: newest.version },
          }),
          context.disabled,
        ),
        icon(
          "delete",
          tr("project.deleteMemo"),
          DeleteIcon,
          ProjectMemosMessage.ClickedDelete({ memoId, title: newest.title }),
          context.disabled,
        ),
      ),
    ),
    h.div
      .key(`memo:${memoId}:${shown.version}`)
      .class("flex-1 min-h-0 overflow-y-auto px-4 pt-2 pb-6 flex flex-col gap-2")
      .children(
        VersionLine(h, memoId, versions, shown, context),
        h.div.class("text-sm").children(renderMarkdown(h, shown.text)),
      ),
  ];
};

/** `div`: when the shown version was written and by whom, to pick an earlier one from, and to go back to that. */
const VersionLine = (
  h: H,
  memoId: string,
  versions: ShownMemo["versions"],
  shown: ProjectMemoVersion,
  { disabled, authorOf, language }: MemoContext,
) => {
  const tr = t(language);
  const [newest] = versions;
  const labelOf = ({ at, by }: ProjectMemoVersion) => `${dateTimeLabel(at, language)} · ${authorOf(by)}`;
  return h.div.class("flex items-center gap-2 min-h-7 text-xs text-tx-2 tabular-nums").children(
    versions.length === 1
      ? labelOf(newest)
      : selectMenu(h, {
          key: "version",
          label: tr("project.memoVersion"),
          value: String(shown.version),
          options: versions.map((version) => ({ value: String(version.version), label: labelOf(version) })),
          fieldClass: "min-w-0 -ml-2",
          onPick: (value) =>
            ProjectMemosMessage.PickedVersion({ version: value === String(newest.version) ? null : Number(value) }),
        }),
    shown !== newest &&
      Button(h, {
        props: { disabled },
        onPress: ProjectMemosMessage.ClickedRestore({
          draft: { memoId, title: shown.title, text: shown.text, base: newest.version },
        }),
      })
        .class("ml-auto shrink-0", buttonClass("secondary", "xs"))
        .children(tr("project.restoreVersion")),
  );
};
