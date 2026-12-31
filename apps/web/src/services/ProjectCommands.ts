import { Effect, Schema } from "effect";
import { Command, Query, UiSchema } from "effect/ui";
import { ModelChoice, ProjectMemoVersion, ProjectPatch, ProjectThreadUsage } from "@hiramake/protocol";
import { t } from "./AppLanguage";
import { CommandError, ConfirmDialog, formatApiError, orCommandError } from "./Commands";
import { HiramakeClient } from "./HiramakeClient";

export class CreateProject extends Command.Service<CreateProject>()("hiramake/web/CreateProject", {
  args: {
    name: Schema.String,
    /** Empty for none. */
    goal: Schema.String,
    repositoryIds: Schema.Array(Schema.String),
    lead: ModelChoice,
  },
  success: Schema.Struct({ projectId: Schema.String, folder: Schema.String, seq: Schema.Int }),
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return (payload) => client.createProject({ payload }).pipe(orCommandError);
    }),
  );
}

/** Changes the fields of `patch`, one after the other, so that the last one made is the one that stays. */
export class UpdateProject extends Command.Service<UpdateProject>()("hiramake/web/UpdateProject", {
  args: { projectId: Schema.String, patch: ProjectPatch },
  mode: "queue",
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ projectId, patch }) =>
        client.updateProject({ params: { projectId }, payload: patch }).pipe(orCommandError);
    }),
  );
}

/**
 * Asks the server to see now what became of the threads that wait for the user. What it finds comes over `/events`; it
 * looks again by itself later, so a failure shows nothing.
 */
export class LookAtProjects extends Command.Service<LookAtProjects>()("hiramake/web/LookAtProjects", {}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return () => client.lookAtProjects().pipe(Effect.ignore);
    }),
  );
}

export class ConfirmDeleteProject extends Command.Service<ConfirmDeleteProject>()("hiramake/web/ConfirmDeleteProject", {
  args: { name: Schema.String },
  success: Schema.Boolean,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const dialog = yield* ConfirmDialog;
      return ({ name }) =>
        dialog.ask({
          message: t()("confirm.deleteProjectTitle", { name }),
          detail: t()("confirm.deleteProjectDetail"),
        });
    }),
  );
}

export class DeleteProject extends Command.Service<DeleteProject>()("hiramake/web/DeleteProject", {
  args: { projectId: Schema.String },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ projectId }) => client.deleteProject({ params: { projectId } }).pipe(orCommandError);
    }),
  );
}

/** Stops all of the project's agents. */
export class PauseProject extends Command.Service<PauseProject>()("hiramake/web/PauseProject", {
  args: { projectId: Schema.String },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ projectId }) => client.pauseProject({ params: { projectId } }).pipe(orCommandError);
    }),
  );
}

/** Has the project go on, with all threads that were cut short. */
export class ResumeProject extends Command.Service<ResumeProject>()("hiramake/web/ResumeProject", {
  args: { projectId: Schema.String },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ projectId }) => client.resumeProject({ params: { projectId } }).pipe(orCommandError);
    }),
  );
}

/** Sets whether usage-stopped threads of the project resume automatically on reset. */
export class SetProjectUsageResume extends Command.Service<SetProjectUsageResume>()(
  "hiramake/web/SetProjectUsageResume",
  {
    args: { projectId: Schema.String, resume: Schema.Boolean },
    error: CommandError,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ projectId, resume }) =>
        client.setProjectUsageResume({ params: { projectId }, payload: { resume } }).pipe(orCommandError);
    }),
  );
}

export class StartProjectThreads extends Command.Service<StartProjectThreads>()("hiramake/web/StartProjectThreads", {
  args: { projectId: Schema.String, itemIds: Schema.Array(Schema.String) },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ projectId, itemIds }) =>
        client.startProjectThreads({ params: { projectId }, payload: { itemIds } }).pipe(orCommandError);
    }),
  );
}

export class DeclineProjectThread extends Command.Service<DeclineProjectThread>()("hiramake/web/DeclineProjectThread", {
  args: { projectId: Schema.String, itemId: Schema.String },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return (params) => client.declineProjectThread({ params }).pipe(orCommandError);
    }),
  );
}

/** Whether the user takes the thread's work for done. */
export class CompleteProjectThread extends Command.Service<CompleteProjectThread>()(
  "hiramake/web/CompleteProjectThread",
  {
    args: { projectId: Schema.String, itemId: Schema.String, completed: Schema.Boolean },
    error: CommandError,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ completed, ...params }) =>
        client.completeProjectThread({ params, payload: { completed } }).pipe(orCommandError);
    }),
  );
}

