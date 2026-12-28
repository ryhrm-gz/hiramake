import type { ProviderKind, ResourceProcess, ResourceUsage } from "@hiramake/protocol";
import type { ResourcePanelProps, ResourceSort } from "./ResourcePanelModel";

type ResourceKind =
  | { readonly _tag: "Worktree" | "Terminal" | "Processes" | "App" | "Process" }
  | { readonly _tag: "Thread"; readonly provider: ProviderKind };

interface ResourceNode {
  readonly key: string;
  readonly kind: ResourceKind;
  readonly label: string;
  /** What tells it from others of the same name. */
  readonly detail: string;
  /** Its own, or of all below it if it is no process. Null if the system tells none. */
  readonly usage: ResourceUsage | null;
  readonly children: ReadonlyArray<ResourceNode>;
  /** Whether it can be folded, and if so whether it is open at first. */
  readonly fold: "open" | "closed" | null;
}

export interface ResourceRow extends Pick<ResourceNode, "key" | "kind" | "label" | "detail" | "usage"> {
  readonly depth: number;
  /** Null if it can't be folded. */
  readonly open: boolean | null;
}

/** What all of them use, or null if the system tells it of none. */
export const totalUsage = (usages: ReadonlyArray<ResourceUsage | null>): ResourceUsage | null => {
  const known = usages.filter((usage) => usage !== null);
  if (known.length === 0) return null;
  return {
    cpuPercent: known.reduce((total, { cpuPercent }) => total + cpuPercent, 0),
    memoryBytes: known.reduce((total, { memoryBytes }) => total + memoryBytes, 0),
  };
};

/** What WebKit runs for the page, in processes of its own. */
const WEBKIT_LABELS: Readonly<Record<string, string>> = {
  "com.apple.WebKit.WebContent": "Web コンテンツ",
  "com.apple.WebKit.GPU": "GPU 描画",
  "com.apple.WebKit.Networking": "ネットワーク",
};

const processLabel = ({ owner, name }: ResourceProcess): string => {
  if (owner._tag !== "App") return name;
  switch (owner.part) {
    case "window":
      return "アプリ";
    case "server":
      return "サーバー";
    case "helper":
      return WEBKIT_LABELS[name] ?? name;
  }
};

/** The processes, each under the one that started it if that is among them, in the order they were started in. */
const processNodes = (processes: ReadonlyArray<ResourceProcess>): ReadonlyArray<ResourceNode> => {
  const pids = new Set(processes.map(({ pid }) => pid));
  const node = (process: ResourceProcess): ResourceNode => {
    const label = processLabel(process);
    return {
      key: `process:${process.pid}`,
      kind: { _tag: "Process" },
      label,
      detail: label === process.name ? process.args : process.name,
      usage: process.usage,
      children: processes.filter(({ parentPid }) => parentPid === process.pid).map(node),
      fold: null,
    };
  };
  return processes.filter(({ parentPid }) => parentPid === null || !pids.has(parentPid)).map(node);
};

const group = (
  options: Pick<ResourceNode, "key" | "kind" | "label" | "detail" | "children"> & {
    readonly fold: "open" | "closed";
    readonly processes: ReadonlyArray<ResourceProcess>;
  },
): ResourceNode => {
  const { processes, ...node } = options;
  return { ...node, usage: totalUsage(processes.map(({ usage }) => usage)) };
};

