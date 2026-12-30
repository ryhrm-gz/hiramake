import { Context, Effect, FileSystem, Layer, Path, Schema, Semaphore, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { serverMessages } from "../host/ServerLanguage";
import type {
  GitBranchFile,
  GitDiffScope,
  GitFileChangeKind,
  GitFileDiff,
  GitFileStatus,
  GitPushTarget,
  GitStatus,
} from "@hiramake/protocol";
import { collectOutput, type CommandOutput } from "../host/collectOutput";

const MAX_DIFF_BYTES = 256 * 1024;
export const MAX_STATUS_FILES = 500;

/** Files that git mostly ignores, but that the user edits, in any folder. */
const ENV_FILES = [".env", ".env.*", ".dev.vars", ".dev.vars.*"].map((name) => `:(glob)**/${name}`);

interface GitNumstatEntry {
  readonly additions: number | null;
  readonly deletions: number | null;
  readonly binary: boolean;
}

interface ParsedPorcelainV2 {
  readonly branch: string | null;
  readonly headOid: string | null;
  readonly detached: boolean;
  readonly upstream: string | null;
  readonly ahead: number;
  readonly behind: number;
  readonly files: ReadonlyArray<ParsedFile>;
}

/** A file without what only numstat tells of it. */
type ParsedFile = Pick<GitFileStatus, "path" | "origPath" | "staged" | "unstaged">;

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
  const files: Array<ParsedFile> = [];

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
      });
      continue;
    }

    if (token.startsWith("? ")) {
      files.push({
        path: token.slice(2),
        origPath: null,
        staged: null,
        unstaged: "untracked",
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

interface GitRunOptions {
  readonly readOnly?: boolean | undefined;
  /**
   * Who git and ssh may ask for a password, as nobody is at a terminal: `askpass`, only an askpass program the user
   * has, in a window of its own; `nobody`, no one, for what runs without the user asking. Where they would ask, they fail.
   */
  readonly prompt?: "askpass" | "nobody" | undefined;
  /** The file git takes for the index, in place of the folder's own. */
  readonly index?: string | undefined;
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

/** A working tree at one moment, to tell later what was changed in it since (`Git.snapshot`). */
export interface WorkingTreeSnapshot {
  /** The tracked files as they were, uncommitted changes included. No branch has it. */
  readonly commit: string;
  readonly untracked: ReadonlyArray<string>;
}

/** The remote git goes to when nothing names one: `origin`, or the only one there is. */
const fallbackRemote = (remotes: ReadonlyArray<string>): string | undefined =>
  remotes.includes("origin") ? "origin" : remotes.length === 1 ? remotes[0] : undefined;

/** Where the branch that is checked out in a folder is pulled from. */
interface PullSource {
  readonly remote: string;
  /** The local branch and the remote's, as refs. None for a detached HEAD and a branch that follows no remote's. */
  readonly refs: { readonly local: string; readonly remote: string } | undefined;
}

/** Runs the `git` CLI. */
export class Git extends Context.Service<
  Git,
  {
    /** A non-zero exit is a result, not a failure; only a spawn failure is a GitError. */
    run(cwd: string, args: ReadonlyArray<string>, options?: GitRunOptions): Effect.Effect<CommandOutput, GitError>;
    /** Whether `cwd` is the root of a repository or of a worktree. */
    isRepository(cwd: string): Effect.Effect<boolean>;
    /** The root of the repository or worktree that `cwd` is somewhere inside of, or undefined when it is in none. */
    repositoryRoot(cwd: string): Effect.Effect<string | undefined>;
    /**
     * Makes the folder `cwd` a repository with an empty first commit, as worktrees need one to branch from. The files
     * that are there stay uncommitted.
     */
    init(cwd: string): Effect.Effect<void, GitError>;
    /** Branch checked out in `cwd`, or undefined when HEAD is detached or `cwd` isn't a repository. */
    currentBranch(cwd: string): Effect.Effect<string | undefined>;
    /** The folder with `HEAD` of the worktree `cwd`: `.git`, or for a linked worktree its own folder in there. */
    gitDir(cwd: string): Effect.Effect<string, GitError>;
    branchExists(cwd: string, branch: string): Effect.Effect<boolean, GitError>;
    /** Whether git would have a branch of this name, in any repository. */
    isBranchName(name: string): Effect.Effect<boolean, GitError>;
    /** Whether `branch` can't be a new branch's name: git can't have both `docs` and `docs/readme`. */
    branchNameTaken(cwd: string, branch: string): Effect.Effect<boolean, GitError>;
    /** Adds a worktree on a new branch, and records `baseBranch` as the branch it came from. */
    addWorktree(input: {
      readonly repoCwd: string;
      readonly path: string;
      readonly branch: string;
      readonly baseBranch: string | undefined;
      /** The commit the branch starts from; the one checked out in `repoCwd` if it is left out. */
      readonly startPoint?: string | undefined;
    }): Effect.Effect<void, GitError>;
    /** The branch `branch` was created from, if `addWorktree` recorded one. It follows a rename of `branch`. */
    baseBranch(cwd: string, branch: string): Effect.Effect<string | undefined, GitError>;
    /**
     * The repository's main branch, and the newest commit that it has here or, once that is fetched, on the remote.
     * Undefined without a remote, and where neither can tell which branch it is.
     */
    newestMain(cwd: string): Effect.Effect<{ readonly branch: string; readonly commit: string } | undefined, GitError>;
    /** The commit where `cwd`'s HEAD left the branch `baseBranch`, be it the local one or a newer one of a remote. */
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
    /** Whether there are any. */
    hasChangesSince(cwd: string, commit: string): Effect.Effect<boolean, GitError>;
    /** The commit that is checked out in `cwd`. */
    head(cwd: string): Effect.Effect<string, GitError>;
    /** What is in `cwd`'s working tree now. Neither the working tree nor a branch is changed. */
    snapshot(cwd: string): Effect.Effect<WorkingTreeSnapshot, GitError>;
    /**
     * Files of `cwd`'s working tree that differ from what they were at `snapshot`, then the untracked ones that were
     * not there, which have no line counts.
     */
    changesSinceSnapshot(
      cwd: string,
      snapshot: WorkingTreeSnapshot,
    ): Effect.Effect<ReadonlyArray<GitBranchFile>, GitError>;
    /**
     * Keeps what is in `cwd`'s working tree now, untracked files included and ignored ones not, as a commit of its own,
     * and gives that. No branch has it, and neither the working tree nor the index is changed. Git may drop it in time
     * unless a ref names it (`setRef`).
     */
    checkpoint(cwd: string): Effect.Effect<string, GitError>;
    /**
     * Makes `cwd`'s working tree what it was at the checkpoint `commit`: files changed since are as they were, and those
     * that were not there are gone. Ignored files, the index and every branch stay as they are. Gives a checkpoint of
     * what was there before.
     */
    restoreCheckpoint(cwd: string, commit: string): Effect.Effect<string, GitError>;
    /** Has `ref` name `commit`, which git then keeps. */
    setRef(cwd: string, ref: string, commit: string): Effect.Effect<void, GitError>;
    /** The commit that `ref` names, or undefined without such a ref. */
    resolveRef(cwd: string, ref: string): Effect.Effect<string | undefined, GitError>;
    /** The refs below `prefix`, the one with the newest commit first. */
    listRefs(cwd: string, prefix: string): Effect.Effect<ReadonlyArray<string>, GitError>;
    deleteRefs(cwd: string, refs: ReadonlyArray<string>): Effect.Effect<void, GitError>;
    /** Files that differ between the commits `from` and `to`. */
    changesBetween(cwd: string, from: string, to: string): Effect.Effect<ReadonlyArray<GitBranchFile>, GitError>;
    diff(input: {
      readonly cwd: string;
      readonly file: string;
      /** A renamed file's earlier path. */
      readonly origPath?: string | undefined;
      /** With `until`, what differs between the two commits, and else between `since` and the working tree. */
      readonly scope:
        | Exclude<GitDiffScope, "uncommitted" | "branch" | "turn">
        | { readonly since: string; readonly until?: string | undefined };
    }): Effect.Effect<Omit<GitFileDiff, "scope">, GitError>;
    /** Files in `cwd`'s working tree, tracked or not, except ignored ones other than `.env` and `.dev.vars`. */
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
     * What a pull in `cwd` takes in: the upstream of the branch that is checked out there or, without one, the branch
     * of the same name on `origin` or the only remote there is. None without a remote.
     */
    pullSource(cwd: string): Effect.Effect<PullSource | undefined, GitError>;
    /** Fetches `remote`, and gives whether any of its remote-tracking branches moved. */
    fetch(cwd: string, remote: string): Effect.Effect<boolean, GitError>;
    /**
     * Moves the branch that is checked out in `cwd` on to the one it is pulled from (`pullSource`), as far as git last
     * fetched that, when only the remote's has commits the other lacks. Only while `cwd` has no uncommitted changes,
     * untracked files included. Gives whether the branch moved. It and `merge` take turns.
     */
    fastForward(cwd: string): Effect.Effect<boolean, GitError>;
  }
>()("hiramake/server/Git") {
  static readonly layer = Layer.effect(
    Git,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const scope = yield* Effect.scope;
      // A merge and a pull that move the same branch, or check out into the same folder, would trip over each other.
      const branchMoves = yield* Semaphore.make(1);

      const run = Effect.fn("Git.run")(function* (cwd: string, args: ReadonlyArray<string>, options?: GitRunOptions) {
        const command = ChildProcess.make("git", [...args], {
          cwd,
          env: {
            ...(options?.readOnly === true ? { GIT_OPTIONAL_LOCKS: "0" } : {}),
            ...(options?.prompt !== undefined ? promptEnv[options.prompt] : {}),
            ...(options?.index !== undefined ? { GIT_INDEX_FILE: options.index } : {}),
          },
          extendEnv: true,
        });
        return yield* collectOutput(spawner, command).pipe(
          Effect.mapError((cause) => new GitError({ message: `git ${args.join(" ")}: ${String(cause)}` })),
        );
      });

      // `.git` is a directory in a normal clone and a file in a worktree or submodule.
      const isRepository = (cwd: string) => fs.exists(path.join(cwd, ".git")).pipe(Effect.orElseSucceed(() => false));

      const currentBranch = (cwd: string) =>
        // Not with `--short`, which says `heads/main` where a tag is called `main` too.
        run(cwd, ["symbolic-ref", "-q", "HEAD"], { readOnly: true }).pipe(
          Effect.map((r) => /^refs\/heads\/(.+)$/.exec(r.stdout.trim())?.[1]),
          Effect.orElseSucceed(() => undefined),
        );

      const repositoryRoot = (cwd: string) =>
        run(cwd, ["rev-parse", "--show-toplevel"], { readOnly: true }).pipe(
          Effect.map((r) => (r.exitCode === 0 ? r.stdout.replace(/\n$/, "") : "") || undefined),
          Effect.orElseSucceed(() => undefined),
        );

      const init = Effect.fn("Git.init")(function* (cwd: string) {
        const configured = yield* run(cwd, ["config", "--get", "init.defaultBranch"], { readOnly: true });
        yield* runChecked(cwd, ["init", "--quiet", ...(configured.exitCode === 0 ? [] : ["--initial-branch=main"])]);
        // Git refuses to commit for a user it can't name, who may never have used it.
        const author = yield* run(cwd, ["var", "GIT_AUTHOR_IDENT"], { readOnly: true });
        const committer = yield* run(cwd, ["var", "GIT_COMMITTER_IDENT"], { readOnly: true });
        const named = author.exitCode === 0 && committer.exitCode === 0;
        yield* runChecked(cwd, [
          ...(named ? [] : ["-c", "user.name=hiramake", "-c", "user.email=hiramake@localhost"]),
          // The user's hooks are for their own commits.
          "-c",
          "core.hooksPath=/dev/null",
          "commit",
          "--quiet",
          "--allow-empty",
          // A signature may ask for a password.
          "--no-gpg-sign",
          "--message=Initial commit",
        ]);
      });

      const gitDir = (cwd: string) =>
        Effect.map(readChecked(cwd, ["rev-parse", "--absolute-git-dir"]), (stdout) => stdout.replace(/\n$/, ""));

      const branchExists = (cwd: string, branch: string) =>
        run(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { readOnly: true }).pipe(
          Effect.map((r) => r.exitCode === 0),
        );

      const isBranchName = (name: string) =>
        run("/", ["check-ref-format", "--branch", name], { readOnly: true }).pipe(Effect.map((r) => r.exitCode === 0));

      const branchNameTaken = (cwd: string, branch: string) =>
        // The pattern stands for the branch itself and for all below it.
        Effect.map(
          readChecked(cwd, ["for-each-ref", "--count=1", "--format=%(refname)", `refs/heads/${branch}`]),
          (stdout) => stdout !== "",
        );

      /**
       * Git goes by whole seconds, and can't trust what its index says of a file that is as new as the index. In a new
       * worktree that is every file, and each status and diff would read them all, until something writes the index
       * later than the files. Our own reads never do (`GIT_OPTIONAL_LOCKS`).
       */
      const renewIndex = (cwd: string) =>
        run(cwd, ["status", "--porcelain", "--untracked-files=no"]).pipe(Effect.delay("1 second"), Effect.ignore);

      const addWorktree = Effect.fn("Git.addWorktree")(function* (input: {
        readonly repoCwd: string;
        readonly path: string;
        readonly branch: string;
        readonly baseBranch: string | undefined;
        readonly startPoint?: string | undefined;
      }) {
        const from = input.startPoint === undefined ? [] : [input.startPoint];
        yield* runChecked(input.repoCwd, ["worktree", "add", "-b", input.branch, input.path, ...from]);
        yield* Effect.forkIn(renewIndex(input.path), scope);
        if (input.baseBranch === undefined) return;
        // The worktree is usable without it, so a config that can't be written doesn't fail its creation.
        yield* runChecked(input.repoCwd, ["config", baseBranchKey(input.branch), input.baseBranch]).pipe(
          Effect.catch((err) => Effect.logWarning(`Base branch of ${input.branch} not recorded: ${err.message}`)),
        );
      });

      const check = (args: ReadonlyArray<string>) => (result: CommandOutput) =>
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

      // The local base branch may be behind the remote's, from which the worktree started. Without this, what others did
      // meanwhile would count as the worktree's own.
      const mergeBase = Effect.fnUntraced(function* (cwd: string, baseBranch: string) {
        const local = (yield* readChecked(cwd, ["merge-base", `refs/heads/${baseBranch}`, "HEAD"])).trim();
        const remotes = yield* remoteRefsOf(cwd, baseBranch);
        const found = yield* Effect.forEach(remotes, (ref) =>
          run(cwd, ["merge-base", ref, "HEAD"], { readOnly: true }),
        );
        const commits = found.flatMap(({ exitCode, stdout }) => (exitCode === 0 ? [stdout.trim()] : []));
        if (commits.every((commit) => commit === local)) return local;
        const newest = yield* run(cwd, ["merge-base", "--independent", local, ...commits], { readOnly: true });
        const [first = local, ...others] = newest.stdout.trim().split("\n").filter(Boolean);
        return others.length === 0 ? first : local;
      });

      /** The branches of this name that git last saw on the remotes. */
      const remoteRefsOf = (cwd: string, branch: string) =>
        Effect.map(readChecked(cwd, ["for-each-ref", "--format=%(refname)", `refs/remotes/*/${branch}`]), (stdout) =>
          stdout.split("\n").filter(Boolean),
        );

      /** The branch that a remote's HEAD names, which is the one that clones begin with. */
      const mainBranchOf = Effect.fnUntraced(function* (cwd: string, remote: string) {
        const known = yield* run(cwd, ["symbolic-ref", "--quiet", `refs/remotes/${remote}/HEAD`], { readOnly: true });
        const prefix = `refs/remotes/${remote}/`;
        if (known.exitCode === 0 && known.stdout.startsWith(prefix)) return known.stdout.trim().slice(prefix.length);
        // Only a clone writes that down.
        const asked = yield* run(cwd, ["ls-remote", "--symref", remote, "HEAD"], { prompt: "nobody" });
        return /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(asked.stdout)?.[1];
      });

      const newestMain = Effect.fn("Git.newestMain")(function* (cwd: string) {
        const remote = (yield* pullSource(cwd))?.remote;
        if (remote === undefined) return undefined;
        // Offline, what an earlier fetch brought is still there.
        yield* fetch(cwd, remote).pipe(
          Effect.catch((err) => Effect.logWarning(`${remote} of ${cwd} not fetched: ${err.message}`)),
        );
        const branch = yield* mainBranchOf(cwd, remote);
        if (branch === undefined) return undefined;
        const theirs = yield* resolveRef(cwd, `refs/remotes/${remote}/${branch}`);
        const own = yield* resolveRef(cwd, `refs/heads/${branch}`);
        if (own === undefined || theirs === undefined) {
          const commit = own ?? theirs;
          return commit === undefined ? undefined : { branch, commit };
        }
        // What was merged here and not pushed yet must not be missing.
        const isBehind =
          (yield* run(cwd, ["merge-base", "--is-ancestor", own, theirs], { readOnly: true })).exitCode === 0;
        return { branch, commit: isBehind ? theirs : own };
      });

      const removeWorktree = (input: { readonly repoCwd: string; readonly path: string }) =>
        runChecked(input.repoCwd, ["worktree", "remove", "--force", input.path]);

      const pruneWorktrees = (repoCwd: string) => runChecked(repoCwd, ["worktree", "prune"]);

      const deleteBranch = (repoCwd: string, branch: string) => runChecked(repoCwd, ["branch", "-D", "--", branch]);

      const renameBranch = (repoCwd: string, from: string, to: string) =>
        runChecked(repoCwd, ["branch", "-m", "--", from, to]);

      const hasOwnCommits = Effect.fn("Git.hasOwnCommits")(function* (cwd: string, branch: string) {
        const stdout = yield* readChecked(cwd, [
          "rev-list",
          "-n",
          "1",
          "HEAD",
          `refs/heads/${branch}`,
          "--not",
          `--exclude=${branch}`,
          "--branches",
          "--remotes",
          "--tags",
        ]);
        return stdout.trim() !== "";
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

      /** How many commits `cwd`'s HEAD has that the branch `base` has neither here nor on a remote. */
      const ownCommits = Effect.fnUntraced(function* (cwd: string, base: string) {
        const refs = [`refs/heads/${base}`, ...(yield* remoteRefsOf(cwd, base))];
        return Number(yield* readChecked(cwd, ["rev-list", "--count", "HEAD", "--not", ...refs, "--"]));
      });

      const status = Effect.fn("Git.status")(function* (
        cwd: string,
        options?: { readonly baseBranch?: string | undefined; readonly maxFiles?: number | undefined },
      ) {
        const stdout = yield* readChecked(cwd, [
          "-c",
          "core.quotepath=false",
          "status",
          "--porcelain=v2",
          "--branch",
          "-z",
          "--untracked-files=all",
        ]);

        const parsed = parsePorcelainV2Status(stdout);
        const limit = options?.maxFiles ?? MAX_STATUS_FILES;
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

        const [unstagedStats, stagedStats, base, push] = yield* Effect.all(
          [
            hasUnstagedTracked ? numstat(cwd, []) : Effect.succeed(new Map<string, GitNumstatEntry>()),
            hasStaged ? numstat(cwd, ["--cached"]) : Effect.succeed(new Map<string, GitNumstatEntry>()),
            wantBaseCount
              ? run(cwd, ["rev-list", "--left-right", "--count", `refs/heads/${baseCandidate}...HEAD`, "--"], {
                  readOnly: true,
                }).pipe(
                  Effect.flatMap((r) => {
                    if (r.exitCode !== 0) return Effect.succeed(null);
                    const [behind = 0, ahead = 0] = r.stdout.trim().split("\t").map(Number);
                    return Effect.map(ahead === 0 ? Effect.succeed(0) : ownCommits(cwd, baseCandidate), (own) => ({
                      branch: baseCandidate,
                      ahead: own,
                      behind,
                    }));
                  }),
                )
              : Effect.succeed(null),
            parsed.branch !== null && parsed.headOid !== null ? pushTarget(cwd, parsed.branch) : Effect.succeed(null),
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
        readonly scope:
          | Exclude<GitDiffScope, "uncommitted" | "branch" | "turn">
          | { readonly since: string; readonly until?: string | undefined };
      }) {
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
                "/dev/null",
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
                ...(typeof input.scope === "object"
                  ? [input.scope.since, ...(input.scope.until !== undefined ? [input.scope.until] : [])]
                  : []),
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
        const { text: patch, truncated } = decodeTruncated(Buffer.from(raw, "utf8"), MAX_DIFF_BYTES);
        return { file: input.file, patch, binary, truncated };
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

      const hasChangesSince = Effect.fn("Git.hasChangesSince")(function* (cwd: string, commit: string) {
        const args = ["diff", "--quiet", "--no-ext-diff", commit, "--"];
        const result = yield* run(cwd, args, { readOnly: true });
        if (result.exitCode === 1) return true;
        yield* check(args)(result);
        return (yield* lsFiles(cwd, ["--others", "--exclude-standard"])).length > 0;
      });

      const head = (cwd: string) =>
        Effect.map(readChecked(cwd, ["rev-parse", "--verify", "HEAD^{commit}"]), (stdout) => stdout.trim());

      const snapshot = Effect.fn("Git.snapshot")(function* (cwd: string) {
        // Nothing keeps the commit, so whose it is does not matter, and a user that git can't name is no reason to fail.
        const author = ["-c", "user.name=hiramake", "-c", "user.email=hiramake@localhost"];
        const args = [...author, "stash", "create"];
        const [stash, untracked] = yield* Effect.all(
          [Effect.tap(run(cwd, args), check(args)), lsFiles(cwd, ["--others", "--exclude-standard"])],
          { concurrency: "unbounded" },
        );
        // It says nothing where no tracked file differs from the commit that is checked out.
        const commit = stash.stdout.trim() || (yield* head(cwd));
        return { commit, untracked } satisfies WorkingTreeSnapshot;
      });

      const changesSinceSnapshot = Effect.fn("Git.changesSinceSnapshot")(function* (
        cwd: string,
        before: WorkingTreeSnapshot,
      ) {
        const now = yield* snapshot(cwd);
        const [tracked, stats] = yield* Effect.all(
          [
            readChecked(cwd, [
              "-c",
              "core.quotepath=false",
              "diff",
              "--name-status",
              "-z",
              "--no-ext-diff",
              "-M",
              before.commit,
              now.commit,
              "--",
            ]).pipe(Effect.map(parseNameStatusZ)),
            numstat(cwd, ["-M", before.commit, now.commit, "--"]),
          ],
          { concurrency: "unbounded" },
        );
        const known = new Set(before.untracked);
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
          ...now.untracked
            .filter((path) => !known.has(path))
            .map((path): GitBranchFile => ({
              path,
              origPath: null,
              kind: "untracked",
              additions: null,
              deletions: null,
              binary: false,
            })),
        ];
      });

      const changesBetween = Effect.fn("Git.changesBetween")(function* (cwd: string, from: string, to: string) {
        const [files, stats] = yield* Effect.all(
          [
            readChecked(cwd, [
              "-c",
              "core.quotepath=false",
              "diff",
              "--name-status",
              "-z",
              "--no-ext-diff",
              "-M",
              from,
              to,
              "--",
            ]).pipe(Effect.map(parseNameStatusZ)),
            numstat(cwd, ["-M", from, to, "--"]),
          ],
          { concurrency: "unbounded" },
        );
        return files.map((file): GitBranchFile => {
          const stat = stats.get(file.path);
          return {
            ...file,
            additions: stat?.additions ?? null,
            deletions: stat?.deletions ?? null,
            binary: stat?.binary ?? false,
          };
        });
      });

      /**
       * Runs `use` with an index of its own that has all of `cwd`'s working tree, and the tree that is. It starts as a
       * copy of the folder's index, which knows the files that have not changed since, so only the others are read.
       */
      const withWorkingTreeIndex = Effect.fnUntraced(function* <A, E>(
        cwd: string,
        use: (index: string, tree: string) => Effect.Effect<A, E>,
      ) {
        const failed = (err: { readonly message: string }) => new GitError({ message: err.message });
        const directory = yield* fs
          .makeTempDirectoryScoped({ prefix: "hiramake-index-" })
          .pipe(Effect.mapError(failed));
        const index = path.join(directory, "index");
        const own = (yield* readChecked(cwd, ["rev-parse", "--path-format=absolute", "--git-path", "index"])).replace(
          /\n$/,
          "",
        );
        // A repository without a commit or anything staged has none yet.
        if (yield* fs.exists(own).pipe(Effect.orElseSucceed(() => false))) {
          yield* fs.copyFile(own, index).pipe(Effect.mapError(failed));
        }
        // A file that can't be read is left out, with an exit code that says so.
        const added = yield* run(cwd, ["add", "--all", "--ignore-errors"], { index });
        const tree = yield* run(cwd, ["write-tree"], { index });
        if (tree.exitCode !== 0) {
          const detail = tree.stderr.trim() || added.stderr.trim() || `git write-tree: exit code ${tree.exitCode}`;
          return yield* new GitError({ message: detail });
        }
        return yield* use(index, tree.stdout.trim());
      }, Effect.scoped);

      const commitTree = (cwd: string, tree: string) =>
        // Whose it is does not matter, and a user that git can't name is no reason to fail.
        Effect.map(
          readChecked(cwd, [
            "-c",
            "user.name=hiramake",
            "-c",
            "user.email=hiramake@localhost",
            "commit-tree",
            tree,
            "-m",
            "hiramake checkpoint",
          ]),
          (stdout) => stdout.trim(),
        );

      const checkpoint = Effect.fn("Git.checkpoint")(function* (cwd: string) {
        return yield* withWorkingTreeIndex(cwd, (_, tree) => commitTree(cwd, tree));
      });

      const restoreCheckpoint = Effect.fn("Git.restoreCheckpoint")(function* (cwd: string, commit: string) {
        return yield* withWorkingTreeIndex(
          cwd,
          Effect.fnUntraced(function* (index, tree) {
            const before = yield* commitTree(cwd, tree);
            // The index is the working tree to the file, so git takes every file from one tree to the other, and leaves
            // alone what both have alike.
            const args = ["read-tree", "-m", "-u", tree, `${commit}^{tree}`];
            yield* Effect.tap(run(cwd, args, { index }), check(args));
            return before;
          }),
        );
      });

      const setRef = (cwd: string, ref: string, commit: string) => runChecked(cwd, ["update-ref", ref, commit]);

      const resolveRef = (cwd: string, ref: string) =>
        run(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { readOnly: true }).pipe(
          Effect.map((r) => (r.exitCode === 0 ? r.stdout.trim() : undefined)),
        );

      const listRefs = (cwd: string, prefix: string) =>
        Effect.map(
          readChecked(cwd, ["for-each-ref", "--sort=-committerdate", "--format=%(refname)", prefix]),
          (stdout) => stdout.split("\n").filter((ref) => ref !== ""),
        );

      const deleteRefs = Effect.fn("Git.deleteRefs")(function* (cwd: string, refs: ReadonlyArray<string>) {
        if (refs.length === 0) return;
        const args = ["update-ref", "--stdin"];
        const command = ChildProcess.make("git", args, {
          cwd,
          extendEnv: true,
          stdin: Stream.make(new TextEncoder().encode(refs.map((ref) => `delete ${ref}\n`).join(""))),
        });
        yield* collectOutput(spawner, command).pipe(
          Effect.mapError((cause) => new GitError({ message: `git ${args.join(" ")}: ${String(cause)}` })),
          Effect.flatMap(check(args)),
        );
      });

      const listFiles = Effect.fn("Git.listFiles")(function* (cwd: string) {
        const [present, deleted, ignored] = yield* Effect.all(
          [
            lsFiles(cwd, ["--cached", "--others", "--exclude-standard"]),
            lsFiles(cwd, ["--deleted"]),
            // `--directory` names an ignored folder, `node_modules/`, without going through what is in it.
            lsFiles(cwd, ["--others", "--ignored", "--exclude-standard", "--directory", "--", ...ENV_FILES]),
          ],
          { concurrency: "unbounded" },
        );
        // A conflicted file is in the index once per side.
        const files = new Set(present);
        for (const file of deleted) files.delete(file);
        for (const file of ignored) if (!file.endsWith("/")) files.add(file);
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
            orElse: () => Effect.fail(new GitError({ message: serverMessages()("git.pushTimeout") })),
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
          Effect.mapError(
            (err) => new GitError({ message: serverMessages()("git.mergeFailed", { cwd, message: err.message }) }),
          ),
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

      const pullSource = Effect.fn("Git.pullSource")(function* (cwd: string) {
        const remotes = (yield* readChecked(cwd, ["remote"])).split("\n").filter((name) => name !== "");
        const fallback = fallbackRemote(remotes);
        const branch = yield* currentBranch(cwd);
        if (branch === undefined) {
          return fallback === undefined ? undefined : ({ remote: fallback, refs: undefined } satisfies PullSource);
        }
        const local = `refs/heads/${branch}`;
        const configured = yield* readChecked(cwd, [
          "for-each-ref",
          "--format=%(upstream:remotename)%00%(upstream)",
          local,
        ]);
        const [name = "", upstream = ""] = configured.trim().split("\0");
        // A branch that tracks a local one has "." for its remote. The remote's other branches are fetched all the same.
        const remote = remotes.includes(name) ? name : fallback;
        if (remote === undefined) return undefined;
        const remoteRef = name === "" ? `refs/remotes/${remote}/${branch}` : upstream;
        const refs = remoteRef.startsWith("refs/remotes/") ? { local, remote: remoteRef } : undefined;
        return { remote, refs } satisfies PullSource;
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
            orElse: () => Effect.fail(new GitError({ message: serverMessages()("git.fetchTimeout") })),
          }),
        );
        yield* check(args)(result);
        return (yield* remoteRefs(cwd, remote)) !== before;
      });

      const fastForward = Effect.fn("Git.fastForward")(
        function* (cwd: string) {
          // Read anew, as another branch may have been checked out during the fetch.
          const refs = (yield* pullSource(cwd))?.refs;
          if (refs === undefined) return false;
          // A branch that was never pushed, or is gone from the remote, has nothing to pull.
          const exist = ["show-ref", "--verify", "--quiet", refs.local, refs.remote];
          if ((yield* run(cwd, exist, { readOnly: true })).exitCode !== 0) return false;
          const range = `${refs.local}...${refs.remote}`;
          const counts = yield* readChecked(cwd, ["rev-list", "--left-right", "--count", range, "--"]);
          const [ahead = 0, behind = 0] = counts.trim().split("\t").map(Number);
          // Commits of its own would take a merge or a rebase, which is the user's to make.
          if (behind === 0 || ahead > 0) return false;
          // Not even changes the pull would leave alone: what the user is in the middle of stays as they left it.
          if ((yield* readChecked(cwd, ["status", "--porcelain", "--untracked-files=normal"])) !== "") return false;
          yield* runChecked(cwd, ["merge", "--ff-only", "--quiet", refs.remote]);
          return true;
        },
        Effect.uninterruptible,
        Semaphore.withPermits(branchMoves, 1),
      );

      return Git.of({
        run,
        isRepository,
        repositoryRoot,
        init,
        currentBranch,
        gitDir,
        branchExists,
        isBranchName,
        branchNameTaken,
        addWorktree,
        baseBranch,
        newestMain,
        mergeBase,
        removeWorktree,
        renameBranch,
        hasOwnCommits,
        deleteBranch,
        pruneWorktrees,
        status,
        changesSince,
        hasChangesSince,
        head,
        snapshot,
        changesSinceSnapshot,
        checkpoint,
        restoreCheckpoint,
        setRef,
        resolveRef,
        listRefs,
        deleteRefs,
        changesBetween,
        diff,
        listFiles,
        push,
        merge,
        pullSource,
        fetch,
        fastForward,
      });
    }),
  );
}
