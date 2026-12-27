import { expect, test } from "bun:test";
import type { ResourceProcess } from "@hiramake/protocol";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { buildResourcePanelProps } from "../../src/components/resources/lib/ResourcePanelModel";
import { cpuLabel, memoryLabel, resourceRows } from "../../src/components/resources/lib/resourceRows";
import { ResourcePanelNoDeps } from "../../src/components/resources/ResourcePanel";
import { makeProcess, sampleProcesses } from "../../src/fixtures/resources";
import { FEAT_WORKTREE, FIXTURE_CWD, sampleWorkspace } from "../../src/fixtures/workspace";
import { CommandError } from "../../src/services/Commands";

const tabs = { [FIXTURE_CWD]: { items: ["files", "terminal-4", "terminal-1"], active: "files" } } as const;
const props = buildResourcePanelProps(sampleWorkspace(), tabs, true);

const rowsOf = (
  processes: ReadonlyArray<ResourceProcess>,
  { sort = null, toggled = [] }: Partial<Parameters<typeof resourceRows>[2]> = {},
) => resourceRows(processes, props, { sort, toggled });
const outline = (rows: ReturnType<typeof rowsOf>) => rows.map(({ depth, key }) => `${"  ".repeat(depth)}${key}`);

test("lists the worktrees in the sidebar's order with their tabs, and what hiramake runs at the end", () => {
  expect(outline(rowsOf(sampleProcesses))).toEqual([
    `worktree:${FIXTURE_CWD}`,
    "  thread:t-main",
    "  terminal:terminal-1",
    `worktree:${FEAT_WORKTREE}`,
    "  thread:t-feat",
    `  other:${FEAT_WORKTREE}`,
    "app",
  ]);
  // The second terminal of its worktree, as its tab is called too.
  expect(rowsOf(sampleProcesses).find(({ key }) => key === "terminal:terminal-1")?.label).toBe("ターミナル 2");
});

test("adds up what a tab, a worktree and hiramake use, and nests the processes in an open tab", () => {
  const rows = rowsOf(sampleProcesses, { toggled: ["thread:t-feat", "app", `worktree:${FIXTURE_CWD}`] });
  expect(outline(rows)).toEqual([
    `worktree:${FIXTURE_CWD}`,
    `worktree:${FEAT_WORKTREE}`,
    "  thread:t-feat",
    "    process:200",
    "      process:201",
    "        process:202",
    `  other:${FEAT_WORKTREE}`,
    "app",
    "  process:100",
    "    process:101",
    "  process:110",
    "  process:111",
    "  process:112",
  ]);
  const cpu = (key: string) => rows.find((row) => row.key === key)?.usage?.cpuPercent;
  expect(cpu("thread:t-feat")).toBeCloseTo(18.6 + 243.8);
  expect(cpu(`worktree:${FEAT_WORKTREE}`)).toBeCloseTo(18.6 + 243.8 + 0.1);
  expect(cpu("app")).toBeCloseTo(13);
  // A process has only its own, though others are below it.
  expect(cpu("process:200")).toBe(18.6);
  expect(rows.filter(({ key }) => key.startsWith("process:1")).map(({ label }) => label)).toEqual([
    "アプリ",
    "サーバー",
    "Web コンテンツ",
    "GPU 描画",
    "ネットワーク",
  ]);
});

test("sorts the rows of each level by what they use, with the unknown at the end", () => {
  const rows = rowsOf(sampleProcesses, { sort: "memory", toggled: ["terminal:terminal-1"] });
  expect(outline(rows)).toEqual([
    `worktree:${FEAT_WORKTREE}`,
    "  thread:t-feat",
    `  other:${FEAT_WORKTREE}`,
    `worktree:${FIXTURE_CWD}`,
    "  thread:t-main",
    "  terminal:terminal-1",
    "    process:300",
    "      process:301",
    "      process:302",
    "app",
  ]);
});

test("still lists what belongs to a worktree that is gone, or to a thread not heard of yet", () => {
  const rows = rowsOf([
    makeProcess(1, "node", { _tag: "Worktree", path: "/gone" }),
    makeProcess(2, "claude", { _tag: "Thread", threadId: "t-new" }, { usage: null }),
  ]);
  expect(rows.map(({ key, label, usage }) => [key, label, usage === null])).toEqual([
    ["worktree:", "その他の Worktree", false],
    ["thread:t-new", "スレッド", true],
    ["other:", "その他のプロセス", false],
  ]);
});

test("writes the numbers as the Activity Monitor does", () => {
  expect([0, 4.25, 243.84].map(cpuLabel)).toEqual(["0.0%", "4.3%", "243.8%"]);
  expect([2.1, 212, 1340].map((mb) => memoryLabel(mb * 1024 * 1024))).toEqual(["2.1 MB", "212 MB", "1.31 GB"]);
});

test("ResourcePanel shows the total, unfolds a tab, and sorts by a column until it is clicked again", () => {
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(ResourcePanelNoDeps, props);
    s.expect(Locator.text("リソースの使用状況を取得中…")).toExist();
    s.loaded("resources", sampleProcesses);
    s.expect(HtmlLocator.role("heading", { name: "合計" })).toExist();
    s.expect(Locator.text("280.2%", { exact: false })).toExist();

    const terminal = HtmlLocator.role("button", { name: "ターミナル 2" });
    s.expect(terminal).toHaveAttribute("aria-expanded", "false");
    s.expect(Locator.text("sudo")).toBeAbsent();
    s.click(terminal).expect(terminal).toHaveAttribute("aria-expanded", "true");
    s.expect(Locator.text("sudo")).toExist();
    s.expect(Locator.text("—")).toExist();

    const memory = HtmlLocator.role("columnheader", { name: "メモリ" });
    s.expect(memory).toHaveAttribute("aria-sort", false);
    s.click(HtmlLocator.role("button", { name: "メモリ" })).expect(memory).toHaveAttribute("aria-sort", "descending");
    s.click(HtmlLocator.role("button", { name: "メモリ" })).expect(memory).toHaveAttribute("aria-sort", false);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("ResourcePanel says why there is nothing to show", () => {
  Effect.gen(function* () {
    const offline = yield* HtmlScene.make(ResourcePanelNoDeps, { ...props, connected: false });
    offline.expect(Locator.text("サーバー接続を待機中…")).toExist();
    const failed = yield* HtmlScene.make(ResourcePanelNoDeps, props);
    failed.loadFailed("resources", new CommandError({ message: "読めません" }));
    failed.expect(HtmlLocator.role("alert")).toHaveText(/読めません/);
  }).pipe(Effect.scoped, Effect.runSync);
});