/** The worktrees that have processes, with their tabs, and last what hiramake itself runs. */
const resourceTree = (
  processes: ReadonlyArray<ResourceProcess>,
  { worktrees, threads, terminals }: ResourcePanelProps,
): ReadonlyArray<ResourceNode> => {
  const threadsById = new Map(threads.map((thread) => [thread.threadId, thread]));
  const listed = new Set(worktrees.map(({ path }) => path));
  /** The folder of the worktree it is in; null for hiramake's own, and "" for one of a worktree that is not listed. */
  const pathOf = ({ owner }: ResourceProcess): string | null => {
    if (owner._tag === "App") return null;
    const path =
      owner._tag === "Thread"
        ? threadsById.get(owner.threadId)?.path
        : owner._tag === "Terminal"
          ? owner.cwd
          : owner.path;
    return path != null && listed.has(path) ? path : "";
  };
  const byPath = Map.groupBy(processes, pathOf);

  /** The tabs in the order of the threads, the newest first, then the terminals, then what is no tab's. */
  const tabs = (path: string, all: ReadonlyArray<ResourceProcess>): ReadonlyArray<ResourceNode> => {
    const byTab = Map.groupBy(all, ({ owner }) =>
      owner._tag === "Thread" ? owner.threadId : owner._tag === "Terminal" ? owner.terminalId : "",
    );
    const tab = (key: string, kind: ResourceKind, label: string, own: ReadonlyArray<ResourceProcess>) =>
      group({ key, kind, label, detail: "", children: processNodes(own), fold: "closed", processes: own });
    return [
      ...threads.flatMap(({ threadId, title, provider }) => {
        const own = byTab.get(threadId);
        return own === undefined ? [] : [tab(`thread:${threadId}`, { _tag: "Thread", provider }, title, own)];
      }),
      ...[...byTab].flatMap(([id, own]) => {
        if (id === "") return [];
        const { owner } = own[0]!;
        // One that the page has yet to hear of has no title.
        if (owner._tag === "Thread") return threadsById.has(id) ? [] : [tab(`thread:${id}`, { _tag: "Processes" }, "スレッド", own)];
        const run = owner._tag === "Terminal" ? owner.run : null;
        return [tab(`terminal:${id}`, { _tag: "Terminal" }, run ?? terminals[id] ?? "ターミナル", own)];
      }),
      ...[...byTab].flatMap(([id, own]) =>
        id === "" ? [tab(`other:${path}`, { _tag: "Processes" }, "その他のプロセス", own)] : [],
      ),
    ];
  };

  const worktree = (path: string, label: string, detail: string): ReadonlyArray<ResourceNode> => {
    const own = byPath.get(path);
    if (own === undefined) return [];
    const kind = { _tag: "Worktree" } as const;
    return [
      group({ key: `worktree:${path}`, kind, label, detail, children: tabs(path, own), fold: "open", processes: own }),
    ];
  };

  const app = byPath.get(null) ?? [];
  return [
    ...worktrees.flatMap(({ path, label, project }) => worktree(path, label, project)),
    ...worktree("", "その他の Worktree", ""),
    ...(app.length === 0
      ? []
      : [
          group({
            key: "app",
            kind: { _tag: "App" },
            label: "hiramake",
            detail: "アプリ本体",
            children: processNodes(app),
            fold: "closed",
            processes: app,
          }),
        ]),
  ];
};

const amount = ({ usage }: ResourceNode, sort: ResourceSort): number =>
  usage === null ? -1 : sort === "cpu" ? usage.cpuPercent : usage.memoryBytes;

/** The rows to show, from the top: those in a folded one are left out. */
export const resourceRows = (
  processes: ReadonlyArray<ResourceProcess>,
  props: ResourcePanelProps,
  { sort, toggled }: { readonly sort: ResourceSort | null; readonly toggled: ReadonlyArray<string> },
): ReadonlyArray<ResourceRow> => {
  const rows = (nodes: ReadonlyArray<ResourceNode>, depth: number): ReadonlyArray<ResourceRow> =>
    (sort === null ? nodes : nodes.toSorted((a, b) => amount(b, sort) - amount(a, sort))).flatMap(
      ({ children, fold, ...node }) => {
        const open = fold === null ? null : (fold === "open") !== toggled.includes(node.key);
        return [{ ...node, depth, open }, ...(open === false ? [] : rows(children, depth + 1))];
      },
    );
  return rows(resourceTree(processes, props), 0);
};

/** Of one core, as in the Activity Monitor: 250% is two and a half of them. */
export const cpuLabel = (percent: number): string => `${percent.toFixed(1)}%`;

const MB = 1024 * 1024;

export const memoryLabel = (bytes: number): string => {
  if (bytes >= 1000 * MB) return `${(bytes / (1024 * MB)).toFixed(2)} GB`;
  return `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB`;
};
