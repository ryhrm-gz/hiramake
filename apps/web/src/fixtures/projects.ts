/**
 * Projects in the states the UI shows them in, and fake Layers for what the user does with them.
 */
import { Effect, Layer } from "effect";
import type { ProjectState, ProjectThread, WorkspaceState } from "@hiramake/protocol";
import { CommandError, SetEffort, SetModel } from "../services/Commands";
import {
  ClearProjectWaits,
  CompleteProjectThread,
  ConfirmDeleteMemo,
  ConfirmDeleteProject,
  CreateProject,
  DeclineProjectThread,
  DeleteProject,
  DeleteProjectMemo,
  LookAtProjects,
  PauseProject,
  ProjectMemoVersions,
  ProjectUsage,
  RefreshProjectMemos,
  ResumeProject,
  SavedMemo,
  SaveProjectMemo,
  SetProjectUsageResume,
  SettleProjectActions,
  StartProjectThreads,
  UpdateProject,
} from "../services/ProjectCommands";
import type { TimelineItem } from "../state/Timeline";
import {
  approval,
  assistantMessage,
  at,
  FIXTURE_CWD,
  LONG_REPOSITORY,
  makeThread,
  makeWorktree,
  sampleWorkspace,
  userMessage,
} from "./workspace";

export const PROJECT_FOLDER = "/Users/me/.hiramake/projects/p1";

// --- State -----------------------------------------------------------------

export const makeProjectThread = (overrides: Partial<ProjectThread> = {}): ProjectThread => ({
  itemId: "i1",
  repositoryId: FIXTURE_CWD,
  title: "一般のページ",
  text: "設定の「一般」を新しい部品に置き換えてください。見た目は変えません。",
  doneWhen: "今のテストがすべて通り、画面の見た目が変わらない",
  stage: "proposed",
  threadId: null,
  held: null,
  batch: "turn-1",
  note: "",
  awaitedUntil: null,
  declared: null,
  report: null,
  fixes: [],
  completed: null,
  createdAt: at(0),
  ...overrides,
});

export const makeProject = (overrides: Partial<ProjectState> = {}): ProjectState => ({
  projectId: "p1",
  name: "設定画面の作り直し",
  goal: "設定画面を新しい部品だけで書く",
  instructions: "",
  briefVersion: 1,
  repositoryIds: [FIXTURE_CWD],
  folder: PROJECT_FOLDER,
  leadId: "lead",
  settings: {
    newThreads: "propose",
    maxRunning: 3,
    autoFix: true,
    patrol: "off",
    threadModel: { provider: "claude", model: null, effort: null },
    usageLine: null,
    memberApprovals: "user",
  },
  paused: null,
  usageResume: null,
  threads: [],
  timers: [],
  actions: [],
  notifiedApprovals: [],
  memos: [],
  patrol: { at: null, seen: "", report: null },
  createdSeq: 10,
  ...overrides,
});

const report = (outcome: NonNullable<ProjectThread["report"]>["outcome"]) => ({ outcome, text: "", at: at(60) });

const started = (id: string, title: string, overrides: Partial<ProjectThread> = {}): ProjectThread =>
  makeProjectThread({ itemId: `i-${id}`, title, stage: "started", threadId: `t-${id}`, ...overrides });

/** A project with a thread in each state, and what its agents have written down. */
export const sampleProject = (overrides: Partial<ProjectState> = {}): ProjectState =>
  makeProject({
    instructions: "コンポーネントは小さく分ける。\n文言は i18n のカタログに置く。",
    repositoryIds: [FIXTURE_CWD, LONG_REPOSITORY],
    threads: [
      started("inventory", "使っている部品の洗い出し", { completed: "reported", report: report("done") }),
      started("base", "部品の土台", { completed: "merged", report: report("review") }),
      started("general", "一般のページ", { report: report("review") }),
      started("keys", "ショートカットのページ", { report: report("stuck") }),
      started("agents", "エージェントのページ", { awaitedUntil: at(86_400) }),
      started("notify", "通知のページ", { awaitedUntil: at(86_400) }),
      makeProjectThread({
        itemId: "i-usage",
        title: "使用量のページ",
        stage: "waiting",
        awaitedUntil: at(86_400),
      }),
      makeProjectThread({ itemId: "i-docs", title: "README の画面の説明を直す", repositoryId: LONG_REPOSITORY }),
    ],
    memos: [
      { memoId: "m1", title: "部品の対応表", version: 42, updatedAt: at(3600), updatedBy: "t-inventory" },
      { memoId: "m2", title: "決めたこと", version: 38, updatedAt: at(1800), updatedBy: null },
    ],
    ...overrides,
  });

