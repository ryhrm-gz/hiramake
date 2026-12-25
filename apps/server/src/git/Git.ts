import { Context, Effect, Layer, Schema, Semaphore, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type {
  GitBranchFile,
  GitDiffScope,
  GitFileChangeKind,
  GitFileDiff,
  GitFileStatus,
  GitPushTarget,
  GitStatus,
} from "@hiramake/protocol";

export const MAX_DIFF_BYTES = 256 * 1024;
export const MAX_STATUS_FILES = 500;

export interface GitNumstatEntry {
  readonly additions: number | null;
  readonly deletions: number | null;
  readonly binary: boolean;
}

export interface ParsedPorcelainV2 {
  readonly branch: string | null;
  readonly headOid: string | null;
  readonly detached: boolean;
  readonly upstream: string | null;
  readonly ahead: number;
  readonly behind: number;
  readonly files: ReadonlyArray<GitFileStatus>;
}

const mapChangeChar = (ch: string): GitFileChangeKind | null => {
  switch (ch) {
    case "M":
      return "modified";
    case "A":
      return "added";
    case "D":
      return "deleted";
    case "R":
      return "renamed";
    case "C":
      return "copied";
    case "T":
      return "typechange";
    default:
      return null;
  }
};

const splitFieldPrefix = (
  line: string,
  spaceCount: number,
): { readonly prefix: ReadonlyArray<string>; readonly rest: string } | null => {
  const prefix: Array<string> = [];
  let start = 0;
  for (let i = 0; i < spaceCount; i++) {
    const idx = line.indexOf(" ", start);
    if (idx < 0) return null;
    prefix.push(line.slice(start, idx));
    start = idx + 1;
  }
  return { prefix, rest: line.slice(start) };
};

/** Parses `git -c core.quotepath=false status --porcelain=v2 --branch -z --untracked-files=all`. */
export function parsePorcelainV2Status(stdout: string): ParsedPorcelainV2 {
  let branch: string | null = null;
  let headOid: string | null = null;
  let detached = false;
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
  const files: Array<GitFileStatus> = [];

  const tokens = stdout.split("\0");
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === undefined || token === "") continue;

    if (token.startsWith("# branch.oid ")) {
      const value = token.slice("# branch.oid ".length).trim();
      headOid = value === "(initial)" || value === "" ? null : value;
      continue;
    }
    if (token.startsWith("# branch.head ")) {
      const value = token.slice("# branch.head ".length);
      if (value === "(detached)") {
        detached = true;
        branch = null;
      } else {
        detached = false;
        branch = value === "" ? null : value;
      }
      continue;
    }
    if (token.startsWith("# branch.upstream ")) {
      const value = token.slice("# branch.upstream ".length).trim();
      upstream = value === "" ? null : value;
      continue;
    }
    if (token.startsWith("# branch.ab ")) {
      const match = /^# branch\.ab \+(\d+) -(\d+)$/.exec(token);
      if (match) {
        ahead = Number.parseInt(match[1]!, 10);
        behind = Number.parseInt(match[2]!, 10);
      }
      continue;
    }

    if (token.startsWith("1 ")) {
      const parsed = splitFieldPrefix(token, 8);
      if (!parsed) continue;
      const xy = parsed.prefix[1] ?? "..";
      files.push({
        path: parsed.rest,
        origPath: null,
        staged: mapChangeChar(xy[0] ?? "."),
        unstaged: mapChangeChar(xy[1] ?? "."),
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      });
      continue;
    }

    if (token.startsWith("2 ")) {
      const parsed = splitFieldPrefix(token, 9);
      if (!parsed) continue;
      const xy = parsed.prefix[1] ?? "..";
      const origPath = i + 1 < tokens.length ? (tokens[++i] ?? null) : null;
      files.push({
        path: parsed.rest,
        origPath: origPath === "" ? null : origPath,
        staged: mapChangeChar(xy[0] ?? "."),
        unstaged: mapChangeChar(xy[1] ?? "."),
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      });
      continue;
    }

    if (token.startsWith("u ")) {
      const parsed = splitFieldPrefix(token, 10);
      if (!parsed) continue;
      files.push({
        path: parsed.rest,
        origPath: null,
        staged: null,
        unstaged: "conflicted",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      });
      continue;
    }

    if (token.startsWith("? ")) {
      files.push({
        path: token.slice(2),
        origPath: null,
        staged: null,
        unstaged: "untracked",
        stagedAdditions: null,
        stagedDeletions: null,
        unstagedAdditions: null,
        unstagedDeletions: null,
        binary: false,
      });
    }
  }

  return { branch, headOid, detached, upstream, ahead, behind, files };
}

