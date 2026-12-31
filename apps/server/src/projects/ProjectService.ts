import { Clock, Context, Effect, FileSystem, Layer, Path } from "effect";
import {
  type AppEvent,
  InvalidProject,
  isAtWork,
  type ModelChoice,
  placeAt,
  type ProjectAction,
  type ProjectActionOutcome,
  ProjectNotFound,
  type ProjectPatch,
  type ProjectSettings,
  type ProjectState,
  type ProjectThreadUsage,
  ProviderEffortLevels,
  type ProviderUnavailable,
  type WorkspaceState,
} from "@hiramake/protocol";
import { GitActionService } from "../git/GitActionService";
import { GitService } from "../git/GitService";
import { PullRequestService } from "../git/PullRequestService";
import { ProviderService } from "../providers/ProviderService";
import { UsageStops } from "../providers/UsageStops";
import { serverMessages } from "../host/ServerLanguage";
import { RepositoryService } from "../repositories/RepositoryService";
import { WorktreeService } from "../repositories/WorktreeService";
import { EventStore } from "../store/EventStore";
import { resumedText, welcomeText } from "./projectMessages";
import { ProjectRunner } from "./ProjectRunner";
import { WAIT_MILLIS } from "./projectRules";

const MAX_NAME_CHARS = 60;

const defaultSettings = (threadModel: ModelChoice): ProjectSettings => ({
  newThreads: "propose",
  maxRunning: 3,
  autoFix: true,
  patrol: "off",
  threadModel,
  usageLine: null,
  memberApprovals: "user",
});

const invalid = (message: string) => new InvalidProject({ message });

const checkedName = (name: string) => {
  const trimmed = name.trim();
  if (trimmed === "") return Effect.fail(invalid(serverMessages()("project.withoutName")));
  return trimmed.length > MAX_NAME_CHARS
    ? Effect.fail(invalid(serverMessages()("project.nameTooLong", { max: MAX_NAME_CHARS })))
    : Effect.succeed(trimmed);
};

const checkedRepositories = ({ repositories }: WorkspaceState, repositoryIds: ReadonlyArray<string>) => {
  const listed = [...new Set(repositoryIds)].filter((id) => repositories.get(id)?.removed === false);
  return listed.length === 0
    ? Effect.fail(invalid(serverMessages()("project.withoutRepository")))
    : Effect.succeed(listed);
};

const checkedModel = ({ provider, model, effort }: ModelChoice) =>
  effort !== null && !ProviderEffortLevels[provider].includes(effort)
    ? Effect.fail(invalid(serverMessages()("settings.unsupportedEffort", { effort, provider })))
    : Effect.succeed({ provider, model: model?.trim() || null, effort });

/** What the user does with projects. What a project does by itself is up to `ProjectRunner`. */
export class ProjectService extends Context.Service<
  ProjectService,
  {
    /** Makes the project, whose lead begins with a word to the user. */
    create(input: {
      readonly name: string;
      readonly goal: string;
      readonly repositoryIds: ReadonlyArray<string>;
      readonly lead: ModelChoice;
    }): Effect.Effect<
      { readonly projectId: string; readonly folder: string; readonly seq: number },
      InvalidProject | ProviderUnavailable
    >;
    update(projectId: string, patch: ProjectPatch): Effect.Effect<void, ProjectNotFound | InvalidProject>;
    /** With its lead and memos. The other threads stay, as any of the user's. */
    delete(projectId: string): Effect.Effect<void>;
    /** Ends the turns of all of the project's agents. Nothing starts by itself until `resume`. */
    pause(projectId: string): Effect.Effect<void, ProjectNotFound>;
    /** Has all go on that was cut short, by `pause` or the end of the app. */
    resume(projectId: string): Effect.Effect<void, ProjectNotFound>;
    /** Sets whether usage-stopped threads of the project resume automatically when the usage limit resets. */
    setUsageResume(projectId: string, resume: boolean): Effect.Effect<void, ProjectNotFound>;
    /** Starts threads that were proposed, or could not be started, as soon as there is room. The lead waits for them. */
    startThreads(projectId: string, itemIds: ReadonlyArray<string>): Effect.Effect<void, ProjectNotFound>;
    declineThread(projectId: string, itemId: string): Effect.Effect<void, ProjectNotFound>;
    completeThread(projectId: string, itemId: string, completed: boolean): Effect.Effect<void, ProjectNotFound>;
    /** Has the lead no longer wait for anything. */
    clearWaits(projectId: string): Effect.Effect<void, ProjectNotFound>;
    settleActions(
      projectId: string,
      input: { readonly actionIds: ReadonlyArray<string>; readonly approved: boolean },
    ): Effect.Effect<void, ProjectNotFound>;
    usage(projectId: string): Effect.Effect<ReadonlyArray<ProjectThreadUsage>, ProjectNotFound>;
  }