/** `sampleWorkspace` with a project in it, whose threads that were started each have a worktree. */
export const sampleProjectWorkspace = (project: ProjectState = sampleProject()): WorkspaceState => {
  const workspace = sampleWorkspace();
  const member = { role: "member", projectId: project.projectId, brief: 1 } as const;
  const works = new Set(["t-agents", "t-notify"]);
  const members = project.threads.flatMap(({ threadId, title, repositoryId }, index) =>
    threadId === null
      ? []
      : [
          {
            thread: makeThread({
              threadId,
              title,
              repositoryId,
              worktreeId: `w-${threadId}`,
              cwd: `/wt/${threadId}`,
              createdSeq: 11 + index,
              project: member,
              status: works.has(threadId) ? "running" : "idle",
              activeTurnId: works.has(threadId) ? "turn-1" : null,
              gitAction: threadId === "t-notify" ? "resolveConflicts" : null,
              lastActiveAt: at(600 + index),
            }),
            worktree: makeWorktree(`/wt/${threadId}`, repositoryId, `project/${threadId}`, {
              worktreeId: `w-${threadId}`,
              title,
              createdSeq: 11 + index,
            }),
          },
        ],
  );
  const lead = makeThread({
    threadId: project.leadId,
    title: project.name,
    repositoryId: null,
    cwd: project.folder,
    createdSeq: project.createdSeq,
    project: { role: "lead", projectId: project.projectId, brief: 1 },
    lastActiveAt: at(700),
  });
  return {
    ...workspace,
    projects: new Map([[project.projectId, project]]),
    worktrees: new Map([
      ...workspace.worktrees,
      ...members.map(({ worktree }) => [worktree.worktreeId, worktree] as const),
    ]),
    threads: new Map([
      ...workspace.threads,
      [lead.threadId, lead],
      ...members.map(({ thread }) => [thread.threadId, thread] as const),
    ]),
  };
};

export const projectApproval = approval("Bash", { command: "bun test" }, { requestId: "req-project" });

/** The lead's thread: a greeting, a proposal, a result and a suggestion for the instructions. */
export const leadTimeline = (): ReadonlyArray<TimelineItem> => [
  assistantMessage("「設定画面の作り直し」を担当します。まず今の部品を洗い出してから、ページごとに分けて進めます。", {
    id: "lead-hello",
    at: at(1),
  }),
  userMessage("いいね。見た目は変えないで進めて", { id: "lead-user", at: at(30) }),
  {
    _tag: "ThreadsProposed",
    id: "lead-proposal",
    turnId: "turn-1",
    at: at(40),
    note: "差分を見比べて、残りのページを提案します",
    threads: [
      {
        itemId: "i-general",
        repositoryId: FIXTURE_CWD,
        title: "一般のページ",
        text: "設定の「一般」を新しい部品に置き換えてください。見た目は変えません。",
        doneWhen: "今のテストがすべて通り、画面の見た目が変わらない",
      },
      {
        itemId: "i-docs",
        repositoryId: LONG_REPOSITORY,
        title: "README の画面の説明を直す",
        text: "設定画面の説明を、新しいページの分け方に合わせてください。",
        doneWhen: "",
      },
    ],
  },
  {
    _tag: "ProjectNote",
    id: "lead-result",
    turnId: "turn-1",
    at: at(600),
    message: {
      _tag: "Results",
      items: [{ itemId: "i-general", title: "一般のページ", outcome: "review" }],
      overdue: false,
    },
  },
  assistantMessage("「一般のページ」の差分を確認しました。見た目は変わっていません。マージして大丈夫です。", {
    id: "lead-review",
    at: at(620),
  }),
  {
    _tag: "ActionsProposed",
    id: "lead-action",
    turnId: "turn-1",
    at: at(630),
    note: "指示を更新して次のページに進めます",
    actions: [
      {
        actionId: "a1",
        summary: "プロジェクトの指示に追記する",
        reason: "設定の行を共通の部品でそろえるため",
        action: {
          _tag: "UpdateProject",
          patch: {},
          appendInstructions: "設定の行は、必ず共通の部品で書く。",
        },
      },
    ],
  },
];