const parseNumstatField = (raw: string): number | null => {
  if (raw === "-") return null;
  const n = Number.parseInt(raw, 10);
  return Number.isInteger(n) ? n : null;
};

/** Parses `git -c core.quotepath=false diff --numstat -z --no-ext-diff` output. */
export function parseNumstatZ(stdout: string): Map<string, GitNumstatEntry> {
  const stats = new Map<string, GitNumstatEntry>();
  const tokens = stdout.split("\0");
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === undefined || token === "") continue;
    const firstTab = token.indexOf("\t");
    if (firstTab < 0) continue;
    const secondTab = token.indexOf("\t", firstTab + 1);
    if (secondTab < 0) continue;

    const addStr = token.slice(0, firstTab);
    const delStr = token.slice(firstTab + 1, secondTab);
    const restPath = token.slice(secondTab + 1);
    const additions = parseNumstatField(addStr);
    const deletions = parseNumstatField(delStr);
    const binary = addStr === "-" || delStr === "-";

    let filePath = restPath;
    // Under `-z`, renames/copies emit `<add>\t<del>\t\0<origPath>\0<newPath>\0`.
    if (restPath === "") {
      if (i + 2 < tokens.length) {
        i++; // skip origPath
        filePath = tokens[++i] ?? "";
      } else {
        continue;
      }
    }
    if (filePath !== "") {
      stats.set(filePath, { additions, deletions, binary });
    }
  }
  return stats;
}

/** Parses `git -c core.quotepath=false diff --name-status -z` output. */
export function parseNameStatusZ(
  stdout: string,
): ReadonlyArray<{ readonly path: string; readonly origPath: string | null; readonly kind: GitFileChangeKind }> {
  const files: Array<{ path: string; origPath: string | null; kind: GitFileChangeKind }> = [];
  const tokens = stdout.split("\0");
  for (let i = 0; i + 1 < tokens.length;) {
    const kind = mapChangeChar(tokens[i++]![0] ?? "") ?? "modified";
    // Renames/copies emit `R<score>\0<origPath>\0<newPath>\0`.
    const origPath = kind === "renamed" || kind === "copied" ? (tokens[i++] ?? null) : null;
    const path = tokens[i++];
    if (path !== undefined && path !== "") files.push({ path, origPath, kind });
  }
  return files;
}

/** Decodes at most `maxBytes` of UTF-8 text without splitting multi-byte characters or lines. */
export function decodeTruncated(buf: Buffer, maxBytes: number): { readonly text: string; readonly truncated: boolean } {
  if (buf.byteLength <= maxBytes) {
    return { text: buf.toString("utf8"), truncated: false };
  }
  let end = maxBytes;
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) {
    end--;
  }
  const text = buf.subarray(0, end).toString("utf8");
  const lastNewline = text.lastIndexOf("\n");
  return { text: lastNewline > 0 ? text.slice(0, lastNewline + 1) : text, truncated: true };
}

/** Truncates `patch` to at most `maxBytes` UTF-8 bytes without splitting multi-byte characters or lines. */
export function truncatePatch(
  patch: string,
  maxBytes = MAX_DIFF_BYTES,
): { readonly patch: string; readonly truncated: boolean } {
  const { text, truncated } = decodeTruncated(Buffer.from(patch, "utf8"), maxBytes);
  return { patch: text, truncated };
}

const isBinaryDiffOutput = (raw: string): boolean =>
  /^Binary files .* differ$/m.test(raw) || /^GIT binary patch$/m.test(raw);

/** The folder of the worktree that has `branch` checked out, in `git worktree list --porcelain -z` output. */
export function parseWorktreeOf(stdout: string, branch: string): string | undefined {
  const worktree = stdout
    .split("\0\0")
    .map((entry) => entry.split("\0"))
    .find((fields) => fields.includes(`branch refs/heads/${branch}`));
  return worktree?.find((field) => field.startsWith("worktree "))?.slice("worktree ".length);
}

export class GitError extends Schema.TaggedError<GitError>()("GitError", {
  message: Schema.String,
}) {}

export interface GitResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface GitRunOptions {
  readonly readOnly?: boolean | undefined;
  /**
   * Who git and ssh may ask for a password, as nobody is at a terminal: `askpass`, only an askpass program the user
   * has, in a window of its own; `nobody`, no one, for what runs without the user asking. Where they would ask, they fail.
   */
  readonly prompt?: "askpass" | "nobody" | undefined;
}

