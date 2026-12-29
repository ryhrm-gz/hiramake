import { DateTime } from "effect";
import { Case } from "effect/ui/testing";
import { makeRepository, makeThread, makeWorkspace } from "../../fixtures/workspace";
import { worktreesForRepository } from "../../state/WorkspaceState";
import { buildThreadHistoryProps, ThreadHistory } from "./ThreadHistory";

const cwd = "/Users/me/hiramake";
const repository = makeRepository(cwd);

/** Counted from now, as the history goes by the real clock. */
const hoursAgo = (hours: number): string => DateTime.formatIso(DateTime.subtract(DateTime.nowUnsafe(), { hours }));

const threads = [
  makeThread({ title: "履歴を日付でグルーピングする", status: "running", lastActiveAt: hoursAgo(30) }),
  makeThread({ title: "サイドバーの長いブランチ名を省略表示にして", unread: true, lastActiveAt: hoursAgo(0.2) }),
  makeThread({ title: "起動にかかる時間を測って", unread: true, failed: true, lastActiveAt: hoursAgo(0.5) }),
  makeThread({ title: "README を整理して", provider: "antigravity", lastActiveAt: hoursAgo(24) }),
  makeThread({
    title: "WebGL のコンテキストが失われたときに、ターミナルが一瞬だけ真っ白になるちらつきを直して",
    lastActiveAt: hoursAgo(24 * 3),
  }),
  makeThread({ title: "テストを並列に動かす", lastActiveAt: hoursAgo(24 * 5) }),
  makeThread({ title: "通知の音を選べるようにして", lastActiveAt: hoursAgo(24 * 16) }),
  makeThread({ title: "アイコンを描き直して", provider: "antigravity", lastActiveAt: hoursAgo(24 * 50) }),
  makeThread({ title: "最初の画面を作って", lastActiveAt: hoursAgo(24 * 400) }),
].map((thread, i) => ({ ...thread, threadId: `t${i}`, repositoryId: cwd, cwd }));

const props = (shown: ReadonlyArray<(typeof threads)[number]>) => {
  const workspace = makeWorkspace({
    repositories: new Map([[cwd, repository]]),
    threads: new Map(shown.map((thread) => [thread.threadId, thread])),
  });
  return buildThreadHistoryProps(workspace, worktreesForRepository(workspace, repository)[0]!, {
    shownThreadId: "t2",
    canDelete: true,
    watchedThreads: [],
  });
};

export const ThreadHistoryCases = Case.make(ThreadHistory, {
  grouped: { props: props(threads) },
  empty: { props: props([]) },
});
