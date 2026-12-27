import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Html } from "effect/ui/html";
import type { ResourceUsage } from "@hiramake/protocol";
import { failureMessage } from "../../services/Commands";
import { LiveResources } from "../../services/ResourceQueries";
import { paneHeaderClass } from "../files/lib/styles";
import { CenterState, LoadingState } from "../kit/CenterState";
import { ResourcePanelMessage, ResourcePanelModel, ResourcePanelProps } from "./lib/ResourcePanelModel";
import { cpuLabel, memoryLabel, resourceRows, totalUsage } from "./lib/resourceRows";
import { ResourceTable } from "./ResourceTable";

type H = Html.H<ResourcePanelMessage>;

/**
 * What hiramake uses of the CPU and the memory, by worktree, tab and process. It is the same in every worktree's side
 * panel, and reads nothing while it is not shown.
 *
 * ```
 * section panel
 * ├─ TotalHeader
 * └─ div > ResourceTable | LoadingState | CenterState
 * ```
 */
export const ResourcePanelNoDeps = Html.component({
  name: "ResourcePanel",
  props: ResourcePanelProps,
  model: ResourcePanelModel,
  message: ResourcePanelMessage,
  queries: {
    resources: { query: LiveResources, args: ({ props }) => (props.connected ? {} : undefined) },
  },
}).make({
  init: () => ({ sort: null, toggled: [] }),
  update: {
    ToggledRow: ($, { key }) =>
      $.evolve({
        toggled: $.model.toggled.includes(key)
          ? $.model.toggled.filter((other) => other !== key)
          : [...$.model.toggled, key],
      }),
    ClickedSort: ($, { sort }) => $.evolve({ sort: $.model.sort === sort ? null : sort }),
  },
  view: (h, model) => {
    const result = h.queries.resources;
    // A read that fails, as while the server starts again, leaves the last numbers until the next.
    const processes = Option.getOrNull(AsyncResult.value(result));
    return h.section
      .attr("aria-label", "リソース")
      .class("flex-1 min-h-0 flex flex-col overflow-hidden")
      .children(
        processes !== null
          ? [
              TotalHeader(h, totalUsage(processes.map(({ usage }) => usage))),
              h.div
                .key("table")
                .class("flex-1 min-h-0 overflow-y-auto px-1.5 pb-2")
                .children(ResourceTable(h, { rows: resourceRows(processes, h.props, model), sort: model.sort })),
            ]
          : !h.props.connected
            ? CenterState(h, { text: "サーバー接続を待機中…" })
            : AsyncResult.isFailure(result)
              ? CenterState(h, {
                  heading: "リソースの使用状況を取得できませんでした",
                  text: failureMessage(result.cause),
                  alert: true,
                })
              : LoadingState(h, "リソースの使用状況を取得中…"),
      );
  },
});

/** `header`: what everything uses together. */
const TotalHeader = (h: H, total: ResourceUsage | null) =>
  h.header
    .key("total")
    .class(paneHeaderClass, "text-xs")
    .children(
      h.h2.class("min-w-0 truncate").children("合計"),
      total !== null &&
        h.div
          .class("shrink-0 pr-1.5 flex items-center gap-4 tabular-nums")
          .children(Total(h, "CPU", cpuLabel(total.cpuPercent)), Total(h, "メモリ", memoryLabel(total.memoryBytes))),
    );

const Total = (h: H, label: string, value: string) =>
  h.span.children(h.span.class("mr-1.5 text-tx-2").children(label), value);
