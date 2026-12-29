import { Context, Effect, Layer } from "effect";
import {
  type AppEvent,
  InvalidProject,
  type ProjectMemo,
  ProjectMemoChanged,
  ProjectMemoNotFound,
  type ProjectMemoVersion,
  ProjectNotFound,
  type ProjectState,
} from "@hiramake/protocol";
import { serverMessages } from "../host/ServerLanguage";
import { EventStore } from "../store/EventStore";

const MAX_TITLE_CHARS = 80;
/** A few pages. What is longer nobody reads, and an agent that does has no room left for its work. */
export const MAX_MEMO_CHARS = 20_000;

/** The memo of that title, whatever the case of its letters: agents go by the title. */
export const memoTitled = ({ memos }: ProjectState, title: string): ProjectMemo | undefined =>
  memos.find((memo) => memo.title.toLowerCase() === title.trim().toLowerCase());

/** What the agents of a project write down for each other, and the user for them. */
export class ProjectMemos extends Context.Service<
  ProjectMemos,
  {
    /** All versions, the newest first. */
    versions(
      projectId: string,
      memoId: string,
    ): Effect.Effect<readonly [ProjectMemoVersion, ...Array<ProjectMemoVersion>], ProjectMemoNotFound>;
    /** Without a `memoId` it is a new one. `by` is the thread whose agent writes it; null for the user. */
    save(
      projectId: string,
      memo: {
        readonly memoId?: string | undefined;
        readonly title: string;
        readonly text: string;
        /** The version that was edited. It fails if there is a newer one. */
        readonly base?: number | undefined;
        readonly by: string | null;
      },
    ): Effect.Effect<
      { readonly memoId: string },
      ProjectNotFound | InvalidProject | ProjectMemoNotFound | ProjectMemoChanged
    >;
    delete(projectId: string, memoId: string): Effect.Effect<void, ProjectNotFound>;
  }
>()("hiramake/server/projects/ProjectMemos") {
  static readonly layer = Layer.effect(
    ProjectMemos,
    Effect.gen(function* () {
      const store = yield* EventStore;

      const find = Effect.fnUntraced(function* (projectId: string) {
        return (yield* store.workspace).projects.get(projectId) ?? (yield* new ProjectNotFound({ projectId }));
      });

      const versions = Effect.fn("ProjectMemos.versions")(function* (projectId: string, memoId: string) {
        const project = (yield* store.workspace).projects.get(projectId);
        // One that was deleted is still in the log.
        const isThere = project?.memos.some((memo) => memo.memoId === memoId) === true;
        const [newest, ...older] = isThere ? yield* store.memoVersions(memoId) : [];
        if (newest === undefined) return yield* new ProjectMemoNotFound({ memoId });
        return [newest, ...older] as const;
      });

      const save: ProjectMemos["Service"]["save"] = Effect.fn("ProjectMemos.save")(function* (projectId, memo) {
        const { memoId = crypto.randomUUID(), text, base, by } = memo;
        const title = memo.title.trim();
        const invalid = (message: string) => new InvalidProject({ message });
        const tr = serverMessages();
        if (title === "") return yield* invalid(tr("project.memoWithoutTitle"));
        if (title.length > MAX_TITLE_CHARS)
          return yield* invalid(tr("project.memoTitleTooLong", { max: MAX_TITLE_CHARS }));
        if (text.length > MAX_MEMO_CHARS) return yield* invalid(tr("project.memoTooLong", { max: MAX_MEMO_CHARS }));
        yield* find(projectId);

        // Decided together with the write, as an agent may save at the same moment.
        let refused: InvalidProject | ProjectMemoNotFound | ProjectMemoChanged | undefined;
        yield* store.appendFrom(({ projects }): ReadonlyArray<AppEvent> => {
          const project = projects.get(projectId);
          if (project === undefined) return [];
          const known = project.memos.find((other) => other.memoId === memoId);
          if (memo.memoId !== undefined && known === undefined) refused = new ProjectMemoNotFound({ memoId });
          else if (known !== undefined && base !== undefined && known.version !== base) {
            refused = new ProjectMemoChanged({ memoId });
          } else if ((memoTitled(project, title)?.memoId ?? memoId) !== memoId) {
            refused = invalid(tr("project.memoTitleTaken", { title }));
          }
          return refused === undefined ? [{ _tag: "ProjectMemoSaved", projectId, memoId, title, text, by }] : [];
        });
        if (refused !== undefined) return yield* refused;
        return { memoId };
      });

      const remove = Effect.fn("ProjectMemos.delete")(function* (projectId: string, memoId: string) {
        yield* find(projectId);
        yield* store.appendFrom(({ projects }) =>
          projects.get(projectId)?.memos.some((memo) => memo.memoId === memoId) === true
            ? [{ _tag: "ProjectMemoDeleted", projectId, memoId }]
            : [],
        );
      });

      return ProjectMemos.of({ versions, save, delete: remove });
    }),
  );
}