/** The environment that keeps git, ssh and Git Credential Manager from asking anyone. */
const promptEnv = {
  askpass: { GIT_TERMINAL_PROMPT: "0", SSH_ASKPASS_REQUIRE: "force" },
  // An empty GIT_ASKPASS also passes over `core.askPass` and SSH_ASKPASS. Without a terminal of its own (the child is
  // detached), ssh has nowhere else to ask.
  nobody: {
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "",
    SSH_ASKPASS: "",
    SSH_ASKPASS_REQUIRE: "never",
    GCM_INTERACTIVE: "never",
  },
} as const satisfies Record<NonNullable<GitRunOptions["prompt"]>, Record<string, string>>;

/** How long `push` may take, the repository's hooks included. */
const pushTimeout = "5 minutes";
/** How long `fetch` may take. */
const fetchTimeout = "2 minutes";

/** The remote git goes to when nothing names one: `origin`, or the only one there is. */
const fallbackRemote = (remotes: ReadonlyArray<string>): string | undefined =>
  remotes.includes("origin") ? "origin" : remotes.length === 1 ? remotes[0] : undefined;

/** A branch as both a local branch and the remote's branch it follows. */
export interface PrimaryBranch {
  readonly remote: string;
  readonly branch: string;
}

/** Runs the `git` CLI. A non-zero exit is a result, not a failure; only a spawn failure is a GitError. */
export class Git extends Context.Service<
  Git,
  {
    run(cwd: string, args: ReadonlyArray<string>, options?: GitRunOptions): Effect.Effect<GitResult, GitError>;
    /** Branch checked out in `cwd`, or undefined when HEAD is detached or `cwd` isn't a repository. */
    currentBranch(cwd: string): Effect.Effect<string | undefined>;
    branchExists(cwd: string, branch: string): Effect.Effect<boolean, GitError>;
    /** Whether `branch` can't be a new branch's name: git can't have both `docs` and `docs/readme`. */
    branchNameTaken(cwd: string, branch: string): Effect.Effect<boolean, GitError>;
    /** Adds a worktree on a new branch, and records `baseBranch` as the branch it came from. */
    addWorktree(input: {
      readonly repoCwd: string;
      readonly path: string;
      readonly branch: string;
      readonly baseBranch: string | undefined;
    }): Effect.Effect<void, GitError>;
    /** The branch `branch` was created from, if `addWorktree` recorded one. It follows a rename of `branch`. */
    baseBranch(cwd: string, branch: string): Effect.Effect<string | undefined, GitError>;
    /** The commit where `cwd`'s HEAD left the local branch `baseBranch`. */
    mergeBase(cwd: string, baseBranch: string): Effect.Effect<string, GitError>;
    /** Removes the worktree's folder, uncommitted changes included. Its branch stays. */
    removeWorktree(input: { readonly repoCwd: string; readonly path: string }): Effect.Effect<void, GitError>;
    /** Renames a local branch, also where a worktree has it checked out. */
    renameBranch(repoCwd: string, from: string, to: string): Effect.Effect<void, GitError>;
    /** Whether `cwd`'s HEAD or `branch` has commits that no other branch, remote branch or tag has. */
    hasOwnCommits(cwd: string, branch: string): Effect.Effect<boolean, GitError>;
    /** Force-deletes a local branch, unmerged commits included. */
    deleteBranch(repoCwd: string, branch: string): Effect.Effect<void, GitError>;
    /** Forgets worktrees whose folders no longer exist. */
    pruneWorktrees(repoCwd: string): Effect.Effect<void, GitError>;
    status(
      cwd: string,
      options?: { readonly baseBranch?: string | undefined; readonly maxFiles?: number | undefined },
    ): Effect.Effect<GitStatus, GitError>;
    /** Files of `cwd`'s working tree that differ from `commit`, then untracked ones, which have no line counts. */
    changesSince(cwd: string, commit: string): Effect.Effect<ReadonlyArray<GitBranchFile>, GitError>;
    diff(input: {
      readonly cwd: string;
      readonly file: string;
      /** A renamed file's earlier path. */
      readonly origPath?: string | undefined;
      readonly scope: Exclude<GitDiffScope, "branch"> | { readonly since: string };
    }): Effect.Effect<Omit<GitFileDiff, "scope">, GitError>;
    /** Files in `cwd`'s working tree, tracked or not, except ignored ones. */
    listFiles(cwd: string): Effect.Effect<ReadonlyArray<string>, GitError>;
    /**
     * Pushes the local `branch` to the branch of that name on `remote`, and gives false when the remote's has commits
     * that the local one doesn't. A branch without an upstream gets this one.
     */
    push(
      cwd: string,
      input: { readonly remote: string; readonly branch: string; readonly setUpstream: boolean },
    ): Effect.Effect<boolean, GitError>;
    /**
     * Merges the local branch `from` into the local branch `into`, in the worktree that has `into` checked out if one
     * does. Gives false when they conflict. Unless it succeeds, no branch or working tree is changed.
     */
    merge(cwd: string, input: { readonly from: string; readonly into: string }): Effect.Effect<boolean, GitError>;
    /**
     * The branch the remote's HEAD names (`origin/HEAD`), else its `main` or `master`, if there is a local branch of
     * that name too. The remote is `origin`, or the only one there is.
     */
    primaryBranch(cwd: string): Effect.Effect<PrimaryBranch | undefined, GitError>;
    /** Fetches `remote`, and gives whether any of its remote-tracking branches moved. */
    fetch(cwd: string, remote: string): Effect.Effect<boolean, GitError>;
    /**
     * Moves the local branch on to the remote's, as far as git last fetched it, when only the remote's has commits the
     * other lacks. In the worktree that has the branch checked out, if one does, and only while it has no uncommitted
     * changes, untracked files included. Gives whether the branch moved. It and `merge` take turns.
     */
    fastForward(cwd: string, target: PrimaryBranch): Effect.Effect<boolean, GitError>;
  }
