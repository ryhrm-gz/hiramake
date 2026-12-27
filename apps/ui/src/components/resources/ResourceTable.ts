import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import type { ResourceUsage } from "@hiramake/protocol";
import chevronDownSvg from "../icon/svg/chevron-down.svg" with { type: "text" };
import chevronRightSvg from "../icon/svg/chevron-right.svg" with { type: "text" };
import cubeSvg from "../icon/svg/cube.svg" with { type: "text" };
import gitBranchSvg from "../icon/svg/git-branch.svg" with { type: "text" };
import stackSvg from "../icon/svg/stack.svg" with { type: "text" };
import terminalSvg from "../icon/svg/terminal.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import { ProviderLogo } from "../icon/ProviderLogo";
import { withTip } from "../kit/Tip";
import { ResourcePanelMessage, type ResourceSort } from "./lib/ResourcePanelModel";
import { cpuLabel, memoryLabel, type ResourceRow } from "./lib/resourceRows";

type H = Html.H<ResourcePanelMessage>;

const SortIcon = defineIcon(chevronDownSvg, { size: 12 });
const ChevronIcon = defineIcon(chevronRightSvg, { size: 14 });
const WorktreeIcon = defineIcon(gitBranchSvg, { size: 14 });
const TerminalIcon = defineIcon(terminalSvg, { size: 14 });
const ProcessesIcon = defineIcon(stackSvg, { size: 14 });
const AppIcon = defineIcon(cubeSvg, { size: 14 });

/** The ground of a row under the pointer, with round ends. */
const cellClass = "group-hover/row:bg-bg-2 first:rounded-l-lg last:rounded-r-lg";
const amountClass = "py-0 pl-0 pr-2 text-right tabular-nums";
const focusClass = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-bl";

/**
 * ```
 * table
 * ├─ thead  the name, SortHeading (CPU), SortHeading (memory)
 * └─ tbody
 *    └─ UsageRow (one per worktree, tab and process)
 * ```
 */
export const ResourceTable = (
  h: H,
  { rows, sort }: { readonly rows: ReadonlyArray<ResourceRow>; readonly sort: ResourceSort | null },
) =>
  h.table
    .attr("aria-label", "プロセスの CPU とメモリ")
    .class("w-full table-fixed border-separate border-spacing-0 text-xs")
    .children(
      h.thead.children(
        h.tr.children(
          h.th
            .attr("scope", "col")
            .class("sticky top-0 z-1 h-8 bg-bg pl-3.5 text-left font-normal text-tx-2")
            .children("名前"),
          SortHeading(h, {
            sort: "cpu",
            label: "CPU",
            tip: "コア 1 つを使い切ると 100% です。クリックで多い順に並べ替えます",
            active: sort === "cpu",
          }),
          SortHeading(h, {
            sort: "memory",
            label: "メモリ",
            tip: "クリックで多い順に並べ替えます",
            active: sort === "memory",
          }),
        ),
      ),
      h.tbody.children(rows.map((row) => UsageRow(h, row))),
    );

/** `th`: a button that sorts by the column, with an arrow while it does. */
const SortHeading = (
  h: H,
  options: { readonly sort: ResourceSort; readonly label: string; readonly tip: string; readonly active: boolean },
) =>
  h.th
    .attrs({ scope: "col", "aria-sort": options.active ? "descending" : undefined })
    .class("sticky top-0 z-1 w-20 h-8 bg-bg p-0 font-normal")
    .children(
      withTip(h, {
        key: `sort:${options.sort}`,
        label: options.tip,
        describesTrigger: true,
        trigger: Button(h, { onPress: ResourcePanelMessage.ClickedSort({ sort: options.sort }) })
          .class(
            "w-full h-6 pr-2 flex items-center justify-end gap-0.5 rounded-md cursor-pointer hover:text-tx",
            focusClass,
            options.active ? "text-tx" : "text-tx-2",
          )
          .children(options.active && SortIcon(h), options.label),
      }),
    );

const UsageRow = (h: H, row: ResourceRow) =>
  h.tr
    .key(row.key)
    .class("group/row")
    .children(
      h.th.attr("scope", "row").class(cellClass, "p-0 font-normal").children(RowName(h, row)),
      Amount(h, row, ({ cpuPercent }) => cpuLabel(cpuPercent)),
      Amount(h, row, ({ memoryBytes }) => memoryLabel(memoryBytes)),
    );

/** `td`: a number, stronger in a row that has the sum of others. */
const Amount = (h: H, { open, usage }: ResourceRow, label: (usage: ResourceUsage) => string) =>
  h.td
    .attr("title", usage === null ? "取得できません（別のユーザーのプロセスなど）" : undefined)
    .class(cellClass, amountClass, open === null ? "text-tx-2" : "text-tx")
    .children(usage === null ? "—" : label(usage));

/** The name after its icon, as a button that folds what is below it if there is anything. */
const RowName = (h: H, row: ResourceRow) => {
  const { depth, open, label, detail } = row;
  const nameClass = "w-full h-7 flex items-center gap-1.5 pr-2 text-left";
  // A row that can't be folded has neither chevron nor icon, and starts where its name would.
  const indent = { "padding-left": `${8 + depth * 14 + (open === null ? 40 : 0)}px` };
  const texts = [
    h.span.class(detail === "" ? "min-w-0 truncate" : "shrink-0 max-w-3/4 truncate").children(label),
    detail !== "" && h.span.class("min-w-0 truncate text-tx-2").children(detail),
  ];
  const title = detail === "" ? label : `${label} ${detail}`;
  return open === null
    ? h.div.attr("title", title).class(nameClass).style(indent).children(texts)
    : Button(h, { onPress: ResourcePanelMessage.ToggledRow({ key: row.key }) })
        .attrs({ "aria-expanded": open ? "true" : "false", title })
        .class(nameClass, "rounded-lg cursor-pointer", focusClass)
        .style(indent)
        .children(
          ChevronIcon(h).class(
            "shrink-0 text-tx-3 transition-[rotate] duration-250 ease-smooth-out motion-reduce:transition-none",
            open && "rotate-90",
          ),
          h.span.class("shrink-0 inline-flex text-tx-2").children(RowIcon(h, row)),
          texts,
        );
};

const RowIcon = (h: H, { kind }: ResourceRow) => {
  switch (kind._tag) {
    case "Worktree":
      return WorktreeIcon(h);
    case "Thread":
      return ProviderLogo(h, kind.provider, { size: "14px" });
    case "Terminal":
      return TerminalIcon(h);
    case "Processes":
      return ProcessesIcon(h);
    case "App":
      return AppIcon(h);
    case "Process":
      return null;
  }
};
