import { afterAll, expect, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { query } from "@anthropic-ai/claude-agent-sdk"
import { BunServices } from "@effect/platform-bun"
import { Effect, Layer } from "effect"
import * as Database from "../src/Database"
import { EventStore } from "../src/EventStore"
import { Git, parseWorktreeOf } from "../src/Git"
import { GitService } from "../src/GitService"
import { ProjectService } from "../src/ProjectService"
import { ProviderService } from "../src/ProviderService"
import { AcpError } from "../src/providers/AcpClient"
import { AntigravityAdapter } from "../src/providers/AntigravityAdapter"
import { ClaudeAdapter } from "../src/providers/ClaudeAdapter"
import { TerminalService } from "../src/TerminalService"
import { WorktreeService } from "../src/WorktreeService"
import { tempAttachmentsLayer } from "./attachments"

const dir = realpathSync(mkdtempSync(join(tmpdir(), "hiramake-merge-")))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const git = (cwd: string, ...args: ReadonlyArray<string>) => {
  const result = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`)
  return result.stdout.toString().trimEnd()
}
const write = (cwd: string, file: string, text: string) => writeFileSync(join(cwd, file), text)
/** Commits `text` as the whole of `file`. */
const commitFile = (cwd: string, file: string, text: string) => {
  write(cwd, file, text)
  git(cwd, "add", file)
  git(cwd, "commit", "-q", "-m", `${file}: ${text}`)
}

const Live = Layer.mergeAll(
  ProjectService.layer,
  WorktreeService.layer({ defaultRoot: join(dir, "worktrees") }),
  GitService.layer,
).pipe(
  Layer.provideMerge(ProviderService.layer),
  Layer.provideMerge(TerminalService.layer),
  Layer.provideMerge(ClaudeAdapter.layerWith((() => {
    throw new Error("unused")
  }) as unknown as typeof query)),
  Layer.provideMerge(AntigravityAdapter.layerWith(() => Effect.fail(new AcpError({ message: "unused" })))),
  Layer.provideMerge(EventStore.layer),
  Layer.provideMerge(tempAttachmentsLayer),
  Layer.provideMerge(Database.layer(":memory:")),
  Layer.provideMerge(Git.layer),
  Layer.provideMerge(BunServices.layer),
)

let repos = 0
/** Runs `body` with a project on main and a worktree created from it. */
const withWorktree = <E>(
  body: (input: {
    readonly repo: string
    readonly path: string
    readonly branch: string
    readonly merge: ReturnType<GitService["Service"]["mergeIntoBase"]>
  }) => Effect.Effect<void, E, GitService>,
) =>
  Effect.gen(function*() {
    const repo = join(dir, `repo-${++repos}`)
    mkdirSync(repo)
    git(repo, "init", "-q", "-b", "main")
    git(repo, "config", "user.email", "test@example.com")
    git(repo, "config", "user.name", "Test")
    git(repo, "config", "commit.gpgsign", "false")
    commitFile(repo, "a.txt", "one\n")
    yield* (yield* ProjectService).addProject(repo)
    const { path, branch } = yield* (yield* WorktreeService).createWorktree(repo)
    yield* body({ repo, path, branch, merge: (yield* GitService).mergeIntoBase(path) })
  }).pipe(Effect.scoped, Effect.provide(Live), Effect.runPromise)

test("fast-forwards the base branch where it is checked out, and leaves what is uncommitted in both", () =>
  withWorktree(Effect.fnUntraced(function*({ repo, path, branch, merge }) {
    expect(yield* Effect.flip(merge)).toMatchObject({ _tag: "NothingToMerge", path })
    commitFile(path, "b.txt", "new\n")
    write(path, "c.txt", "not committed\n")
    write(repo, "a.txt", "being edited\n")

    expect(yield* merge).toEqual({ branch, baseBranch: "main" })
    expect(git(repo, "rev-parse", "main")).toBe(git(path, "rev-parse", "HEAD"))
    expect(readFileSync(join(repo, "b.txt"), "utf8")).toBe("new\n")
    expect(git(repo, "status", "--porcelain")).toBe(" M a.txt")
    expect(git(path, "status", "--porcelain")).toBe("?? c.txt")
    expect((yield* (yield* GitService).getStatus(path)).commitsAheadOfBase).toBe(0)
    expect(yield* Effect.flip(merge)).toMatchObject({ _tag: "NothingToMerge" })
  })))

test("makes a merge commit when the base branch has moved on", () =>
  withWorktree(Effect.fnUntraced(function*({ repo, path, branch, merge }) {
    commitFile(path, "b.txt", "new\n")
    commitFile(repo, "c.txt", "main\n")
    yield* merge
    expect(git(repo, "log", "-1", "--format=%s")).toBe(`Merge branch '${branch}' into main`)
    expect(git(repo, "log", "-1", "--format=%P").split(" ").length).toBe(2)
    expect(git(repo, "ls-files").split("\n")).toEqual(["a.txt", "b.txt", "c.txt"])
    expect(git(repo, "status", "--porcelain")).toBe("")
  })))

test("merges into a base branch that is checked out nowhere, without touching any folder", () =>
  withWorktree(Effect.fnUntraced(function*({ repo, path, branch, merge }) {
    git(repo, "switch", "-q", "-c", "elsewhere")
    commitFile(path, "b.txt", "new\n")
    yield* merge
    expect(git(repo, "rev-parse", "main")).toBe(git(path, "rev-parse", "HEAD"))

    git(repo, "switch", "-q", "main")
    commitFile(repo, "c.txt", "main\n")
    git(repo, "switch", "-q", "elsewhere")
    commitFile(path, "b.txt", "newer\n")
    yield* merge
    expect(git(repo, "log", "-1", "--format=%s", "main")).toBe(`Merge branch '${branch}' into main`)
    expect(git(repo, "log", "-1", "--format=%P", "main").split(" ").length).toBe(2)
    expect(git(repo, "show", "main:b.txt")).toBe("newer")
    expect(git(repo, "show", "main:c.txt")).toBe("main")
    expect(existsSync(join(repo, "b.txt"))).toBe(false)
    expect(git(repo, "status", "--porcelain")).toBe("")
    expect(git(path, "status", "--porcelain")).toBe("")
  })))

test("changes nothing when the branches conflict, or the folder of the base branch is in the way", () =>
  withWorktree(Effect.fnUntraced(function*({ repo, path, merge }) {
    commitFile(path, "a.txt", "theirs\n")
    write(repo, "a.txt", "being edited\n")
    const head = git(repo, "rev-parse", "main")
    const inTheWay = yield* Effect.flip(merge)
    expect(inTheWay).toMatchObject({ _tag: "GitCommandFailed", message: expect.stringContaining(repo) })
    expect(git(repo, "rev-parse", "main")).toBe(head)
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("being edited\n")

    commitFile(repo, "a.txt", "ours\n")
    const moved = git(repo, "rev-parse", "main")
    expect(yield* Effect.flip(merge)).toMatchObject({ _tag: "MergeConflicts", path, baseBranch: "main" })
    expect(git(repo, "rev-parse", "main")).toBe(moved)
    expect(git(repo, "status", "--porcelain")).toBe("")
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("ours\n")
  })))

test("takes back a merge that a hook refuses, but never one the user has open", () =>
  withWorktree(Effect.fnUntraced(function*({ repo, path, merge }) {
    commitFile(path, "b.txt", "new\n")
    commitFile(repo, "c.txt", "main\n")
    const hook = join(repo, ".git/hooks/pre-merge-commit")
    mkdirSync(join(repo, ".git/hooks"), { recursive: true })
    writeFileSync(hook, "#!/bin/sh\necho 'no merges today' >&2\nexit 1\n")
    chmodSync(hook, 0o755)
    const head = git(repo, "rev-parse", "main")
    expect(yield* Effect.flip(merge)).toMatchObject({
      _tag: "GitCommandFailed",
      message: expect.stringContaining("no merges today"),
    })
    expect(git(repo, "rev-parse", "main")).toBe(head)
    expect(git(repo, "status", "--porcelain")).toBe("")
    expect(() => git(repo, "rev-parse", "--verify", "MERGE_HEAD")).toThrow()
    rmSync(hook)

    git(repo, "branch", "topic", "main~1")
    git(repo, "switch", "-q", "topic")
    commitFile(repo, "d.txt", "topic\n")
    git(repo, "switch", "-q", "main")
    git(repo, "merge", "-q", "--no-commit", "topic")
    expect(yield* Effect.flip(merge)).toMatchObject({ _tag: "GitCommandFailed" })
    expect(git(repo, "rev-parse", "MERGE_HEAD")).toBe(git(repo, "rev-parse", "topic"))
  })))

test("has nothing to merge for a project's own folder", () =>
  withWorktree(Effect.fnUntraced(function*({ repo }) {
    commitFile(repo, "b.txt", "new\n")
    expect(yield* Effect.flip((yield* GitService).mergeIntoBase(repo))).toMatchObject({ _tag: "NothingToMerge" })
  })))

test("parseWorktreeOf finds the folder of a branch by its whole name", () => {
  const list = [
    ["worktree /src/a b", "HEAD 1", "branch refs/heads/main"],
    ["worktree /wt/x", "HEAD 2", "branch refs/heads/feat/main"],
    ["worktree /wt/y", "HEAD 3", "detached"],
  ].map((fields) => `${fields.join("\0")}\0\0`).join("")
  expect(parseWorktreeOf(list, "main")).toBe("/src/a b")
  expect(parseWorktreeOf(list, "feat/main")).toBe("/wt/x")
  expect(parseWorktreeOf(list, "feat")).toBeUndefined()
})