>()("hiramake/server/projects/ProjectService") {
  /** Each project has a folder in `folders`, in which its lead works. */
  static readonly layer = ({ folders }: { readonly folders: string }) =>
    Layer.effect(
      ProjectService,
      Effect.gen(function* () {
        const store = yield* EventStore;
        const providers = yield* ProviderService;
        const git = yield* GitService;
        const gitActions = yield* GitActionService;
        const pullRequests = yield* PullRequestService;
        const repositories = yield* RepositoryService;
        const worktrees = yield* WorktreeService;
        const usageStops = yield* UsageStops;
        const runner = yield* ProjectRunner;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const find = Effect.fnUntraced(function* (projectId: string) {
          return (yield* store.workspace).projects.get(projectId) ?? (yield* new ProjectNotFound({ projectId }));
        });

        /** Appends what `decide` finds called for in the project as it is by then, and has it looked at. */
        const change = Effect.fnUntraced(function* (
          projectId: string,
          decide: (project: ProjectState) => ReadonlyArray<AppEvent>,
        ) {
          yield* find(projectId);
          yield* store.appendFrom(({ projects }) => {
            const project = projects.get(projectId);
            return project === undefined ? [] : decide(project);
          });
          yield* runner.look(projectId);
        });

        const create: ProjectService["Service"]["create"] = Effect.fn("ProjectService.create")(function* (input) {
          const name = yield* checkedName(input.name);
          const repositoryIds = yield* checkedRepositories(yield* store.workspace, input.repositoryIds);
          const lead = yield* checkedModel(input.lead);
          const projectId = crypto.randomUUID();
          const leadId = crypto.randomUUID();
          const folder = path.join(folders, projectId);
          yield* fs.makeDirectory(folder, { recursive: true }).pipe(Effect.mapError(({ message }) => invalid(message)));
          const seq = yield* store.append({
            _tag: "ProjectCreated",
            projectId,
            name,
            goal: input.goal.trim(),
            repositoryIds,
            folder,
            leadId,
            settings: defaultSettings(lead),
          });
          const project = yield* find(projectId).pipe(Effect.orDie);
          yield* providers
            .startThread({
              threadId: leadId,
              provider: lead.provider,
              cwd: folder,
              model: lead.model ?? undefined,
              effort: lead.effort ?? undefined,
              title: name,
              project: { projectId, role: "lead" },
              initialMessage: { text: "", project: { _tag: "Welcome" }, forAgent: welcomeText(project) },
            })
            .pipe(
              Effect.tapError(() => remove(projectId)),
              // The message has no files.
              Effect.catchTag("AttachmentNotFound", Effect.die),
            );
          return { projectId, folder, seq };
        });

        const update = Effect.fn("ProjectService.update")(function* (projectId: string, patch: ProjectPatch) {
          const before = yield* find(projectId);
          const name = patch.name === undefined ? undefined : yield* checkedName(patch.name);
          const repositoryIds =
            patch.repositoryIds === undefined
              ? undefined
              : yield* checkedRepositories(yield* store.workspace, patch.repositoryIds);
          const threadModel =
            patch.settings?.threadModel === undefined ? undefined : yield* checkedModel(patch.settings.threadModel);
          yield* change(projectId, ({ leadId, name: earlier }) => [
            {
              _tag: "ProjectUpdated",
              projectId,
              ...patch,
              ...(name === undefined ? {} : { name }),
              ...(patch.goal === undefined ? {} : { goal: patch.goal.trim() }),
              ...(patch.instructions === undefined ? {} : { instructions: patch.instructions.trim() }),
              ...(repositoryIds === undefined ? {} : { repositoryIds }),
              ...(patch.settings === undefined
                ? {}
                : { settings: { ...patch.settings, ...(threadModel === undefined ? {} : { threadModel }) } }),
            },
            // The lead goes by the project's name.
            ...(name === undefined || name === earlier
              ? []
              : [{ _tag: "ThreadRenamed" as const, threadId: leadId, title: name }]),
          ]);
          if (patch.settings?.usageLine !== undefined) yield* applyUsageLine(before, patch.settings.usageLine);
        });

        const threadIdsOf = ({ leadId, threads }: ProjectState): ReadonlyArray<string> => [
          leadId,
          ...threads.flatMap(({ threadId }) => threadId ?? []),
        ];

        const applyUsageLine = Effect.fnUntraced(function* (project: ProjectState, line: ProjectSettings["usageLine"]) {
          const { threads } = yield* store.workspace;
          yield* Effect.forEach(
            threadIdsOf(project).filter((threadId) => threads.has(threadId)),
            (threadId) =>
              line === null ? usageStops.clear(threadId) : usageStops.set(threadId, { lines: [line], resume: true }),
            { discard: true },
          );
        });

        const remove = Effect.fn("ProjectService.delete")(function* (projectId: string) {
          const project = (yield* store.workspace).projects.get(projectId);
          if (project === undefined) return;
          yield* store.append({ _tag: "ProjectDeleted", projectId });
          yield* providers.deleteThread(project.leadId);
          if (project.settings.usageLine !== null) yield* applyUsageLine(project, null);
          yield* fs
            .remove(project.folder, { recursive: true, force: true })
            .pipe(
              Effect.catch((err) =>
                Effect.logWarning(`Folder of the project ${projectId} not removed: ${err.message}`),
              ),
            );
        });

        const pause = Effect.fn("ProjectService.pause")(function* (projectId: string) {
          yield* change(projectId, ({ paused }) =>
            paused === "user" ? [] : [{ _tag: "ProjectPaused", projectId, by: "user" }],
          );
          const project = yield* find(projectId);
          const { threads } = yield* store.workspace;
          // The lead first, or it would go on with what comes of the others.
          for (const threadId of threadIdsOf(project)) {
            const thread = threads.get(threadId);
            if (thread === undefined || !isAtWork(thread)) continue;
            yield* Effect.forEach([...thread.delegates, threadId], (id) => Effect.ignore(providers.interrupt(id)), {
              discard: true,
            });
          }
        });

        /** Whether the last turn of the thread was cut short. */
        const wasCutShort = (threadId: string) =>
          Effect.map(store.threadEvents(threadId, 0), (events) => {
            const last = events.findLast(({ event }) => event._tag === "TurnCompleted")?.event;
            return last?._tag === "TurnCompleted" && last.status === "interrupted";
          });

        const resume = Effect.fn("ProjectService.resume")(function* (projectId: string) {
          const project = yield* find(projectId);
          const { threads } = yield* store.workspace;
          const saving = threadIdsOf(project).filter((id) => threads.get(id)?.usageStop?.reached != null);
          if (saving.length > 0) {
            const hitProactiveLine = saving.some((id) => (threads.get(id)?.usageStop?.reached?.remaining ?? 0) > 0);
            // Whoever has it go on after a proactive line no longer wants it to stop for that;
            // continuing after a hard 0% limit keeps the project's proactive `usageLine` intact.
            if (hitProactiveLine && project.settings.usageLine !== null) {
              yield* store.append({ _tag: "ProjectUpdated", projectId, settings: { usageLine: null } });
              yield* Effect.forEach(
                threadIdsOf(project).filter((id) => !saving.includes(id)),
                usageStops.clear,
                {
                  discard: true,
                },
              );
            }
            yield* Effect.forEach(saving, (id) => Effect.ignore(usageStops.continueNow(id)), { discard: true });
          }
          yield* change(projectId, ({ paused, threads: items }) => [
            ...(paused === null ? [] : [{ _tag: "ProjectPaused" as const, projectId, by: null }]),
            ...items
              .filter(
                ({ threadId, report, completed }) =>
                  report?.outcome === "stopped" && completed === null && !saving.includes(threadId ?? ""),
              )
              .map(({ itemId }) => ({
                _tag: "ProjectThreadChanged" as const,
                projectId,
                itemId,
                change: { held: { _tag: "Resume" as const } },
              })),
          ]);
          const lead = threads.get(project.leadId);
          if (lead === undefined || isAtWork(lead) || saving.includes(lead.threadId)) return;
          if (!(yield* wasCutShort(lead.threadId))) return;
          yield* providers
            .steerTurn(lead.threadId, { text: "", project: { _tag: "Resumed" }, forAgent: resumedText("lead") })
            .pipe(Effect.catch((err) => Effect.logWarning(`The lead of ${projectId} did not go on: ${err._tag}`)));
        });

        const setUsageResume = Effect.fn("ProjectService.setUsageResume")(function* (
          projectId: string,
          resume: boolean,
        ) {
          yield* change(projectId, ({ usageResume }) =>
            usageResume === resume ? [] : [{ _tag: "ProjectUsageResumeChanged", projectId, resume }],
          );
          const project = yield* find(projectId);
          const { threads } = yield* store.workspace;
          const stopped = threadIdsOf(project).filter((id) => threads.get(id)?.usageStop?.reached != null);
          yield* Effect.forEach(stopped, (id) => usageStops.setResume(id, resume), { discard: true });
        });

        const startThreads = Effect.fn("ProjectService.startThreads")(function* (
          projectId: string,
          itemIds: ReadonlyArray<string>,
        ) {
          const awaitedUntil = new Date((yield* Clock.currentTimeMillis) + WAIT_MILLIS).toISOString();
          yield* change(projectId, ({ threads }) =>
            threads
              .filter(
                ({ itemId, stage, threadId }) =>
                  itemIds.includes(itemId) && (stage === "proposed" || (stage === "started" && threadId === null)),
              )
              .map(({ itemId }) => ({
                _tag: "ProjectThreadChanged",
                projectId,
                itemId,
                change: { stage: "waiting", report: null, awaitedUntil },
              })),
          );
        });

        const declineThread = Effect.fn("ProjectService.declineThread")((projectId: string, itemId: string) =>
          change(projectId, ({ threads }) =>
            threads
              .filter((item) => item.itemId === itemId && item.threadId === null && item.stage !== "declined")
              .map(() => ({
                _tag: "ProjectThreadChanged",
                projectId,
                itemId,
                change: { stage: "declined", awaitedUntil: null },
              })),
          ),
        );

        const completeThread = Effect.fn("ProjectService.completeThread")(
          (projectId: string, itemId: string, completed: boolean) =>
            change(projectId, ({ threads }) =>
              threads
                .filter((item) => item.itemId === itemId && item.stage === "started")
                .map(({ report }) => ({
                  _tag: "ProjectThreadChanged",
                  projectId,
                  itemId,
                  change: completed
                    ? { completed: "user", awaitedUntil: null, held: null }
                    : // It would be completed again at once.
                      {
                        completed: null,
                        report: report?.outcome === "done" ? { ...report, outcome: "review" } : report,
                      },
                })),
            ),
        );

        const clearWaits = Effect.fn("ProjectService.clearWaits")((projectId: string) =>
          change(projectId, ({ threads, timers }) => [
            ...threads
              .filter(({ awaitedUntil }) => awaitedUntil !== null)
              .map(({ itemId }) => ({
                _tag: "ProjectThreadChanged" as const,
                projectId,
                itemId,
                change: { awaitedUntil: null },
              })),
            ...timers.map(({ timerId }) => ({ _tag: "ProjectTimerCleared" as const, projectId, timerId })),
          ]),
        );

        const errorMessage = (err: { readonly _tag: string; readonly message?: string }): string =>
          err.message && err.message.trim() !== "" ? err.message : err._tag;

        const memberThreadOf = (workspace: WorkspaceState, project: ProjectState, itemId: string) => {
          const item = project.threads.find((other) => other.itemId === itemId);
          if (item === undefined) return Effect.fail(`Thread not found in project: ${itemId}`);
          const thread = workspace.threads.get(item.threadId ?? "");
          if (thread === undefined) return Effect.fail(`Thread has not started or was deleted: ${item.title}`);
          return Effect.succeed({ item, thread });
        };

        const openPullRequestOf = Effect.fnUntraced(function* (cwd: string) {
          const refreshed = yield* pullRequests.refresh(cwd).pipe(Effect.mapError((err) => errorMessage(err)));
          if (refreshed.pullRequest === null) {
            return yield* Effect.fail(refreshed.problem ?? `No pull request found for ${cwd}`);
          }
          return refreshed.pullRequest;
        });

        const executeAction = Effect.fnUntraced(function* (
          projectId: string,
          action: ProjectAction,
        ): Effect.fn.Return<string, string> {
          const workspace = yield* store.workspace;
          const project = workspace.projects.get(projectId);
          if (project === undefined) return yield* Effect.fail("Project not found");
          switch (action._tag) {
            case "MergeIntoBase": {
              const { thread } = yield* memberThreadOf(workspace, project, action.itemId);
              yield* git.mergeIntoBase(thread.cwd).pipe(Effect.mapError(errorMessage));
              return "Merged branch into base branch.";
            }
            case "MergeFromBase": {
              const { thread } = yield* memberThreadOf(workspace, project, action.itemId);
              yield* git.mergeFromBase(thread.cwd).pipe(Effect.mapError(errorMessage));
              return "Merged base branch into worktree.";
            }
            case "PushBranch": {
              const { thread } = yield* memberThreadOf(workspace, project, action.itemId);
              yield* git.push(thread.cwd).pipe(Effect.mapError(errorMessage));
              yield* pullRequests.startRefresh(thread.cwd);
              return "Pushed branch to remote.";
            }
            case "CommitAndPush": {
              const { thread } = yield* memberThreadOf(workspace, project, action.itemId);
              yield* gitActions
                .send({ threadId: thread.threadId, action: "commitAndPush" })
                .pipe(Effect.mapError(errorMessage));
              return "Started commit and push in the thread.";
            }
            case "CreatePullRequest": {
              const { thread } = yield* memberThreadOf(workspace, project, action.itemId);
              yield* gitActions
                .send({ threadId: thread.threadId, action: "createPullRequest" })
                .pipe(Effect.mapError(errorMessage));
              return "Started pull request creation in the thread.";
            }
            case "MergePullRequest": {
              const { thread } = yield* memberThreadOf(workspace, project, action.itemId);
              const pr = yield* openPullRequestOf(thread.cwd);
              const method = action.method ?? pr.mergeMethods[0] ?? "merge";
              const auto = action.auto ?? false;
              const { merged } = yield* pullRequests
                .merge({ path: thread.cwd, number: pr.number, headOid: pr.headOid, method, auto })
                .pipe(Effect.mapError(errorMessage));
              return merged
                ? `Merged pull request #${pr.number} (${method}).`
                : `Enabled auto-merge for pull request #${pr.number} (${method}).`;
            }
            case "CancelAutoMerge": {
              const { thread } = yield* memberThreadOf(workspace, project, action.itemId);
              const pr = yield* openPullRequestOf(thread.cwd);
              yield* pullRequests
                .cancelAutoMerge({ path: thread.cwd, number: pr.number })
                .pipe(Effect.mapError(errorMessage));
              return `Canceled auto-merge for pull request #${pr.number}.`;
            }
            case "MarkPullRequestReady": {
              const { thread } = yield* memberThreadOf(workspace, project, action.itemId);
              const pr = yield* openPullRequestOf(thread.cwd);
              yield* pullRequests
                .markReady({ path: thread.cwd, number: pr.number })
                .pipe(Effect.mapError(errorMessage));
              return `Marked pull request #${pr.number} as ready for review.`;
            }
            case "RerunFailedChecks": {
              const { thread } = yield* memberThreadOf(workspace, project, action.itemId);
              const pr = yield* openPullRequestOf(thread.cwd);
              yield* pullRequests
                .rerunFailedChecks({ path: thread.cwd, number: pr.number })
                .pipe(Effect.mapError(errorMessage));
              return `Reran failed checks for pull request #${pr.number}.`;
            }
            case "RemoveWorktree": {
              const { thread } = yield* memberThreadOf(workspace, project, action.itemId);
              yield* worktrees
                .removeWorktree(thread.cwd, { skipTeardown: action.skipTeardown === true })
                .pipe(Effect.mapError(errorMessage));
              return `Removed worktree ${thread.cwd}.`;
            }
            case "DeleteThread": {
              const { thread } = yield* memberThreadOf(workspace, project, action.itemId);
              yield* providers.deleteThread(thread.threadId);
              return `Deleted thread ${thread.threadId}.`;
            }
            case "RewindThread": {
              const { thread } = yield* memberThreadOf(workspace, project, action.itemId);
              yield* providers.rewindThread(thread.threadId, action.turnId).pipe(Effect.mapError(errorMessage));
              return `Rewound thread to turn ${action.turnId}.`;
            }
            case "UpdateProject": {
              const appended =
                action.appendInstructions !== undefined && action.patch.instructions === undefined
                  ? [project.instructions, action.appendInstructions.trim()].filter((text) => text !== "").join("\n")
                  : undefined;
              const patch: ProjectPatch =
                appended === undefined ? action.patch : { ...action.patch, instructions: appended };
              yield* update(projectId, patch).pipe(Effect.mapError(errorMessage));
              return "Updated project.";
            }
            case "PauseProject": {
              yield* pause(projectId).pipe(Effect.mapError(errorMessage));
              return "Paused project.";
            }
            case "ResumeProject": {
              yield* resume(projectId).pipe(Effect.mapError(errorMessage));
              return "Resumed project.";
            }
            case "DeleteProject": {
              yield* remove(projectId);
              return "Deleted project.";
            }
            case "AddRepository": {
              const known = placeAt(workspace, action.path)?.repository;
              let repoId = known?.repositoryId;
              if (repoId === undefined) {
                const { cwd } = yield* repositories.addRepository(action.path).pipe(Effect.mapError(errorMessage));
                repoId = placeAt(yield* store.workspace, cwd)?.repository.repositoryId;
              }
              if (repoId !== undefined && action.attachToProject && !project.repositoryIds.includes(repoId)) {
                yield* update(projectId, { repositoryIds: [...project.repositoryIds, repoId] }).pipe(
                  Effect.mapError(errorMessage),
                );
              }
              return action.attachToProject
                ? `Added repository ${action.path} to hiramake and this project.`
                : `Added repository ${action.path} to hiramake.`;
            }
          }
        });

        const settleActions: ProjectService["Service"]["settleActions"] = Effect.fn("ProjectService.settleActions")(
          function* (projectId, { actionIds, approved }) {
            yield* find(projectId);
            for (const actionId of actionIds) {
              const project = (yield* store.workspace).projects.get(projectId);
              if (project === undefined) return;
              const proposal = project.actions.find((other) => other.actionId === actionId);
              if (proposal === undefined || proposal.decision !== null) continue;
              if (!approved) {
                yield* store.append({
                  _tag: "ProjectActionSettled",
                  projectId,
                  actionId,
                  decision: "declined",
                  outcome: null,
                });
                continue;
              }
              const outcome: ProjectActionOutcome = yield* executeAction(projectId, proposal.action).pipe(
                Effect.match({
                  onSuccess: (message): ProjectActionOutcome => ({ _tag: "Succeeded", message }),
                  onFailure: (error): ProjectActionOutcome => ({ _tag: "Failed", error }),
                }),
              );
              // DeleteProject removes the project and its lead thread; nothing left to record.
              if ((yield* store.workspace).projects.has(projectId)) {
                yield* store.append({
                  _tag: "ProjectActionSettled",
                  projectId,
                  actionId,
                  decision: "approved",
                  outcome,
                });
              }
            }
            if ((yield* store.workspace).projects.has(projectId)) {
              yield* runner.look(projectId);
            }
          },
        );

        const usage = Effect.fn("ProjectService.usage")(function* (projectId: string) {
          return yield* store.turnUsage(threadIdsOf(yield* find(projectId)));
        });

        return ProjectService.of({
          create,
          update,
          delete: remove,
          pause,
          resume,
          setUsageResume,
          startThreads,
          declineThread,
          completeThread,
          clearWaits,
          settleActions,
          usage,
        });
      }),
    );
}