/** Has the lead no longer wait for anything. What it waited for goes on. */
export class ClearProjectWaits extends Command.Service<ClearProjectWaits>()("hiramake/web/ClearProjectWaits", {
  args: { projectId: Schema.String },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ projectId }) => client.clearProjectWaits({ params: { projectId } }).pipe(orCommandError);
    }),
  );
}

/** Approves or declines actions that the lead proposed, running each approved action on the server. */
export class SettleProjectActions extends Command.Service<SettleProjectActions>()("hiramake/web/SettleProjectActions", {
  args: {
    projectId: Schema.String,
    actionIds: Schema.NonEmptyArray(Schema.String),
    approved: Schema.Boolean,
  },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ projectId, actionIds, approved }) =>
        client.settleProjectActions({ params: { projectId }, payload: { actionIds, approved } }).pipe(orCommandError);
    }),
  );
}

export const SavedMemo = UiSchema.TaggedEnum({
  Saved: { memoId: Schema.String },
  /** Someone else has saved it since the version that was edited, so this was not. */
  Outdated: {},
});

export class SaveProjectMemo extends Command.Service<SaveProjectMemo>()("hiramake/web/SaveProjectMemo", {
  args: {
    projectId: Schema.String,
    /** Null for a new one. */
    memoId: Schema.NullOr(Schema.String),
    title: Schema.String,
    text: Schema.String,
    /** The version that was edited; null for a new one. */
    base: Schema.NullOr(Schema.Int),
  },
  success: SavedMemo,
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ projectId, memoId, title, text, base }) =>
        client
          .saveProjectMemo({
            params: { projectId },
            payload: { title, text, ...(memoId !== null ? { memoId } : {}), ...(base !== null ? { base } : {}) },
          })
          .pipe(
            Effect.map(({ memoId }) => SavedMemo.Saved({ memoId })),
            Effect.catch((err) =>
              err._tag === "ProjectMemoChanged"
                ? Effect.succeed(SavedMemo.Outdated())
                : Effect.fail(new CommandError({ message: formatApiError(err) })),
            ),
          );
    }),
  );
}

export class ConfirmDeleteMemo extends Command.Service<ConfirmDeleteMemo>()("hiramake/web/ConfirmDeleteMemo", {
  args: { title: Schema.String },
  success: Schema.Boolean,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const dialog = yield* ConfirmDialog;
      return ({ title }) =>
        dialog.ask({ message: t()("confirm.deleteMemoTitle", { title }), detail: t()("confirm.deleteMemoDetail") });
    }),
  );
}

export class DeleteProjectMemo extends Command.Service<DeleteProjectMemo>()("hiramake/web/DeleteProjectMemo", {
  args: { projectId: Schema.String, memoId: Schema.String },
  error: CommandError,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return (params) => client.deleteProjectMemo({ params }).pipe(orCommandError);
    }),
  );
}

/** A memo with all its earlier versions, the newest first. Each `version` that is saved is read anew. */
export class ProjectMemoVersions extends Query.Service<ProjectMemoVersions>()("hiramake/web/ProjectMemoVersions", {
  args: { projectId: Schema.String, memoId: Schema.String, version: Schema.Int },
  success: Schema.NonEmptyArray(ProjectMemoVersion),
  error: CommandError,
  staleTime: "12 hours",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ projectId, memoId }) =>
        client.getProjectMemo({ params: { projectId, memoId } }).pipe(
          Effect.map(({ versions }) => versions),
          orCommandError,
        );
    }),
  );
}

/** Reads the shown memo again, as after a failure. */
export class RefreshProjectMemos extends Command.Service<RefreshProjectMemos>()("hiramake/web/RefreshProjectMemos", {
  invalidates: () => [ProjectMemoVersions],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

/** What each of the project's threads took. It is read anew whenever one of them was at work, which `after` tells. */
export class ProjectUsage extends Query.Service<ProjectUsage>()("hiramake/web/ProjectUsage", {
  args: { projectId: Schema.String, after: Schema.String },
  success: Schema.Array(ProjectThreadUsage),
  error: CommandError,
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ projectId }) =>
        client.getProjectUsage({ params: { projectId } }).pipe(
          Effect.map(({ threads }) => threads),
          orCommandError,
        );
    }),
  );
}