// --- Commands and queries ---------------------------------------------------

type Answer = <A>(value: A) => Effect.Effect<A, CommandError>;

/** What the panel of a project's thread runs. */
const threadCommands = (answer: Answer) =>
  Layer.mergeAll(
    StartProjectThreads.toLayer(() => answer(undefined)),
    DeclineProjectThread.toLayer(() => answer(undefined)),
    SettleProjectActions.toLayer(() => answer(undefined)),
    ClearProjectWaits.toLayer(() => answer(undefined)),
    ResumeProject.toLayer(() => answer(undefined)),
    SetProjectUsageResume.toLayer(() => answer(undefined)),
  );

const answers = {
  soon: (value) => Effect.succeed(value).pipe(Effect.delay("400 millis")),
  never: () => Effect.never,
} satisfies Record<string, Answer>;

export const threadProjectCommandsLayer = threadCommands(answers.soon);
export const threadProjectCommandsPendingLayer = threadCommands(answers.never);
export const threadProjectCommandsFailingLayer = (message: string) =>
  threadCommands(() => Effect.fail(new CommandError({ message })));

const memoVersions = ({ memoId, version }: { readonly memoId: string; readonly version: number }) =>
  memoId === "m1"
    ? ([
        {
          version,
          title: "部品の対応表",
          text: "| 今の部品 | 新しい部品 |\n| --- | --- |\n| `ToggleRow` | `SettingRow` |\n| `PickerRow` | `SettingRow` |\n\n`ColorRow` だけは置き換えません。",
          at: at(3600),
          by: "t-inventory",
        },
        {
          version: version - 5,
          title: "部品の対応表",
          text: "| 今の部品 | 新しい部品 |\n| --- | --- |\n| `ToggleRow` | `SettingRow` |",
          at: at(600),
          by: "lead",
        },
      ] as const)
    : ([{ version, title: "決めたこと", text: "- 見た目は変えない", at: at(1800), by: null }] as const);

/** What the panels of a project read. */
export const projectQueriesLayer = Layer.mergeAll(
  ProjectMemoVersions.toLayer((args) => Effect.succeed(memoVersions(args))),
  ProjectUsage.toLayer(() =>
    Effect.succeed([
      { threadId: "lead", turns: 6, durationMs: 410_000, costUsd: 1.284 },
      { threadId: "t-general", turns: 2, durationMs: 1_260_000, costUsd: 3.91 },
      { threadId: "t-agents", turns: 1, durationMs: 95_000, costUsd: null },
    ]),
  ),
  RefreshProjectMemos.toLayer(() => Effect.void),
);

const projectCommands = (answer: Answer, { confirm = false }: { readonly confirm?: boolean } = {}) =>
  Layer.mergeAll(
    threadCommands(answer),
    CreateProject.toLayer(() => answer({ projectId: "p1", folder: PROJECT_FOLDER, seq: 1000 })),
    UpdateProject.toLayer(() => answer(undefined)),
    LookAtProjects.toLayer(() => Effect.void),
    ConfirmDeleteProject.toLayer(() => Effect.succeed(confirm)),
    DeleteProject.toLayer(() => answer(undefined)),
    PauseProject.toLayer(() => answer(undefined)),
    CompleteProjectThread.toLayer(() => answer(undefined)),
    SaveProjectMemo.toLayer(({ memoId }) => answer(SavedMemo.Saved({ memoId: memoId ?? "m1" }))),
    ConfirmDeleteMemo.toLayer(() => Effect.succeed(confirm)),
    DeleteProjectMemo.toLayer(() => answer(undefined)),
    SetModel.toLayer(() => answer(undefined)),
    SetEffort.toLayer(() => answer(undefined)),
    projectQueriesLayer,
  );

/** All that the user does with a project, and what its panels read. */
export const projectCommandsLayer = projectCommands(answers.soon);
export const projectCommandsFailingLayer = (message: string) =>
  projectCommands(() => Effect.fail(new CommandError({ message })));
