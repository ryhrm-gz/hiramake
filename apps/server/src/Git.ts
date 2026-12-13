import { Context, Effect, Layer, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export class GitError extends Schema.TaggedError<GitError>()("GitError", {
  message: Schema.String,
}) {}

export interface GitResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

/** Runs the `git` CLI. A non-zero exit is a result, not a failure; only a spawn failure is a GitError. */
export class Git extends Context.Service<Git, {
  run(cwd: string, args: ReadonlyArray<string>): Effect.Effect<GitResult, GitError>
  /** Branch checked out in `cwd`, or undefined when HEAD is detached or `cwd` isn't a repository. */
  currentBranch(cwd: string): Effect.Effect<string | undefined>
  branchExists(cwd: string, branch: string): Effect.Effect<boolean, GitError>
  addWorktree(input: {
    readonly repoCwd: string
    readonly path: string
    readonly branch: string
  }): Effect.Effect<void, GitError>
  /** Removes the worktree's folder, uncommitted changes included. Its branch stays. */
  removeWorktree(input: { readonly repoCwd: string; readonly path: string }): Effect.Effect<void, GitError>
  /** Force-deletes a local branch, unmerged commits included. */
  deleteBranch(repoCwd: string, branch: string): Effect.Effect<void, GitError>
  /** Forgets worktrees whose folders no longer exist. */
  pruneWorktrees(repoCwd: string): Effect.Effect<void, GitError>
}>()("ade/server/Git") {
  static readonly layer = Layer.effect(
    Git,
    Effect.gen(function*() {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

      const run = Effect.fn("Git.run")(function*(cwd: string, args: ReadonlyArray<string>) {
        return yield* Effect.scoped(
          Effect.gen(function*() {
            const handle = yield* spawner.spawn(ChildProcess.make("git", [...args], { cwd }))
            const [stdout, stderr, exitCode] = yield* Effect.all([
              Stream.mkString(Stream.decodeText(handle.stdout)),
              Stream.mkString(Stream.decodeText(handle.stderr)),
              handle.exitCode,
            ], { concurrency: "unbounded" })
            return { exitCode: Number(exitCode), stdout, stderr }
          }),
        ).pipe(Effect.mapError((cause) => new GitError({ message: `git ${args.join(" ")}: ${String(cause)}` })))
      })

      const currentBranch = (cwd: string) =>
        run(cwd, ["symbolic-ref", "--short", "-q", "HEAD"]).pipe(
          Effect.map((r) => (r.exitCode === 0 && r.stdout.trim() !== "" ? r.stdout.trim() : undefined)),
          Effect.orElseSucceed(() => undefined),
        )

      const branchExists = (cwd: string, branch: string) =>
        run(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]).pipe(
          Effect.map((r) => r.exitCode === 0),
        )

      const addWorktree = Effect.fn("Git.addWorktree")(function*(input: {
        readonly repoCwd: string
        readonly path: string
        readonly branch: string
      }) {
        const result = yield* run(input.repoCwd, ["worktree", "add", "-b", input.branch, input.path])
        if (result.exitCode !== 0) {
          const detail = result.stderr.trim() || result.stdout.trim() || `exit code ${result.exitCode}`
          return yield* new GitError({ message: detail })
        }
      })

      const check = (args: ReadonlyArray<string>) => (result: GitResult) =>
        result.exitCode === 0
          ? Effect.void
          : Effect.fail(
            new GitError({
              message: result.stderr.trim() || result.stdout.trim() ||
                `git ${args.join(" ")}: exit code ${result.exitCode}`,
            }),
          )

      const runChecked = (cwd: string, args: ReadonlyArray<string>) => Effect.flatMap(run(cwd, args), check(args))

      const removeWorktree = (input: { readonly repoCwd: string; readonly path: string }) =>
        runChecked(input.repoCwd, ["worktree", "remove", "--force", input.path])

      const pruneWorktrees = (repoCwd: string) => runChecked(repoCwd, ["worktree", "prune"])

      const deleteBranch = (repoCwd: string, branch: string) => runChecked(repoCwd, ["branch", "-D", "--", branch])

      return Git.of({ run, currentBranch, branchExists, addWorktree, removeWorktree, deleteBranch, pruneWorktrees })
    }),
  )
}
