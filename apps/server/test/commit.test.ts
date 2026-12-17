import { afterAll, expect, test } from "bun:test"
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { query } from "@anthropic-ai/claude-agent-sdk"
import { BunHttpServer, BunServices } from "@effect/platform-bun"
import { Effect, Fiber, Layer, type Scope } from "effect"
import { HttpRouter } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { Api } from "@ade/protocol"
import { CommitService, parseCommitMessage, shortenPatch } from "../src/CommitService"
import { EventStore } from "../src/EventStore"
import { Git } from "../src/Git"
import { GitService } from "../src/GitService"
import { HttpLive } from "../src/Http"
import { ProjectService } from "../src/ProjectService"
import { ProviderService } from "../src/ProviderService"
import { AcpError } from "../src/providers/AcpClient"
import { AntigravityAdapter } from "../src/providers/AntigravityAdapter"
import { ClaudeAdapter } from "../src/providers/ClaudeAdapter"
import { TerminalService } from "../src/TerminalService"
import { WorktreeService } from "../src/WorktreeService"
import { tempAttachmentsLayer } from "./attachments"

const dir = realpathSync(mkdtempSync(join(tmpdir(), "ade-commit-")))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const git = (cwd: string, ...args: ReadonlyArray<string>) => {
  const result = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`)
  return result.stdout.toString().trimEnd()
}

let repos = 0
const makeRepo = () => {
  const path = join(dir, `repo-${++repos}`)
  mkdirSync(path)
  git(path, "init", "-q", "-b", "main")
  git(path, "config", "user.email", "test@example.com")
  git(path, "config", "user.name", "Test")
  git(path, "config", "commit.gpgsign", "false")
  return path
}
const makeCommittedRepo = () => {
  const path = makeRepo()
  writeFileSync(join(path, "a.txt"), "one\n")
  git(path, "add", ".")
  git(path, "commit", "-q", "-m", "feat: 最初のコミット")
  return path
}

interface Call {
  readonly prompt: string
  readonly cwd: string
  readonly model: string | undefined
  readonly effort: string | undefined
}

/** A Claude that answers each prompt with what `answer` gives, or fails with what it throws. */
const makeClaude = (answer: () => string | Promise<string>) => {
  const calls: Array<Call> = []
  const queryFn = (({ prompt, options }: any) => {
    const gen = (async function*() {
      calls.push({ prompt, cwd: options.cwd, model: options.model, effort: options.effort })
      yield { type: "result", subtype: "success", is_error: false, result: await answer() }
    })()
    return Object.assign(gen, { close: () => {} })
  }) as unknown as typeof query
  return { calls, queryFn }
}

const makeLive = (queryFn: typeof query) =>
  HttpRouter.serve(HttpLive, { disableLogger: true, disableListenLog: true }).pipe(
    Layer.provide(
      Layer.mergeAll(
        ProjectService.layer,
        WorktreeService.layer({ defaultRoot: join(dir, "worktrees") }),
        CommitService.layer.pipe(Layer.provideMerge(GitService.layer)),
      ).pipe(
        Layer.provideMerge(ProviderService.layer),
        Layer.provideMerge(TerminalService.layer),
        Layer.provideMerge(ClaudeAdapter.layerWith(queryFn)),
        Layer.provideMerge(AntigravityAdapter.layerWith(() => Effect.fail(new AcpError({ message: "unused" })))),
        Layer.provideMerge(EventStore.layer(":memory:")),
        Layer.provideMerge(tempAttachmentsLayer),
        Layer.provideMerge(Git.layer),
        Layer.provideMerge(BunServices.layer),
      ),
    ),
    Layer.provideMerge(BunHttpServer.layerTest),
  )

/** A client of a server that has `repo` as a project. */
const openProject = Effect.fnUntraced(function*(repo: string) {
  const client = yield* HttpApiClient.make(Api)
  yield* client.addProject({ payload: { cwd: repo } })
  return { ...client, commit: client.commitChanges({ payload: { path: repo } }) }
})

const run = <A, E>(
  queryFn: typeof query,
  effect: Effect.Effect<A, E, Layer.Success<ReturnType<typeof makeLive>> | Scope.Scope>,
) => effect.pipe(Effect.scoped, Effect.provide(makeLive(queryFn)), Effect.runPromise)

test("commits every change, untracked files included, with the message the chosen model writes", async () => {
  const repo = makeCommittedRepo()
  const { calls, queryFn } = makeClaude(() => "feat: b を追加\n\n理由の説明。\n")
  await run(queryFn, Effect.gen(function*() {
    const { commit, updateSettings } = yield* openProject(repo)
    const { settings } = yield* updateSettings({
      payload: { commitMessage: { provider: "claude", model: " sonnet ", effort: "low" } },
    })
    expect(settings.commitMessage).toEqual({ provider: "claude", model: "sonnet", effort: "low" })
    const unsupported = updateSettings({
      payload: { commitMessage: { provider: "antigravity", model: null, effort: "max" } },
    })
    expect(yield* Effect.flip(unsupported)).toMatchObject({ _tag: "InvalidSettings" })

    writeFileSync(join(repo, "a.txt"), "two\n")
    writeFileSync(join(repo, "b.txt"), "new\n")
    const committed = yield* commit
    expect(committed).toEqual({ oid: git(repo, "rev-parse", "HEAD"), message: "feat: b を追加\n\n理由の説明。" })
    expect(git(repo, "log", "-1", "--format=%B").trim()).toBe(committed.message)
    expect(git(repo, "show", "--name-only", "--format=", "HEAD").split("\n")).toEqual(["a.txt", "b.txt"])
    expect(git(repo, "status", "--porcelain")).toBe("")

    expect(calls).toMatchObject([{ cwd: repo, model: "sonnet", effort: "low" }])
    expect(calls[0]?.prompt).toContain("+two")
    expect(calls[0]?.prompt).toContain("b.txt")
    expect(calls[0]?.prompt).toContain("feat: 最初のコミット")

    expect(yield* Effect.flip(commit)).toMatchObject({ _tag: "NothingToCommit", path: repo })
    expect(calls.length).toBe(1)
  }))
})

test("commits only what is staged when something is", async () => {
  const repo = makeCommittedRepo()
  const { calls, queryFn } = makeClaude(() => "feat: staged")
  writeFileSync(join(repo, "a.txt"), "two\n")
  git(repo, "add", "a.txt")
  writeFileSync(join(repo, "a.txt"), "three\n")
  writeFileSync(join(repo, "b.txt"), "new\n")
  await run(queryFn, Effect.gen(function*() {
    yield* (yield* openProject(repo)).commit
    expect(git(repo, "show", "HEAD:a.txt")).toBe("two")
    expect(git(repo, "status", "--porcelain")).toBe(" M a.txt\n?? b.txt")
    expect(calls[0]?.prompt).not.toContain("b.txt")
  }))
})

test("leaves what changes while the model writes for the next commit", async () => {
  const repo = makeCommittedRepo()
  const { queryFn } = makeClaude(() => {
    writeFileSync(join(repo, "a.txt"), "later\n")
    return "feat: two"
  })
  writeFileSync(join(repo, "a.txt"), "two\n")
  await run(queryFn, Effect.gen(function*() {
    yield* (yield* openProject(repo)).commit
    expect(git(repo, "show", "HEAD:a.txt")).toBe("two")
    expect(git(repo, "status", "--porcelain")).toBe(" M a.txt")
  }))
})

test("makes the first commit of a repository", async () => {
  const repo = makeRepo()
  const { calls, queryFn } = makeClaude(() => "chore: start")
  writeFileSync(join(repo, "a.txt"), "one\n")
  await run(queryFn, Effect.gen(function*() {
    yield* (yield* openProject(repo)).commit
    expect(git(repo, "log", "--format=%s")).toBe("chore: start")
    expect(calls[0]?.prompt).not.toContain("<recent_commits>")
  }))
})

test("a commit that fails or is given up leaves the changes unstaged", async () => {
  const repo = makeCommittedRepo()
  let answer = (): string | Promise<string> => ""
  let asked = () => {}
  const { queryFn } = makeClaude(() => {
    asked()
    return answer()
  })
  writeFileSync(join(repo, "a.txt"), "two\n")
  writeFileSync(join(repo, "b.txt"), "new\n")
  const head = git(repo, "rev-parse", "HEAD")
  const expectUntouched = () => {
    expect(git(repo, "rev-parse", "HEAD")).toBe(head)
    expect(git(repo, "status", "--porcelain")).toBe(" M a.txt\n?? b.txt")
  }
  await run(queryFn, Effect.gen(function*() {
    const { commit } = yield* openProject(repo)
    expect(yield* Effect.flip(commit)).toMatchObject({ _tag: "CommitMessageFailed" })
    expectUntouched()

    answer = () => {
      throw new Error("not signed in")
    }
    expect(yield* Effect.flip(commit)).toMatchObject({
      _tag: "CommitMessageFailed",
      message: expect.stringContaining("not signed in"),
    })
    expectUntouched()

    const hook = join(repo, ".git/hooks/pre-commit")
    mkdirSync(join(repo, ".git/hooks"), { recursive: true })
    writeFileSync(hook, "#!/bin/sh\necho 'lint failed' >&2\nexit 1\n")
    chmodSync(hook, 0o755)
    answer = () => "feat: two"
    expect(yield* Effect.flip(commit)).toMatchObject({ _tag: "GitCommandFailed", message: "lint failed" })
    expectUntouched()
    rmSync(hook)

    // The client goes away while the model writes.
    const writing = new Promise<void>((resolve) => {
      asked = resolve
    })
    answer = () => new Promise(() => {})
    const fiber = yield* Effect.forkChild(commit)
    yield* Effect.promise(() => writing)
    expect(git(repo, "status", "--porcelain")).toBe("M  a.txt\nA  b.txt")
    yield* Fiber.interrupt(fiber)
    answer = () => "feat: after"
    // Waits for the one given up to have cleaned up.
    yield* commit
    expect(git(repo, "log", "--format=%s", `${head}..`)).toBe("feat: after")
    expect(git(repo, "status", "--porcelain")).toBe("")
  }))
})

test("refuses to commit conflicts, and keeps a merge going when the commit of its result fails", async () => {
  const repo = makeCommittedRepo()
  git(repo, "switch", "-q", "-c", "other")
  writeFileSync(join(repo, "a.txt"), "theirs\n")
  git(repo, "commit", "-qam", "theirs")
  git(repo, "switch", "-q", "main")
  writeFileSync(join(repo, "a.txt"), "ours\n")
  git(repo, "commit", "-qam", "ours")
  expect(() => git(repo, "merge", "-q", "other")).toThrow()

  let answer = ""
  const { calls, queryFn } = makeClaude(() => answer)
  await run(queryFn, Effect.gen(function*() {
    const { commit } = yield* openProject(repo)
    expect(yield* Effect.flip(commit)).toMatchObject({ _tag: "UnresolvedConflicts", path: repo })
    expect(calls).toEqual([])
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toContain("<<<<<<<")
    expect(git(repo, "ls-files", "--unmerged")).not.toBe("")

    // Resolved to our own side, only an unrelated change is left, and it isn't staged.
    git(repo, "checkout", "--ours", "a.txt")
    git(repo, "add", "a.txt")
    writeFileSync(join(repo, "b.txt"), "new\n")
    expect(yield* Effect.flip(commit)).toMatchObject({ _tag: "CommitMessageFailed" })
    expect(git(repo, "rev-parse", "MERGE_HEAD")).toBe(git(repo, "rev-parse", "other"))

    answer = "merge other"
    yield* commit
    expect(git(repo, "log", "-1", "--format=%P").split(" ").length).toBe(2)
  }))
})

test("commits nothing outside the known projects and worktrees", async () => {
  const known = makeCommittedRepo()
  const unknown = makeCommittedRepo()
  writeFileSync(join(unknown, "a.txt"), "two\n")
  await run(makeClaude(() => "feat: x").queryFn, Effect.gen(function*() {
    const client = yield* openProject(known)
    expect(yield* Effect.flip(client.commitChanges({ payload: { path: unknown } }))).toMatchObject({
      _tag: "WorktreeNotFound",
    })
    expect(git(unknown, "status", "--porcelain")).toBe(" M a.txt")
  }))
})

test.each([
  ["feat: a\n", "feat: a"],
  ["```\nfeat: a\n\nbody\n```", "feat: a\n\nbody"],
  ["```text\nfeat: a\n```\n", "feat: a"],
  ["docs: show usage\n\n```sh\nade\n```", "docs: show usage\n\n```sh\nade\n```"],
  ["  \n", null],
])("parseCommitMessage(%j) is %j", (answer, message) => {
  expect(parseCommitMessage(answer)).toBe(message)
})

test("shortenPatch cuts the long files and keeps the short ones whole", () => {
  const file = (name: string, lines: number) =>
    `diff --git a/${name} b/${name}\n${Array.from({ length: lines }, (_, i) => `+${name} 行 ${i}\n`).join("")}`
  const small = file("small.ts", 3)
  const patch = file("bun.lock", 5000) + small + file("big.ts", 3000)
  expect(shortenPatch(small)).toBe(small)
  const short = shortenPatch(patch, 4000)
  expect(short.length).toBeLessThan(4100)
  expect(short).toContain(small)
  expect(short.match(/^diff --git /gm)?.length).toBe(3)
  expect(short.match(/^\[cut\]$/gm)?.length).toBe(2)
  // Neither of the long ones takes the other's share.
  const [lock, , big] = short.split(/^(?=diff --git )/m)
  expect(Math.abs(lock!.length - big!.length)).toBeLessThan(50)
})
