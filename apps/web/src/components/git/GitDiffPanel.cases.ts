import type { GitLineChange } from "@hiramake/protocol";
import { Case } from "effect/ui/testing";
import { changedFrom, type ChangesFixture, comparedFile, longPatch } from "../../fixtures/changes";
import {
  branchFile,
  conflictedFile,
  gitFailureLayer,
  gitLayer,
  gitLoadingLayer,
  makeGitStatus,
  modifiedFile,
} from "../../fixtures/git";
import { FIXTURE_CWD } from "../../fixtures/workspace";
import { atFirst, GitDiffPanelNoDeps } from "./GitDiffPanel";
import { type ChangesView, type Discard, GitDiffPanelMessage, type GitDiffPanelModel } from "./lib/GitDiffPanelModel";

const props = { path: FIXTURE_CWD, connected: true, active: true, composer: "t1", atWork: false, target: null };

const list = comparedFile(branchFile("apps/web/src/components/git/DiffFileList.ts", "modified", 6, 2));
const sidebar = comparedFile(branchFile("apps/web/src/components/app/Sidebar.ts", "modified", 6, 2));
const terminal = comparedFile(branchFile("apps/server/src/host/terminal.ts", "added", 48, 0));
const oldApi = comparedFile(branchFile("packages/protocol/src/old-api.ts", "deleted", 0, 12));
const moved = comparedFile(branchFile("docs/getting-started.md", "renamed", 0, 0, "docs/setup.md"));
const icon = comparedFile({ ...branchFile("apps/web/assets/icon.png", "modified", 0, 0), binary: true });
const script = comparedFile(branchFile("scripts/release.sh", "modified", 0, 0), {
  patch: "diff --git a/scripts/release.sh b/scripts/release.sh\nold mode 100644\nnew mode 100755\n",
});
const lockfile = comparedFile(branchFile("bun.lock", "modified", 9_214, 8_770), { patch: null });

const changes: ChangesFixture = {
  files: [sidebar, list, terminal, oldApi, moved, icon, script, lockfile],
  turns: [
    { title: "ファイルの並びを名前順にして", agoMinutes: 5, files: [list, sidebar] },
    { between: true, files: [script] },
    {
      title: "ターミナルの起動をサーバー側に移して。UI は今のままで、古い API は消していい",
      agoMinutes: 42,
      files: [terminal, oldApi, sidebar],
    },
    { gitAction: "commit", agoMinutes: 65, files: [moved] },
    { agoMinutes: 180, files: [icon, moved] },
  ],
  uncommitted: [list, sidebar],
  commits: [
    { subject: "feat(server): start terminals on the server", agoMinutes: 70, files: [terminal, oldApi] },
    { subject: "docs: call the guide what it is", agoMinutes: 200, files: [moved, icon] },
  ],
};

const status = makeGitStatus(FIXTURE_CWD, { branch: "feat/file-list", baseBranch: "main" });
const layer = (overrides: ChangesFixture = {}) => gitLayer({ status, changes: { ...changes, ...overrides } });
const on = (view: ChangesView) => [GitDiffPanelMessage.PickedView({ view })];

/** By their paths, as the server has them. */
const byPath = [icon, terminal, sidebar, list, moved, oldApi, script].toSorted((a, b) => (a.path < b.path ? -1 : 1));

/** The panel after the user threw these away, which are not among the files of the layer any more. */
const discarded = (
  view: "all" | "commits",
  ...files: ReadonlyArray<Pick<Discard, "path" | "origPath"> & { readonly lines?: GitLineChange }>
): GitDiffPanelModel => {
  const section = view === "all" ? "all" : "uncommitted";
  return {
    ...atFirst,
    view,
    lastDiscard: files.length,
    discards: files.map(({ path, origPath, lines = null }, index) => ({
      id: index + 1,
      section,
      from: changedFrom[section],
      path,
      origPath,
      lines,
      onlyNew: false,
      withAll: false,
      state: "discarded",
      seen: "before",
      undo: { from: "before", to: "after" },
    })),
  };
};

