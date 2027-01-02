import {
  Array as Arr,
  Cache,
  Context,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { serverMessages } from "../host/ServerLanguage";
import type {
  GitBranchFile,
  GitComparedFile,
  GitFileChangeKind,
  GitFileDiff,
  GitFileStatus,
  GitPushTarget,
  GitStatus,
} from "@hiramake/protocol";
import { collectBytes, collectOutput, type CommandOutput } from "../host/collectOutput";
import { withDirectories } from "./fileSearch";

const MAX_DIFF_BYTES = 256 * 1024;
export const MAX_STATUS_FILES = 500;
/** The changed lines that a comparison of many files has patches for, of one file and of all of them. */
const MAX_FILE_PATCH_LINES = 3000;
const MAX_PATCH_LINES = 20_000;
/** What the reflog says of a step to a commit that was there already, in place of one that made it. */
const ONLY_MOVED =
  /^(reset|checkout|Branch): |^(merge|pull)\b.*: Fast-forward$|^(rebase|pull)\b.* \((start|finish|abort)\): /;

/** Files that git mostly ignores, but that the user edits, in any folder: `.env`, `.env.local`, `.dev.vars`. */
const ENV_FILE = /(^|\/)\.(env|dev\.vars)(\.[^/]*)?$/;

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

/** Parses `git diff --raw --numstat -z` output, which tells how each file changed, and then the lines of each. */
export function parseChangesZ(stdout: string): ReadonlyArray<GitBranchFile> {
  const files: Array<{ path: string; origPath: string | null; kind: GitFileChangeKind }> = [];
  const tokens = stdout.split("\0");
  let i = 0;
  while (tokens[i]?.startsWith(":")) {
    // `:<mode> <mode> <object> <object> <status>`
    const kind = mapChangeChar(tokens[i++]!.split(" ")[4]?.[0] ?? "") ?? "modified";
    // Renames/copies emit `R<score>\0<origPath>\0<newPath>\0`.
    const origPath = kind === "renamed" || kind === "copied" ? (tokens[i++] ?? null) : null;
    const path = tokens[i++];
    if (path !== undefined && path !== "") files.push({ path, origPath, kind });
  }
  const stats = parseNumstatZ(tokens.slice(i).join("\0"));
  return files.map((file) => {
    const { additions = null, deletions = null, binary = false } = stats.get(file.path) ?? {};
    return { ...file, additions, deletions, binary };
  });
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

/** The patches of the files in `git diff --patch` output. The lines of a file never begin as the next one does. */
export const splitPatches = (stdout: string): ReadonlyArray<string> =>
  stdout === ""
    ? []
    : stdout.split("\ndiff --git ").map((patch, i, all) => {
        const text = i === 0 ? patch : `diff --git ${patch}`;
        return i === all.length - 1 ? text : `${text}\n`;
      });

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

/** A commit, and what it was made from: its parent or, for a merge, what git alone makes of its parents. */
interface CommitMade {
  readonly oid: string;
  readonly from: string;
  readonly subject: string;
  /** When it was committed, as ISO 8601. */
  readonly at: string;
}

/** A file in a tree, as git names it there: its mode and its object. */
export type TreeEntry = string;

/** What macOS has in the place of git: it looks up the one of the chosen developer tools, and starts that. */
const STAND_IN = "/usr/bin/git";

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
    /** Whether anything was ever committed in the worktree at `cwd`, and not only taken in from another branch. */
    hasCommitted(cwd: string): Effect.Effect<boolean, GitError>;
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
     * that were not there are gone. The index and every branch stay as they are, and so do ignored files, but for those
     * in the place of a file that comes back. `keep` gets a checkpoint of what was there before, with these in it, right
     * before anything is touched.
     */
    restoreCheckpoint(
      cwd: string,
      commit: string,
      keep: (before: string) => Effect.Effect<void, GitError>,
    ): Effect.Effect<void, GitError>;
    /**
     * Changes files of `cwd`'s working tree. `change` gets the tree of all that is there now, and gives each file that is
     * to be another, or undefined for one that is to be gone. Nothing of these files is staged any more then. `keep` gets
     * a checkpoint of what was there before, right before anything is touched. Fails, with nothing touched, where
     * another file would have to go for one of them, ignored ones too. Gives that checkpoint, and the tree of what is
     * there now.
     */
    changeFiles<E>(
      cwd: string,
      options: {
        readonly change: (tree: string) => Effect.Effect<ReadonlyMap<string, TreeEntry | undefined>, E>;
        readonly keep: (before: string) => Effect.Effect<void, GitError>;
      },
    ): Effect.Effect<{ readonly before: string; readonly after: string }, GitError | E>;
    /** The files of `cwd` with conflicts that are not resolved. */
    conflictedFiles(cwd: string): Effect.Effect<ReadonlySet<string>, GitError>;
    /** The content of the blob `oid`. */
    readBlob(cwd: string, oid: string): Effect.Effect<Uint8Array, GitError>;
    /** Keeps the content as a blob, and gives its name. */
    writeBlob(cwd: string, content: Uint8Array): Effect.Effect<string, GitError>;
    /** `ours` with what `theirs` changed in `base`, or undefined where both changed the same lines. */
    mergeContents(input: {
      readonly ours: Uint8Array;
      readonly base: Uint8Array;
      readonly theirs: Uint8Array;
    }): Effect.Effect<Uint8Array | undefined, GitError>;
    /** Has `ref` name `commit`, which git then keeps. */
    setRef(cwd: string, ref: string, commit: string): Effect.Effect<void, GitError>;
    /** The commit that `ref` names, or undefined without such a ref. */
    resolveRef(cwd: string, ref: string): Effect.Effect<string | undefined, GitError>;
    /** The refs below `prefix`, the one with the newest commit first. */
    listRefs(cwd: string, prefix: string): Effect.Effect<ReadonlyArray<string>, GitError>;
    deleteRefs(cwd: string, refs: ReadonlyArray<string>): Effect.Effect<void, GitError>;
    /** Files that differ between the commits `from` and `to`. */
    changesBetween(cwd: string, from: string, to: string): Effect.Effect<ReadonlyArray<GitBranchFile>, GitError>;
    /**
     * The files that differ between the commits or trees `from` and `to`, with their patches, or only those of `files`. A
     * file among many whose patch is large has none, and one that is compared alone always has.
     */
    compare(input: {
      readonly cwd: string;
      readonly from: string;
      readonly to: string;
      readonly files?: ReadonlyArray<Pick<GitBranchFile, "path" | "origPath">> | undefined;
    }): Effect.Effect<{ readonly files: ReadonlyArray<GitComparedFile>; readonly totalFiles: number }, GitError>;
    /**
     * The commits of `cwd`'s HEAD that are neither in the branch `without.branch`, here or on a remote, nor in any of
     * the remote `without.remote`, the newest first.
     */
    commits(
      cwd: string,
      without: { readonly branch?: string | undefined; readonly remote?: string | undefined },
      limit: number,
    ): Effect.Effect<ReadonlyArray<CommitMade>, GitError>;
    /** The tree of what is in `cwd`'s working tree now, untracked files included and ignored ones not. */
    workingTree(cwd: string): Effect.Effect<string, GitError>;
    /** The tree without a file. */
    emptyTree(cwd: string): Effect.Effect<string, GitError>;
    /** The tree that `name` stands for, or undefined if there is no such thing. */
    resolveTree(cwd: string, name: string): Effect.Effect<string | undefined, GitError>;
    /** The trees of the commits that the refs below `prefix` name. */
    refTrees(cwd: string, prefix: string): Effect.Effect<ReadonlyMap<string, string>, GitError>;
    /** The files of `tree` by their paths, or those of `paths` that it has. With `folders`, its folders too. */
    treeEntries(
      cwd: string,
      tree: string,
      options?: { readonly paths?: ReadonlyArray<string>; readonly folders?: boolean },
    ): Effect.Effect<ReadonlyMap<string, TreeEntry>, GitError>;
    /** The tree of these files, none of which may be where another has a folder. */
    makeTree(cwd: string, files: ReadonlyMap<string, TreeEntry>): Effect.Effect<string, GitError>;
    /** The content of `file` in the commit or tree `at`, or undefined where it has no such file. */
    fileAt(cwd: string, at: string, file: string): Effect.Effect<string | undefined, GitError>;
    /** How `file` of the working tree differs from the commit `since`, or from nothing if it is `untracked`. */
    diff(input: {
      readonly cwd: string;
      readonly file: string;
      /** A renamed file's earlier path. */
      readonly origPath?: string | undefined;
      readonly scope: "untracked" | { readonly since: string };
    }): Effect.Effect<Omit<GitFileDiff, "scope">, GitError>;
    /**
     * The `files` in `cwd`'s working tree, tracked or not, and what is `ignored`. Ignored `.env` and `.dev.vars` are among
     * the files. An ignored folder has a slash at its end, as has an untracked repository among the files.
     */
    listFiles(
      cwd: string,
    ): Effect.Effect<{ readonly files: ReadonlyArray<string>; readonly ignored: ReadonlyArray<string> }, GitError>;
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

      /**
       * The git on the PATH, or the one that the stand-in would start. Finding that takes the stand-in longer than most of
       * what git is asked here, and it does so each time.
       */
      const executable = yield* Effect.cached(
        Effect.gen(function* () {
          if (process.platform !== "darwin" || Bun.which("git", { PATH: process.env.PATH ?? "" }) !== STAND_IN) {
            return "git";
          }
          const { exitCode, stdout } = yield* collectOutput(
            spawner,
            ChildProcess.make("/usr/bin/xcrun", ["--find", "git"]),
          );
          return (exitCode === 0 && stdout.trim()) || "git";
        }).pipe(Effect.orElseSucceed(() => "git")),
      );

      const runGit = Effect.fnUntraced(function* (args: ReadonlyArray<string>, options: ChildProcess.CommandOptions) {
        const start = (git: string) =>
          collectOutput(spawner, ChildProcess.make(git, [...args], { ...options, extendEnv: true }));
        return yield* start(yield* executable).pipe(
          // The developer tools were moved or removed since.
          Effect.catchReason("PlatformError", "NotFound", () => start("git")),
          Effect.mapError((cause) => new GitError({ message: `git ${args.join(" ")}: ${String(cause)}` })),
        );
      });

      /** What git writes, as it is. Any exit but 0 is a failure. */
      const contentFrom = Effect.fnUntraced(function* (
        args: ReadonlyArray<string>,
        options: ChildProcess.CommandOptions,
      ) {
        const command = ChildProcess.make(yield* executable, [...args], { ...options, extendEnv: true });
        const { exitCode, stdout, stderr } = yield* collectBytes(spawner, command).pipe(
          Effect.mapError((cause) => new GitError({ message: `git ${args.join(" ")}: ${String(cause)}` })),
        );
        if (exitCode === 0) return stdout;
        return yield* new GitError({ message: stderr.trim() || `git ${args.join(" ")}: exit code ${exitCode}` });
      });

      const run = Effect.fn("Git.run")((cwd: string, args: ReadonlyArray<string>, options?: GitRunOptions) =>
        runGit(args, {
          cwd,
          env: {
            ...(options?.readOnly === true ? { GIT_OPTIONAL_LOCKS: "0" } : {}),
            ...(options?.prompt !== undefined ? promptEnv[options.prompt] : {}),
            ...(options?.index !== undefined ? { GIT_INDEX_FILE: options.index } : {}),
          },
        }),
      );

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

      const resolveRef = (cwd: string, ref: string) =>
        run(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { readOnly: true }).pipe(
          Effect.map((r) => (r.exitCode === 0 ? r.stdout.trim() : undefined)),
        );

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

      const hasCommitted = (cwd: string) =>
        Effect.map(readChecked(cwd, ["reflog", "--format=%gs", "HEAD"]), (stdout) =>
          stdout.split("\n").some((step) => step !== "" && !ONLY_MOVED.test(step)),
        );

      const numstat = (cwd: string, flags: ReadonlyArray<string>) =>
        Effect.map(
          readChecked(cwd, ["-c", "core.quotepath=false", "diff", "--numstat", "-z", "--no-ext-diff", ...flags]),
          parseNumstatZ,
        );

      /** The tracked files that differ between the commits, or between the only one and the working tree, or those of `paths`. */
      const trackedChanges = (cwd: string, commits: ReadonlyArray<string>, paths: ReadonlyArray<string> = []) =>
        Effect.map(
          readChecked(cwd, [
            "--literal-pathspecs",
            "-c",
            "core.quotepath=false",
            "diff",
            "--raw",
            "--numstat",
            "-z",
            "--no-ext-diff",
            "-M",
            "--end-of-options",
            ...commits,
            "--",
            ...paths,
          ]),
          parseChangesZ,
        );

      const untrackedChange = (path: string): GitBranchFile => ({
        path,
        origPath: null,
        kind: "untracked",
        additions: null,
        deletions: null,
        binary: false,
      });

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

      // `--quiet` avoids writing objects and exits on the first conflict (Git 2.49+).
      let quietMergeTree = true;

      /** Whether merging two commits conflicts. Commits never change, so neither does whether their merge conflicts. */
      const mergeConflicts = yield* Cache.makeWith(
        Effect.fnUntraced(function* ({
          cwd,
          first,
          second,
        }: {
          readonly cwd: string;
          readonly first: string;
          readonly second: string;
        }) {
          const opts = { readOnly: true, prompt: "nobody" } as const;
          if (quietMergeTree) {
            const quiet = yield* run(cwd, ["merge-tree", "--write-tree", "--quiet", first, second], opts);
            if (quiet.exitCode === 0) return false;
            if (quiet.exitCode === 1) return true;
            if (quiet.exitCode !== 129) return undefined;
            quietMergeTree = false;
          }
          const r = yield* run(
            cwd,
            ["merge-tree", "--write-tree", "--no-messages", "--name-only", first, second],
            opts,
          );
          if (r.exitCode === 0) return false;
          const tree = r.stdout.split("\n", 1)[0] ?? "";
          // Exit code 1 without a tree is another failure, such as a commit that is gone.
          return r.exitCode === 1 && /^[0-9a-f]{40,64}$/.test(tree) ? true : undefined;
        }),
        {
          capacity: 1000,
          timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value !== undefined ? Duration.infinity : Duration.zero),
        },
      );

      const conflictsWith = Effect.fnUntraced(function* (
        cwd: string,
        headOid: string,
        base: {
          readonly branch: string;
          readonly ahead: number;
          readonly localAhead: number;
          readonly behind: number;
        },
        remote: string | undefined,
      ) {
        let localOid: string | undefined;
        if (base.localAhead > 0 && base.behind > 0) {
          localOid = yield* resolveRef(cwd, `refs/heads/${base.branch}`);
          if (localOid !== undefined && (yield* Cache.get(mergeConflicts, { cwd, first: localOid, second: headOid }))) {
            return true;
          }
        }
        if (remote === undefined || base.ahead === 0) return false;
        const remoteOid = yield* resolveRef(cwd, `refs/remotes/${remote}/${base.branch}`);
        if (remoteOid === undefined || remoteOid === localOid || remoteOid === headOid) return false;
        const isAncestor = yield* run(cwd, ["merge-base", "--is-ancestor", remoteOid, headOid], { readOnly: true });
        if (isAncestor.exitCode === 0) return false;
        return (yield* Cache.get(mergeConflicts, { cwd, first: remoteOid, second: headOid })) ?? false;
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
        const headOid = parsed.headOid;
        const baseRef =
          baseCandidate !== undefined && baseCandidate !== "" && baseCandidate !== parsed.branch && headOid !== null
            ? baseCandidate
            : undefined;

        const [unstagedStats, stagedStats, base, push] = yield* Effect.all(
          [
            hasUnstagedTracked ? numstat(cwd, []) : Effect.succeed(new Map<string, GitNumstatEntry>()),
            hasStaged ? numstat(cwd, ["--cached"]) : Effect.succeed(new Map<string, GitNumstatEntry>()),
            baseRef !== undefined && headOid !== null
              ? run(cwd, ["rev-list", "--left-right", "--count", `refs/heads/${baseRef}...HEAD`, "--"], {
                  readOnly: true,
                }).pipe(
                  Effect.flatMap((r) => {
                    if (r.exitCode !== 0) return Effect.succeed(null);
                    const [behind = 0, localAhead = 0] = r.stdout.trim().split("\t").map(Number);
                    return Effect.map(localAhead === 0 ? Effect.succeed(0) : ownCommits(cwd, baseRef), (ahead) => ({
                      branch: baseRef,
                      ahead,
                      localAhead,
                      behind,
                    }));
                  }),
                )
              : Effect.succeed(null),
            parsed.branch !== null && headOid !== null ? pushTarget(cwd, parsed.branch) : Effect.succeed(null),
          ],
          { concurrency: "unbounded" },
        );

        const conflictsWithBase =
          base !== null && headOid !== null ? yield* conflictsWith(cwd, headOid, base, push?.remote) : false;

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
          conflictsWithBase,
          push,
          files,
          totalFiles,
          filesTruncated,
        } satisfies GitStatus;
      });

      const patchFlags = [
        "-M",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--src-prefix=a/",
        "--dst-prefix=b/",
      ] as const;

      const compare = Effect.fn("Git.compare")(function* (input: {
        readonly cwd: string;
        readonly from: string;
        readonly to: string;
        readonly files?: ReadonlyArray<Pick<GitBranchFile, "path" | "origPath">> | undefined;
      }) {
        const { cwd, from, to } = input;
        const pathsOf = (files: ReadonlyArray<Pick<GitBranchFile, "path" | "origPath">>) =>
          files.flatMap(({ path, origPath }) => (origPath === null ? [path] : [origPath, path]));
        if (input.files?.length === 0) return { files: [], totalFiles: 0 };
        const all = yield* trackedChanges(cwd, [from, to], input.files && pathsOf(input.files));
        const files = all.slice(0, MAX_STATUS_FILES);
        let left = MAX_PATCH_LINES;
        const withPatch = files.filter((file) => {
          if (file.binary) return false;
          const lines = (file.additions ?? 0) + (file.deletions ?? 0);
          if (input.files?.length !== 1 && (lines > MAX_FILE_PATCH_LINES || lines > left)) return false;
          left -= lines;
          return true;
        });
        const stdout =
          withPatch.length === 0
            ? ""
            : yield* readChecked(cwd, [
                // Else `app/[id]/page.ts` is a pattern, which also stands for other files.
                "--literal-pathspecs",
                "-c",
                "core.quotepath=false",
                "diff",
                ...patchFlags,
                "--end-of-options",
                from,
                to,
                "--",
                ...(withPatch.length === all.length && input.files === undefined ? [] : pathsOf(withPatch)),
              ]);
        // They come in the order of the files. Of one that became a link, there is a patch for each of the two.
        const patches = splitPatches(stdout);
        const isWhole =
          patches.length === withPatch.reduce((sum, { kind }) => sum + (kind === "typechange" ? 2 : 1), 0);
        let next = 0;
        const patchOf = new Map(
          withPatch.map((file) => {
            const start = next;
            next += file.kind === "typechange" ? 2 : 1;
            return [file, patches.slice(start, next).join("")];
          }),
        );
        return {
          files: files.map((file): GitComparedFile => {
            if (file.binary) return { ...file, patch: "", truncated: false };
            const patch = isWhole ? patchOf.get(file) : undefined;
            if (patch === undefined) return { ...file, patch: null, truncated: false };
            const { text, truncated } = decodeTruncated(Buffer.from(patch, "utf8"), MAX_DIFF_BYTES);
            return { ...file, patch: text, truncated };
          }),
          totalFiles: all.length,
        };
      });

      const commits = Effect.fn("Git.commits")(function* (
        cwd: string,
        without: { readonly branch?: string | undefined; readonly remote?: string | undefined },
        limit: number,
      ) {
        const left = [
          ...(without.branch === undefined
            ? []
            : [`refs/heads/${without.branch}`, ...(yield* remoteRefsOf(cwd, without.branch))]),
          ...(without.remote === undefined ? [] : [`--remotes=${without.remote}`]),
        ];
        const stdout = yield* readChecked(cwd, [
          "log",
          "-z",
          "--no-show-signature",
          "--format=%H%x00%P%x00%cI%x00%s",
          `--max-count=${limit}`,
          "HEAD",
          ...(left.length === 0 ? [] : ["--not", ...left]),
          "--",
        ]);
        const fields = stdout.split("\0");
        const made = Array.from({ length: Math.floor(fields.length / 4) }, (_, i) => fields.slice(i * 4, i * 4 + 4));
        return yield* Effect.forEach(
          made,
          ([oid = "", parents = "", at = "", subject = ""]) =>
            Effect.map(madeFrom(cwd, parents.split(" ").filter(Boolean)), (from): CommitMade => ({
              oid,
              from,
              subject,
              at,
            })),
          { concurrency: 4 },
        );
      });

      /** What a commit with these parents was made from. What a merge brings is not its own, but how it settled conflicts is. */
      const madeFrom = Effect.fnUntraced(function* (cwd: string, parents: ReadonlyArray<string>) {
        const [first, second] = parents;
        if (first === undefined) return yield* emptyTree(cwd);
        if (second === undefined || parents.length > 2) return first;
        return (yield* Cache.get(merges, { cwd, first, second })) ?? first;
      });

      /** The tree that merging two commits gives by itself. Nothing holds on to it, so it is made again before git drops it. */
      const merges = yield* Cache.makeWith(
        ({ cwd, first, second }: { readonly cwd: string; readonly first: string; readonly second: string }) =>
          run(cwd, ["merge-tree", "--write-tree", "--no-messages", "--name-only", first, second], {
            readOnly: true,
          }).pipe(Effect.map(({ stdout }) => /^[0-9a-f]{40,64}$/.exec(stdout.split("\n", 1)[0] ?? "")?.[0])),
        {
          capacity: 1000,
          timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value !== undefined ? Duration.days(1) : Duration.zero),
        },
      );

      // Git knows it without having it, so it is never dropped.
      const emptyTrees = yield* Cache.makeWith(
        (cwd: string) =>
          runGit(["mktree"], { cwd, stdin: Stream.empty }).pipe(
            Effect.tap(check(["mktree"])),
            Effect.map(({ stdout }) => stdout.trim()),
          ),
        { capacity: 1000, timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero) },
      );
      const emptyTree = (cwd: string) => Cache.get(emptyTrees, cwd);

      const resolveTree = (cwd: string, name: string) =>
        run(cwd, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${name}^{tree}`], { readOnly: true }).pipe(
          Effect.map((r) => (r.exitCode === 0 ? r.stdout.trim() : undefined)),
        );

      const refTrees = (cwd: string, prefix: string) =>
        Effect.map(
          readChecked(cwd, ["for-each-ref", "--format=%(refname) %(tree)", prefix]),
          (stdout) =>
            new Map(
              stdout.split("\n").flatMap((line) => {
                const [ref = "", tree = ""] = line.split(" ");
                return tree === "" ? [] : [[ref, tree] as const];
              }),
            ),
        );

      const treeEntries = Effect.fn("Git.treeEntries")(function* (
        cwd: string,
        tree: string,
        { paths, folders = false }: { readonly paths?: ReadonlyArray<string>; readonly folders?: boolean } = {},
      ) {
        if (paths?.length === 0) return new Map<string, TreeEntry>();
        // `<mode> <type> <object>\t<path>`
        const stdout = yield* readChecked(cwd, [
          "--literal-pathspecs",
          "ls-tree",
          "-r",
          ...(folders ? ["-t"] : []),
          "-z",
          "--full-tree",
          // After this a path is not taken for an option either, and "--" would be taken for a path.
          "--end-of-options",
          tree,
          ...(paths ?? []),
        ]);
        return new Map(
          stdout.split("\0").flatMap((line) => {
            const [entry, path] = [line.slice(0, line.indexOf("\t")), line.slice(line.indexOf("\t") + 1)];
            const [mode = "", , oid = ""] = entry.split(" ");
            return oid === "" ? [] : [[path, `${mode} ${oid}`] as const];
          }),
        );
      });

      const makeTree = Effect.fn("Git.makeTree")(function* (cwd: string, files: ReadonlyMap<string, TreeEntry>) {
        const directory = yield* fs
          .makeTempDirectoryScoped({ prefix: "hiramake-index-" })
          .pipe(Effect.mapError((err) => new GitError({ message: err.message })));
        const env = { GIT_INDEX_FILE: path.join(directory, "index") };
        const write = Effect.fnUntraced(function* (args: ReadonlyArray<string>, stdin = "") {
          const result = yield* runGit(args, { cwd, env, stdin: Stream.make(new TextEncoder().encode(stdin)) });
          yield* check(args)(result);
          return result.stdout.trim();
        });
        const lines = Array.from(files, ([file, entry]) => `${entry}\t${file}\0`);
        yield* write(["update-index", "--add", "-z", "--index-info"], lines.join(""));
        return yield* write(["write-tree"]);
      }, Effect.scoped);

      const fileAt = Effect.fn("Git.fileAt")(function* (cwd: string, at: string, file: string) {
        const object = [...(yield* treeEntries(cwd, at, { paths: [file] }))]
          .find(([path]) => path === file)?.[1]
          .split(" ")[1];
        return object === undefined ? undefined : yield* readChecked(cwd, ["cat-file", "blob", object]);
      });

      const diff = Effect.fn("Git.diff")(function* (input: {
        readonly cwd: string;
        readonly file: string;
        readonly origPath?: string | undefined;
        readonly scope: "untracked" | { readonly since: string };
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
                ...patchFlags,
                input.scope.since,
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
        const [tracked, untracked] = yield* Effect.all(
          [trackedChanges(cwd, [commit]), lsFiles(cwd, ["--others", "--exclude-standard"])],
          { concurrency: "unbounded" },
        );
        return [...tracked, ...untracked.map(untrackedChange)];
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
        const tracked = yield* trackedChanges(cwd, [before.commit, now.commit]);
        const known = new Set(before.untracked);
        return [...tracked, ...now.untracked.filter((path) => !known.has(path)).map(untrackedChange)];
      });

      const changesBetween = Effect.fn("Git.changesBetween")((cwd: string, from: string, to: string) =>
        trackedChanges(cwd, [from, to]),
      );

      /** Where git keeps the index of the repository or worktree at `cwd`. Git would say it too, at the cost of a process. */
      const ownIndexOf = (cwd: string) =>
        fs.readFileString(path.join(cwd, ".git")).pipe(
          // It is a folder but in a worktree or submodule, where it names the folder.
          Effect.map((link) => /^gitdir: (.+)/.exec(link)?.[1] ?? ".git"),
          Effect.orElseSucceed(() => ".git"),
          Effect.map((gitDir) => path.join(path.resolve(cwd, gitDir), "index")),
        );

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
        const own = yield* ownIndexOf(cwd);
        // A repository without a commit or anything staged has none yet.
        const ownStat = yield* Effect.option(fs.stat(own));
        if (Option.isSome(ownStat)) {
          yield* fs.copyFile(own, index).pipe(Effect.mapError(failed));
          // Git reads a file again whose last change is from when the index was written, as it may have missed one. With
          // the time of the copy it would take such a file for unchanged.
          const { mtime } = ownStat.value;
          if (Option.isSome(mtime)) {
            yield* fs.utimes(index, mtime.value, mtime.value).pipe(Effect.mapError(failed));
          }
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

      const workingTree = Effect.fn("Git.workingTree")(function* (cwd: string) {
        return yield* withWorkingTreeIndex(cwd, (_, tree) => Effect.succeed(tree));
      });

      const conflictedFiles = Effect.fn("Git.conflictedFiles")((cwd: string) =>
        // `<mode> <object> <stage>\t<path>`, once per side.
        Effect.map(lsFiles(cwd, ["--unmerged"]), (lines) => new Set(lines.map((l) => l.slice(l.indexOf("\t") + 1)))),
      );

      /** What is at `file` on the disk, and not where a link there leads. */
      const kindOnDisk = (file: string) =>
        fs.readLink(file).pipe(
          Effect.as("file" as const),
          Effect.catch(() =>
            Effect.map(fs.stat(file), ({ type }) => (type === "Directory" ? ("folder" as const) : ("file" as const))),
          ),
          Effect.orElseSucceed(() => undefined),
        );

      /** The files that differ between the trees, each with the letter that git has for how. */
      const changedPaths = (cwd: string, from: string, to: string) =>
        // `<status>\0<path>\0`
        Effect.map(readChecked(cwd, ["diff-tree", "-r", "-z", "--no-renames", "--name-status", from, to]), (stdout) => {
          const parts = stdout.split("\0");
          return Array.from(
            { length: Math.floor(parts.length / 2) },
            (_, at) => [parts[2 * at]!, parts[2 * at + 1]!] as const,
          );
        });

      /**
       * The ignored files of `cwd` that would go as these files change: one that is there already, one where a file needs
       * a folder, and those in a folder where a file is to be. Git takes what it ignores for nothing that matters, so it
       * would say nothing. `index` has the working tree.
       */
      const ignoredInTheWay = Effect.fnUntraced(function* (
        cwd: string,
        index: string,
        changed: ReadonlyArray<readonly [status: string, file: string]>,
      ) {
        const kinds = (files: Iterable<string>) =>
          Effect.forEach(
            files,
            (file) => Effect.map(kindOnDisk(path.join(cwd, file)), (kind) => [file, kind] as const),
            {
              concurrency: 16,
            },
          );
        const filesOf = (status: string) => changed.flatMap(([as, file]) => (as === status ? [file] : []));
        const added = filesOf("A");
        const folders = new Set<string>();
        for (const file of added) {
          for (let at = path.dirname(file); at !== "." && !folders.has(at); at = path.dirname(at)) folders.add(at);
        }
        const gone = new Set(filesOf("D"));
        const found = (yield* kinds(folders)).flatMap(([folder, kind]) =>
          kind === "file" && !gone.has(folder) ? [folder] : [],
        );
        // Something is there as well where only the case of its name is another, or a folder that is about to go.
        const taken = (yield* kinds(added)).flatMap(([file, kind]) => (kind === undefined ? [] : [file]));
        for (const some of Arr.chunksOf(taken, 200)) {
          const args = ["--literal-pathspecs", "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--"];
          const ignored = yield* run(cwd, [...args, ...some], { index, readOnly: true });
          yield* check(args)(ignored);
          for (const file of ignored.stdout.split("\0")) if (file !== "") found.push(file);
        }
        return found;
      });

      /** Gives git the lines, each ended with a NUL. */
      const runWithInput = Effect.fnUntraced(function* (
        cwd: string,
        args: ReadonlyArray<string>,
        lines: ReadonlyArray<string>,
        env: Record<string, string> = {},
      ) {
        const stdin = Stream.make(new TextEncoder().encode(lines.map((line) => `${line}\0`).join("")));
        yield* Effect.tap(runGit(args, { cwd, env, stdin }), check(args));
      });

      const restoreCheckpoint = Effect.fn("Git.restoreCheckpoint")(function* (
        cwd: string,
        commit: string,
        keep: (before: string) => Effect.Effect<void, GitError>,
      ) {
        yield* withWorkingTreeIndex(
          cwd,
          Effect.fnUntraced(function* (index, tree) {
            const ignored = yield* ignoredInTheWay(cwd, index, yield* changedPaths(cwd, tree, commit));
            let now = tree;
            if (ignored.length > 0) {
              const args = ["--literal-pathspecs", "add", "--force", "--pathspec-from-file=-", "--pathspec-file-nul"];
              yield* runWithInput(cwd, args, ignored, { GIT_INDEX_FILE: index });
              now = (yield* Effect.tap(run(cwd, ["write-tree"], { index }), check(["write-tree"]))).stdout.trim();
            }
            yield* keep(yield* commitTree(cwd, now));
            // The index is the working tree to the file, so git takes every file from one tree to the other, and leaves
            // alone what both have alike.
            const args = ["read-tree", "-m", "-u", now, `${commit}^{tree}`];
            yield* Effect.tap(run(cwd, args, { index }), check(args));
          }),
        );
      });

      const changeFiles = Effect.fn("Git.changeFiles")(function* <E>(
        cwd: string,
        {
          change,
          keep,
        }: {
          readonly change: (tree: string) => Effect.Effect<ReadonlyMap<string, TreeEntry | undefined>, E>;
          readonly keep: (before: string) => Effect.Effect<void, GitError>;
        },
      ) {
        return yield* withWorkingTreeIndex(
          cwd,
          Effect.fnUntraced(function* (index, tree) {
            const files = yield* change(tree);
            const before = yield* commitTree(cwd, tree);
            if (files.size === 0) return { before, after: tree };
            const next = `${index}-next`;
            yield* fs.copyFile(index, next).pipe(Effect.mapError((err) => new GitError({ message: err.message })));
            // What goes comes first, as a file can be in the place of a folder. A mode of 0 takes one out.
            const gone = Array.from(files).filter(([, entry]) => entry === undefined);
            const there = Array.from(files).filter(([, entry]) => entry !== undefined);
            yield* runWithInput(
              cwd,
              ["update-index", "--add", "-z", "--index-info"],
              [
                ...gone.map(([file]) => `0 ${"0".repeat(tree.length)}\t${file}`),
                ...there.map(([file, entry]) => `${entry}\t${file}`),
              ],
              { GIT_INDEX_FILE: next },
            );
            const written = yield* run(cwd, ["write-tree"], { index: next });
            yield* check(["write-tree"])(written);
            const after = written.stdout.trim();
            const changed = yield* changedPaths(cwd, tree, after);
            // Git also takes a file away for another one that needs its place.
            const inTheWay =
              changed.find(([, file]) => !files.has(file))?.[1] ?? (yield* ignoredInTheWay(cwd, index, changed))[0];
            if (inTheWay !== undefined) {
              return yield* new GitError({ message: serverMessages()("git.fileInTheWay", { file: inTheWay }) });
            }
            const move = (...flags: ReadonlyArray<string>) => {
              const args = ["read-tree", ...flags, "-m", "-u", tree, after];
              return Effect.tap(run(cwd, args, { index }), check(args));
            };
            // It fails for a file that has changed by now, when nothing is off the stage yet.
            yield* move("--dry-run");
            yield* keep(before);
            // Or the next commit would have what is no longer in the files.
            yield* runWithInput(
              cwd,
              ["--literal-pathspecs", "reset", "--quiet", "--pathspec-from-file=-", "--pathspec-file-nul"],
              [...files.keys()],
            );
            yield* move();
            return { before, after };
          }),
        );
      });

      const readBlob = Effect.fn("Git.readBlob")(function* (cwd: string, oid: string) {
        const args = ["cat-file", "blob", oid];
        return yield* contentFrom(args, { cwd, env: { GIT_OPTIONAL_LOCKS: "0" } });
      });

      const writeBlob = Effect.fn("Git.writeBlob")(function* (cwd: string, content: Uint8Array) {
        const args = ["hash-object", "-w", "--stdin"];
        const result = yield* runGit(args, { cwd, stdin: Stream.make(content) });
        yield* check(args)(result);
        return result.stdout.trim();
      });

      const mergeContents = Effect.fn("Git.mergeContents")(function* (input: {
        readonly ours: Uint8Array;
        readonly base: Uint8Array;
        readonly theirs: Uint8Array;
      }) {
        const failed = (err: { readonly message: string }) => new GitError({ message: err.message });
        const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "hiramake-merge-" }).pipe(Effect.mapError(failed));
        for (const side of ["ours", "base", "theirs"] as const) {
          yield* fs.writeFile(path.join(cwd, side), input[side]).pipe(Effect.mapError(failed));
        }
        // It exits with the number of conflicts, and so it does, with 255, for what is no text.
        return yield* contentFrom(["merge-file", "-p", "--quiet", "ours", "base", "theirs"], { cwd }).pipe(
          Effect.orElseSucceed(() => undefined),
        );
      }, Effect.scoped);

      const setRef = (cwd: string, ref: string, commit: string) => runChecked(cwd, ["update-ref", ref, commit]);

      const listRefs = (cwd: string, prefix: string) =>
        Effect.map(
          readChecked(cwd, ["for-each-ref", "--sort=-committerdate", "--format=%(refname)", prefix]),
          (stdout) => stdout.split("\n").filter((ref) => ref !== ""),
        );

      const deleteRefs = Effect.fn("Git.deleteRefs")(function* (cwd: string, refs: ReadonlyArray<string>) {
        if (refs.length === 0) return;
        const args = ["update-ref", "--stdin"];
        const stdin = Stream.make(new TextEncoder().encode(refs.map((ref) => `delete ${ref}\n`).join("")));
        yield* runGit(args, { cwd, stdin }).pipe(Effect.flatMap(check(args)));
      });

      const listFiles = Effect.fn("Git.listFiles")(function* (cwd: string) {
        const [present, deleted, ignored] = yield* Effect.all(
          [
            lsFiles(cwd, ["--cached", "--others", "--exclude-standard"]),
            lsFiles(cwd, ["--deleted"]),
            // `--directory` names an ignored folder, `node_modules/`, without going through what is in it.
            lsFiles(cwd, ["--others", "--ignored", "--exclude-standard", "--directory"]),
          ],
          { concurrency: "unbounded" },
        );
        // A conflicted file is in the index once per side.
        const files = new Set(present);
        for (const file of deleted) files.delete(file);
        const envFiles = ignored.filter((file) => ENV_FILE.test(file));
        for (const file of envFiles) files.add(file);
        // Git also names a folder, `secrets/`, that is not ignored itself but has only ignored files in it.
        const own = new Set(
          withDirectories(envFiles).map(({ path, kind }) => (kind === "directory" ? `${path}/` : path)),
        );
        return { files: [...files], ignored: ignored.filter((file) => !own.has(file)) };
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
        hasCommitted,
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
        changeFiles,
        conflictedFiles,
        readBlob,
        writeBlob,
        mergeContents,
        setRef,
        resolveRef,
        listRefs,
        deleteRefs,
        changesBetween,
        compare,
        commits,
        workingTree,
        emptyTree,
        resolveTree,
        refTrees,
        treeEntries,
        makeTree,
        fileAt,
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