>()("hiramake/server/Git") {
  static readonly layer = Layer.effect(
    Git,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      // A merge and a pull that move the same branch, or check out into the same folder, would trip over each other.
      const branchMoves = yield* Semaphore.make(1);

      const run = Effect.fn("Git.run")(function* (cwd: string, args: ReadonlyArray<string>, options?: GitRunOptions) {
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const command = ChildProcess.make("git", [...args], {
              cwd,
              env: {
                ...(options?.readOnly === true ? { GIT_OPTIONAL_LOCKS: "0" } : {}),
                ...(options?.prompt !== undefined ? promptEnv[options.prompt] : {}),
              },
              extendEnv: true,
            });
            const handle = yield* spawner.spawn(command);
            const [stdout, stderr, exitCode] = yield* Effect.all(
              [
                Stream.mkString(Stream.decodeText(handle.stdout)),
                Stream.mkString(Stream.decodeText(handle.stderr)),
                handle.exitCode,
              ],
              { concurrency: "unbounded" },
            );
            return { exitCode: Number(exitCode), stdout, stderr };
          }),
        ).pipe(Effect.mapError((cause) => new GitError({ message: `git ${args.join(" ")}: ${String(cause)}` })));
      });

      const currentBranch = (cwd: string) =>
        // Not with `--short`, which says `heads/main` where a tag is called `main` too.
        run(cwd, ["symbolic-ref", "-q", "HEAD"], { readOnly: true }).pipe(
          Effect.map((r) => /^refs\/heads\/(.+)$/.exec(r.stdout.trim())?.[1]),
          Effect.orElseSucceed(() => undefined),
        );

      const branchExists = (cwd: string, branch: string) =>
        run(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { readOnly: true }).pipe(
          Effect.map((r) => r.exitCode === 0),
        );

      const branchNameTaken = (cwd: string, branch: string) =>
        // The pattern stands for the branch itself and for all below it.
        Effect.map(
          readChecked(cwd, ["for-each-ref", "--count=1", "--format=%(refname)", `refs/heads/${branch}`]),
          (stdout) => stdout !== "",
        );

      const addWorktree = Effect.fn("Git.addWorktree")(function* (input: {
        readonly repoCwd: string;
        readonly path: string;
        readonly branch: string;
        readonly baseBranch: string | undefined;
      }) {
        const result = yield* run(input.repoCwd, ["worktree", "add", "-b", input.branch, input.path]);
        if (result.exitCode !== 0) {
          const detail = result.stderr.trim() || result.stdout.trim() || `exit code ${result.exitCode}`;
          return yield* new GitError({ message: detail });
        }
        if (input.baseBranch === undefined) return;
        // The worktree is usable without it, so a config that can't be written doesn't fail its creation.
        yield* runChecked(input.repoCwd, ["config", baseBranchKey(input.branch), input.baseBranch]).pipe(
          Effect.catch((err) => Effect.logWarning(`Base branch of ${input.branch} not recorded: ${err.message}`)),
        );
      });

      const check = (args: ReadonlyArray<string>) => (result: GitResult) =>
        result.exitCode === 0
          ? Effect.void
          : Effect.fail(
              new GitError({
                message:
                  result.stderr.trim() || result.stdout.trim() || `git ${args.join(" ")}: exit code ${result.exitCode}`,
              }),
            );

      const runChecked = (cwd: string, args: ReadonlyArray<string>) => Effect.flatMap(run(cwd, args), check(args));

      // Git itself doesn't keep which branch another was created from. It moves and deletes this with the branch.
      const baseBranchKey = (branch: string) => `branch.${branch}.hiramake-base`;

      const baseBranch = (cwd: string, branch: string) =>
        run(cwd, ["config", "--get", baseBranchKey(branch)], { readOnly: true }).pipe(
          Effect.map((r) => (r.exitCode === 0 && r.stdout.trim() !== "" ? r.stdout.trim() : undefined)),
        );

      const readChecked = Effect.fnUntraced(function* (cwd: string, args: ReadonlyArray<string>) {
        const result = yield* run(cwd, args, { readOnly: true });
        yield* check(args)(result);
        return result.stdout;
      });

      const mergeBase = (cwd: string, baseBranch: string) =>
        Effect.map(readChecked(cwd, ["merge-base", `refs/heads/${baseBranch}`, "HEAD"]), (stdout) => stdout.trim());

      const removeWorktree = (input: { readonly repoCwd: string; readonly path: string }) =>
        runChecked(input.repoCwd, ["worktree", "remove", "--force", input.path]);

      const pruneWorktrees = (repoCwd: string) => runChecked(repoCwd, ["worktree", "prune"]);

      const deleteBranch = (repoCwd: string, branch: string) => runChecked(repoCwd, ["branch", "-D", "--", branch]);

      const renameBranch = (repoCwd: string, from: string, to: string) =>
        runChecked(repoCwd, ["branch", "-m", "--", from, to]);

      const hasOwnCommits = Effect.fn("Git.hasOwnCommits")(function* (cwd: string, branch: string) {
        const ref = `refs/heads/${branch}`;
        const args = [
          "rev-list",
          "-n",
          "1",
          "HEAD",
          ref,
          "--not",
          `--exclude=${branch}`,
          "--branches",
          "--remotes",
          "--tags",
        ];
        const result = yield* run(cwd, args, { readOnly: true });
        yield* check(args)(result);
        return result.stdout.trim() !== "";
      });

      const numstat = (cwd: string, flags: ReadonlyArray<string>) =>
        Effect.map(
          readChecked(cwd, ["-c", "core.quotepath=false", "diff", "--numstat", "-z", "--no-ext-diff", ...flags]),
          parseNumstatZ,
        );

      /** The remote git pushes `branch` to: the configured one, else `origin` or the only one there is. */
      const pushRemote = Effect.fnUntraced(function* (cwd: string, branch: string) {
        const [list, configured] = yield* Effect.all(
          [
            readChecked(cwd, ["remote"]),
            readChecked(cwd, ["for-each-ref", "--format=%(push:remotename)", `refs/heads/${branch}`]),
          ],
          { concurrency: "unbounded" },
        );
        const remotes = list.split("\n").filter((name) => name !== "");
        const name = configured.trim();
        // A branch that tracks a local one has "." for its remote.
        if (name !== "" && name !== ".") return remotes.includes(name) ? name : undefined;
        return fallbackRemote(remotes);
      });

      const pushTarget = Effect.fnUntraced(function* (cwd: string, branch: string) {
        const remote = yield* pushRemote(cwd, branch);
        if (remote === undefined) return null;
        const published = yield* run(
          cwd,
          ["rev-list", "--left-right", "--count", `refs/remotes/${remote}/${branch}...refs/heads/${branch}`, "--"],
          { readOnly: true },
        );
        if (published.exitCode === 0) {
          const [behind = 0, ahead = 0] = published.stdout.trim().split("\t").map(Number);
          return { remote, ahead, behind } satisfies GitPushTarget;
        }
        const unpublished = yield* readChecked(cwd, [
          "rev-list",
          "--count",
          `refs/heads/${branch}`,
          "--not",
          `--remotes=${remote}`,
        ]);
        return { remote, ahead: Number(unpublished), behind: 0 } satisfies GitPushTarget;
      });

      const status = Effect.fn("Git.status")(function* (
        cwd: string,
        options?: { readonly baseBranch?: string | undefined; readonly maxFiles?: number | undefined },
      ) {
        const statusArgs = [
          "-c",
          "core.quotepath=false",
          "status",
          "--porcelain=v2",
          "--branch",
          "-z",
          "--untracked-files=all",
        ];
        const statusRes = yield* run(cwd, statusArgs, { readOnly: true });
        if (statusRes.exitCode !== 0) {
          const detail =
            statusRes.stderr.trim() || statusRes.stdout.trim() || `git status: exit code ${statusRes.exitCode}`;
          return yield* new GitError({ message: detail });
        }

        const parsed = parsePorcelainV2Status(statusRes.stdout);
        const limit = Math.max(1, options?.maxFiles ?? MAX_STATUS_FILES);
        const totalFiles = parsed.files.length;
        const filesTruncated = totalFiles > limit;
        // Git lists conflicts after all other changes, but none may be left out: whether there are any decides what can
        // be done.
        const visibleFiles = filesTruncated
          ? [
              ...parsed.files.filter((f) => f.unstaged === "conflicted"),
              ...parsed.files.filter((f) => f.unstaged !== "conflicted"),
            ].slice(0, limit)
          : parsed.files;

        const hasUnstagedTracked = visibleFiles.some((f) => f.unstaged !== null && f.unstaged !== "untracked");
        const hasStaged = visibleFiles.some((f) => f.staged !== null);
        const baseCandidate = options?.baseBranch;
        const wantBaseCount =
          baseCandidate !== undefined &&
          baseCandidate !== "" &&
          baseCandidate !== parsed.branch &&
          parsed.headOid !== null;

        const [unstagedStats, stagedStats, base, push, primary] = yield* Effect.all(
          [
            hasUnstagedTracked ? numstat(cwd, []) : Effect.succeed(new Map<string, GitNumstatEntry>()),
            hasStaged ? numstat(cwd, ["--cached"]) : Effect.succeed(new Map<string, GitNumstatEntry>()),
            wantBaseCount
              ? run(cwd, ["rev-list", "--left-right", "--count", `refs/heads/${baseCandidate}...HEAD`, "--"], {
                  readOnly: true,
                }).pipe(
                  Effect.map((r) => {
                    if (r.exitCode !== 0) return null;
                    const [behind = 0, ahead = 0] = r.stdout.trim().split("\t").map(Number);
                    return { branch: baseCandidate, ahead, behind };
                  }),
                )
              : Effect.succeed(null),
            parsed.branch !== null && parsed.headOid !== null ? pushTarget(cwd, parsed.branch) : Effect.succeed(null),
            primaryBranch(cwd),
          ],
          { concurrency: "unbounded" },
        );

        const files: ReadonlyArray<GitFileStatus> = visibleFiles.map((file) => {
          const stagedStat = stagedStats.get(file.path);
          const unstagedStat = unstagedStats.get(file.path);
          return {
            ...file,
            stagedAdditions: stagedStat?.additions ?? null,
            stagedDeletions: stagedStat?.deletions ?? null,
            unstagedAdditions: unstagedStat?.additions ?? null,
            unstagedDeletions: unstagedStat?.deletions ?? null,
            binary: (stagedStat?.binary ?? false) || (unstagedStat?.binary ?? false),
          };
        });

        return {
          path: cwd,
          branch: parsed.branch,
          headOid: parsed.headOid,
          detached: parsed.detached,
          upstream: parsed.upstream,
          ahead: parsed.ahead,
          behind: parsed.behind,
          primaryBranch: primary?.branch ?? null,
          baseBranch: base?.branch ?? null,
          commitsAheadOfBase: base?.ahead ?? 0,
          commitsBehindBase: base?.behind ?? 0,
          push,
          files,
          totalFiles,
          filesTruncated,
        } satisfies GitStatus;
      });

      const diff = Effect.fn("Git.diff")(function* (input: {
        readonly cwd: string;
        readonly file: string;
        readonly origPath?: string | undefined;
        readonly scope: Exclude<GitDiffScope, "branch"> | { readonly since: string };
      }) {
        const nullDevice = process.platform === "win32" ? "NUL" : "/dev/null";
        const args =
          input.scope === "untracked"
            ? [
                "-c",
                "core.quotepath=false",
                "diff",
                "--no-index",
                "--no-color",
                "--no-ext-diff",
                "--no-textconv",
                "--",
                nullDevice,
                input.file,
              ]
            : [
                // Else `app/[id]/page.ts` is a pattern, which also stands for other files.
                "--literal-pathspecs",
                "-c",
                "core.quotepath=false",
                "diff",
                ...(input.scope === "staged" ? ["--cached"] : []),
                "-M",
                "--no-color",
                "--no-ext-diff",
                "--no-textconv",
                "--src-prefix=a/",
                "--dst-prefix=b/",
                ...(typeof input.scope === "object" ? [input.scope.since] : []),
                "--",
                ...(input.origPath !== undefined ? [input.origPath] : []),
                input.file,
              ];

        const result = yield* run(input.cwd, args, { readOnly: true });
        // `git diff --no-index` returns exit code 1 when differences exist, and also when it can't read the file.
        const ok =
          result.exitCode === 0 || (input.scope === "untracked" && result.exitCode === 1 && result.stdout !== "");
        if (!ok) {
          const detail = result.stderr.trim() || result.stdout.trim() || `git diff: exit code ${result.exitCode}`;
          return yield* new GitError({ message: detail });
        }

        const raw = result.stdout;
        const binary = isBinaryDiffOutput(raw);
        const { patch, truncated } = truncatePatch(raw, MAX_DIFF_BYTES);
        return {
          path: input.cwd,
          file: input.file,
          patch,
          binary,
          truncated,
        };
      });

      const lsFiles = (cwd: string, flags: ReadonlyArray<string>) =>
        Effect.map(readChecked(cwd, ["ls-files", "-z", ...flags]), (stdout) =>
          stdout.split("\0").filter((file) => file !== ""),
        );

      const changesSince = Effect.fn("Git.changesSince")(function* (cwd: string, commit: string) {
        const [tracked, stats, untracked] = yield* Effect.all(
          [
            readChecked(cwd, [
              "-c",
              "core.quotepath=false",
              "diff",
              "--name-status",
              "-z",
              "--no-ext-diff",
              "-M",
              commit,
              "--",
            ]).pipe(Effect.map(parseNameStatusZ)),
            numstat(cwd, ["-M", commit, "--"]),
            lsFiles(cwd, ["--others", "--exclude-standard"]),
          ],
          { concurrency: "unbounded" },
        );
        return [
          ...tracked.map((file): GitBranchFile => {
            const stat = stats.get(file.path);
            return {
              ...file,
              additions: stat?.additions ?? null,
              deletions: stat?.deletions ?? null,
              binary: stat?.binary ?? false,
            };
          }),
          ...untracked.map((path): GitBranchFile => ({
            path,
            origPath: null,
            kind: "untracked",
            additions: null,
            deletions: null,
            binary: false,
          })),
        ];
      });

      const listFiles = Effect.fn("Git.listFiles")(function* (cwd: string) {
        const [present, deleted] = yield* Effect.all(
          [lsFiles(cwd, ["--cached", "--others", "--exclude-standard"]), lsFiles(cwd, ["--deleted"])],
          { concurrency: "unbounded" },
        );
        // A conflicted file is in the index once per side.
        const files = new Set(present);
        for (const file of deleted) files.delete(file);
        return [...files];
      });

      const push = Effect.fn("Git.push")(function* (
        cwd: string,
        {
          remote,
          branch,
          setUpstream,
        }: {
          readonly remote: string;
          readonly branch: string;
          readonly setUpstream: boolean;
        },
      ) {
        const ref = `refs/heads/${branch}`;
        const args = ["push", "--porcelain", ...(setUpstream ? ["--set-upstream"] : []), remote, `${ref}:${ref}`];
        const result = yield* run(cwd, args, { prompt: "askpass" }).pipe(
          Effect.timeoutOrElse({
            duration: pushTimeout,
            orElse: () => Effect.fail(new GitError({ message: "プッシュがタイムアウトしました" })),
          }),
        );
        // What a hook or the server refuses reads "[remote rejected]" instead.
        if (/^!\t.*\t\[rejected\]/m.test(result.stdout)) return false;
        yield* check(args)(result);
        return true;
      });

      const mergeInWorktree = Effect.fnUntraced(function* (cwd: string, ref: string, message: string) {
        const inMerge = Effect.map(
          run(cwd, ["rev-parse", "--quiet", "--verify", "MERGE_HEAD"], { readOnly: true }),
          ({ exitCode }) => exitCode === 0,
        );
        const hadMerge = yield* inMerge;
        yield* runChecked(cwd, ["merge", "--quiet", "--message", message, ref]).pipe(
          // A hook can refuse the merge's commit, which leaves the merge open. One the user has open is theirs.
          Effect.tapError(() =>
            Effect.gen(function* () {
              if (!hadMerge && (yield* inMerge)) yield* runChecked(cwd, ["merge", "--abort"]);
            }).pipe(Effect.catch((err) => Effect.logWarning(`Could not abort the merge in ${cwd}: ${err.message}`))),
          ),
          Effect.mapError((err) => new GitError({ message: `${cwd} でマージできませんでした: ${err.message}` })),
        );
      });

      const merge = Effect.fn("Git.merge")(
        function* (cwd: string, { from, into }: { readonly from: string; readonly into: string }) {
          const fromRef = `refs/heads/${from}`;
          const intoRef = `refs/heads/${into}`;
          const treeArgs = ["merge-tree", "--write-tree", "--no-messages", "--name-only", intoRef, fromRef];
          const merged = yield* run(cwd, treeArgs, { readOnly: true });
          const tree = merged.stdout.split("\n")[0] ?? "";
          // Exit code 1 without a tree is another failure, such as a branch that is gone.
          if (merged.exitCode === 1 && tree !== "") return false;
          yield* check(treeArgs)(merged);

          const message = `Merge branch '${from}' into ${into}`;
          const worktree = parseWorktreeOf(yield* readChecked(cwd, ["worktree", "list", "--porcelain", "-z"]), into);
          if (worktree !== undefined) {
            yield* mergeInWorktree(worktree, fromRef, message);
            return true;
          }
          const isAncestor = yield* run(cwd, ["merge-base", "--is-ancestor", intoRef, fromRef], { readOnly: true });
          const commit =
            isAncestor.exitCode === 0
              ? fromRef
              : (yield* readChecked(cwd, ["commit-tree", tree, "-p", intoRef, "-p", fromRef, "-m", message])).trim();
          // Unlike update-ref, this refuses a branch that has moved on meanwhile or is being rebased.
          yield* runChecked(cwd, ["fetch", "--quiet", "--no-write-fetch-head", ".", `${commit}:${intoRef}`]);
          return true;
        },
        Effect.uninterruptible,
        Semaphore.withPermits(branchMoves, 1),
      );

      const primaryBranch = Effect.fn("Git.primaryBranch")(function* (cwd: string) {
        const remotes = (yield* readChecked(cwd, ["remote"])).split("\n").filter((name) => name !== "");
        const remote = fallbackRemote(remotes);
        if (remote === undefined) return undefined;
        const prefix = `refs/remotes/${remote}/`;
        const head = yield* run(cwd, ["symbolic-ref", "--quiet", `${prefix}HEAD`], { readOnly: true });
        const named = head.stdout.trim();
        // A clone records the remote's HEAD; a remote added to a repository of one's own has none until asked for it.
        const candidates =
          head.exitCode === 0 && named.startsWith(prefix) ? [named.slice(prefix.length)] : ["main", "master"];
        for (const branch of candidates) {
          const refs = ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`, `${prefix}${branch}`];
          if ((yield* run(cwd, refs, { readOnly: true })).exitCode === 0)
            return { remote, branch } satisfies PrimaryBranch;
        }
        return undefined;
      });

      const remoteRefs = (cwd: string, remote: string) =>
        readChecked(cwd, ["for-each-ref", "--format=%(objectname) %(refname)", `refs/remotes/${remote}/`]);

      const fetch = Effect.fn("Git.fetch")(function* (cwd: string, remote: string) {
        const before = yield* remoteRefs(cwd, remote);
        const args = ["fetch", "--quiet", "--no-write-fetch-head", remote];
        // It runs on its own every few minutes, where a password window would come out of nowhere.
        const result = yield* run(cwd, args, { prompt: "nobody" }).pipe(
          Effect.timeoutOrElse({
            duration: fetchTimeout,
            orElse: () => Effect.fail(new GitError({ message: "フェッチがタイムアウトしました" })),
          }),
        );
        yield* check(args)(result);
        return (yield* remoteRefs(cwd, remote)) !== before;
      });

      const fastForward = Effect.fn("Git.fastForward")(
        function* (cwd: string, { remote, branch }: PrimaryBranch) {
          const localRef = `refs/heads/${branch}`;
          const remoteRef = `refs/remotes/${remote}/${branch}`;
          const counts = yield* readChecked(cwd, [
            "rev-list",
            "--left-right",
            "--count",
            `${localRef}...${remoteRef}`,
            "--",
          ]);
          const [ahead = 0, behind = 0] = counts.trim().split("\t").map(Number);
          // Commits of its own would take a merge or a rebase, which is the user's to make.
          if (behind === 0 || ahead > 0) return false;
          const worktree = parseWorktreeOf(yield* readChecked(cwd, ["worktree", "list", "--porcelain", "-z"]), branch);
          if (worktree !== undefined) {
            // Not even changes the pull would leave alone: what the user is in the middle of stays as they left it.
            const changes = yield* readChecked(worktree, ["status", "--porcelain", "--untracked-files=normal"]);
            if (changes !== "") return false;
            yield* runChecked(worktree, ["merge", "--ff-only", "--quiet", remoteRef]);
          } else {
            // Unlike update-ref, this refuses a branch that has moved on meanwhile or is being rebased.
            yield* runChecked(cwd, ["fetch", "--quiet", "--no-write-fetch-head", ".", `${remoteRef}:${localRef}`]);
          }
          return true;
        },
        Effect.uninterruptible,
        Semaphore.withPermits(branchMoves, 1),
      );

      return Git.of({
        run,
        currentBranch,
        branchExists,
        branchNameTaken,
        addWorktree,
        baseBranch,
        mergeBase,
        removeWorktree,
        renameBranch,
        hasOwnCommits,
        deleteBranch,
        pruneWorktrees,
        status,
        changesSince,
        diff,
        listFiles,
        push,
        merge,
        primaryBranch,
        fetch,
        fastForward,
      });
    }),
  );
}
