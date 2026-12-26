import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer, Schedule } from "effect";
import type { AppEvent } from "@hiramake/protocol";
import { MainBranchWatchLive } from "../src/git/MainBranchWatch";
import { ProjectService } from "../src/projects/ProjectService";
import { EventStore } from "../src/store/EventStore";
import { commit, git, initRepo } from "./repo";
import { testServices } from "./server";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-main-branch-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let repos = 0;
const makeRepo = () => {
  const repo = join(dir, `repo-${++repos}`);
  initRepo(repo);
  commit(repo, "one");
  return repo;
};

const run = <A, E>(
  effect: Effect.Effect<A, E, EventStore | ProjectService | Layer.Success<ReturnType<typeof testServices>>>,
) =>
  effect.pipe(
    Effect.scoped,
    Effect.provide(MainBranchWatchLive.pipe(Layer.provideMerge(testServices()))),
    Effect.runPromise,
  );

const projectAt = (cwd: string) =>
  EventStore.use((store) =>
    Effect.map(store.workspace, ({ projects }) => [...projects.values()].find((project) => project.cwd === cwd)!),
  );

/** Waits until the project has the branch; the test's own timeout ends a wait for nothing. */
const untilBranch = (cwd: string, branch: string | null) =>
  projectAt(cwd).pipe(
    Effect.repeat({ until: (project) => project.branch === branch, schedule: Schedule.spaced("10 millis") }),
  );

const append = (event: AppEvent) => EventStore.use((store) => store.append(event));

test("follows the branch that is checked out in the project's folder", async () => {
  const repo = makeRepo();
  await run(
    Effect.gen(function* () {
      yield* (yield* ProjectService).addProject(repo);
      yield* untilBranch(repo, "main");
      // Before the folder is watched, or after: neither is missed.
      git(repo, "switch", "-q", "-c", "feat/a");
      yield* untilBranch(repo, "feat/a");
      git(repo, "switch", "-q", "main");
      yield* untilBranch(repo, "main");
      git(repo, "switch", "-q", "--detach");
      yield* untilBranch(repo, null);
      git(repo, "switch", "-q", "feat/a");
      yield* untilBranch(repo, "feat/a");
      git(repo, "branch", "-q", "-m", "feat/b");
      yield* untilBranch(repo, "feat/b");
    }),
  );
});

test("finds the branch of a project that was listed with another one, or none", async () => {
  const [stale, unknown] = [makeRepo(), makeRepo()];
  await run(
    Effect.gen(function* () {
      yield* append({ _tag: "ProjectAdded", projectId: "p1", cwd: stale, branch: "gone" });
      yield* append({ _tag: "ProjectAdded", projectId: "p2", cwd: unknown });
      yield* untilBranch(stale, "main");
      yield* untilBranch(unknown, "main");
    }),
  );
});

test("follows a project whose folder is a linked worktree", async () => {
  const repo = makeRepo();
  const linked = `${repo}-linked`;
  git(repo, "worktree", "add", "-q", "-b", "linked", linked);
  await run(
    Effect.gen(function* () {
      yield* (yield* ProjectService).addProject(linked);
      git(linked, "switch", "-q", "-c", "other");
      yield* untilBranch(linked, "other");
    }),
  );
});

test("appends nothing for a commit, for a repository that is gone, or once the project is removed", async () => {
  const [repo, gone, removed] = [makeRepo(), makeRepo(), makeRepo()];
  await run(
    Effect.gen(function* () {
      const projects = yield* ProjectService;
      for (const cwd of [repo, gone, removed]) yield* projects.addProject(cwd);
      for (const cwd of [repo, gone, removed]) {
        git(cwd, "switch", "-q", "-c", "feat");
        yield* untilBranch(cwd, "feat");
      }
      yield* projects.removeProject(removed);
      const { lastSeq } = yield* (yield* EventStore).workspace;

      commit(repo, "two");
      renameSync(join(gone, ".git"), join(gone, "moved"));
      git(removed, "switch", "-q", "main");
      yield* Effect.sleep("500 millis");
      expect((yield* (yield* EventStore).workspace).lastSeq).toBe(lastSeq);
    }),
  );
});