const longFile = comparedFile(branchFile("src/generated/values.ts", "added", 3000, 0), {
  patch: longPatch("src/generated/values.ts", 3000),
  truncated: true,
});

export const GitDiffPanelCases = Case.make(GitDiffPanelNoDeps, {
  all: { props, layer: layer() },
  reviewing: {
    props,
    layer: layer({
      reviews: [
        { path: sidebar.path, changed: false },
        { path: list.path, changed: true },
      ],
      sinceReview: [
        comparedFile(list, {
          additions: 1,
          deletions: 1,
          patch: [
            `--- a/${list.path}`,
            `+++ b/${list.path}`,
            "@@ -27,3 +27,3 @@ export const rows = (files: ReadonlyArray<string>) => {",
            "   const sorted = [...byFolder].sort(([a], [b]) => collator.compare(a, b));",
            "-  return sorted.map(([folder, files]) => ({ folder, files: files.sort() }));",
            "+  return sorted.map(([folder, files]) => ({ folder, files: files.toSorted(collator.compare) }));",
            " };",
            "",
          ].join("\n"),
        }),
      ],
    }),
  },
  reviewed: {
    props,
    layer: layer({
      files: [sidebar, list],
      reviews: [sidebar, list].map(({ path }) => ({ path, changed: false })),
    }),
  },
  byPath: { props, layer: layer({ files: byPath }) },
  discarded: {
    props,
    layer: layer({ files: byPath.filter((file) => file !== terminal && file !== moved && file !== sidebar) }),
    model: discarded("all", terminal, moved, sidebar),
  },
  discardedLines: {
    props,
    layer: layer({ files: [sidebar, list] }),
    model: discarded("all", {
      ...sidebar,
      lines: { from: { start: 30, count: 0 }, to: { start: 33, count: 2 } },
    }),
  },
  discardedUncommitted: {
    props,
    layer: layer({ uncommitted: [] }),
    model: discarded("commits", ...byPath),
  },
  atWork: { props: { ...props, atWork: true }, layer: layer({ files: byPath }) },
  turns: { props, messages: on("turns"), layer: layer() },
  turnRunning: {
    props,
    messages: on("turns"),
    layer: layer({
      turns: [{ title: "テストも足して", agoMinutes: 1, running: true, files: [list] }, ...(changes.turns ?? [])],
    }),
  },
  commits: { props, messages: on("commits"), layer: layer() },
  pushed: { props, messages: on("commits"), layer: layer({ baseBranch: null }) },
  noChanges: { props, layer: gitLayer({ status }) },
  nothingUncommitted: { props, layer: gitLayer({ status, changes: { baseBranch: null } }) },
  noTurns: { props, messages: on("turns"), layer: gitLayer({ status }) },
  noCommits: { props, messages: on("commits"), layer: gitLayer({ status }) },
  nothingUnpushed: { props, messages: on("commits"), layer: gitLayer({ status, changes: { baseBranch: null } }) },
  loading: { props, layer: gitLoadingLayer },
  slowNetwork: { props, messages: on("turns"), layer: layer({ latency: "1500 millis" }) },
  failed: { props, layer: gitFailureLayer("fatal: not a git repository (or any of the parent directories): .git") },
  disconnected: { props: { ...props, connected: false }, layer: layer() },
  longDiff: { props, layer: layer({ files: [longFile, list] }) },
  /** Its heading stays above that of the file, though the list has long left it out. */
  longTurn: {
    props,
    messages: on("turns"),
    layer: layer({ turns: [{ title: "値を作り直して", agoMinutes: 5, files: [longFile, list] }] }),
  },
  manyFiles: {
    props,
    layer: layer({
      files: Array.from({ length: 80 }, (_, i) =>
        comparedFile(
          branchFile(`packages/very/deeply/nested/directory/structure/module-${i}/index.ts`, "modified", 6, 2),
        ),
      ),
      totalFiles: 1240,
    }),
  },
  conflicted: {
    props,
    layer: gitLayer({
      status: { ...status, files: [conflictedFile(list.path), modifiedFile(sidebar.path, 6, 2)] },
      changes,
    }),
  },
});
