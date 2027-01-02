import { Context, DateTime, Effect, Layer, Semaphore } from "effect";
import {
  FilesChangedSince,
  GitCommandFailed,
  type GitFileToPutBack,
  type GitSpan,
  normalizeCwd,
  placeAt,
  type ThreadState,
  TurnInProgress,
} from "@hiramake/protocol";
import { serverMessages } from "../host/ServerLanguage";
import { EventStore } from "../store/EventStore";
import { Git, GitError, type TreeEntry } from "./Git";
import { withLinesBack } from "./lineChange";

/** `<worktree or repository>/<checkpoint>`: what the folder was right before something in it was put back. */
export const DISCARDED_REFS = "refs/hiramake/discarded";
/** How many of these are kept of a folder, the newest ones. */
const KEPT_CHECKPOINTS = 20;
/** With more files than that, git is asked for all there are. */
const MAX_ASKED_PATHS = 200;
/** How many files are remembered of a folder, for the agents that have not heard of them. */
const MAX_REMEMBERED = 500;

/** What a tree has for a repository in the repository, whose files are not its own. */
const isRepository = (entry: TreeEntry | undefined): boolean => entry?.startsWith("160000 ") === true;

/** The user threw changes of the file away, or took that back. */
interface Discarding {
  readonly file: string;
  readonly at: string;
  readonly takenBack: boolean;
  /** What the folder was before and after. */
  readonly span: GitSpan;
}

const discardedNote = (discarded: ReadonlyArray<string>, takenBack: ReadonlyArray<string>): string =>
  [
    "<discarded_changes>",
    ...discarded.map((file) => `discarded: ${file}`),
    ...takenBack.map((file) => `taken back: ${file}`),
    "</discarded_changes>",
    "",
    "Since your last turn, the user looked through the changes in hiramake. " +
      [
        ...(discarded.length === 0
          ? []
          : [
              "They threw away all or some of the changes in the files marked as discarded, which are on the disk as the user wants them. Don't make those changes again unless the user asks for it.",
            ]),
        ...(takenBack.length === 0
          ? []
          : ["Of the files marked as taken back, changes that they had thrown away before are there again."]),
        "Read such a file again before you edit it.",
      ].join(" "),
  ].join("\n");

/** Puts files of a worktree back to what they were, where the user throws changes away, and knows which those were. */
export class DiscardedChanges extends Context.Service<
  DiscardedChanges,
  {
    /**
     * Takes what differs between `from` and `to` out of the folder `cwd`, in all files or in those of `files`. What has
     * changed in them since `to` stays, and where that is in the same place nothing is touched. Nothing of the files is
     * staged any more then; commits and branches stay. Gives the folder before and after, so that the same from one to
     * the other takes it back. Not while a turn runs in the folder, nor for a file with conflicts or a repository in the
     * folder, which is left alone where no files are named.
     */
    putBack(
      cwd: string,
      input: GitSpan & { readonly files?: ReadonlyArray<GitFileToPutBack> | undefined },
    ): Effect.Effect<GitSpan, TurnInProgress | FilesChangedSince | GitCommandFailed>;
    /** What the thread's agent is to know of that with its next message. It is forgotten when the server ends. */
    newsFor(thread: Pick<ThreadState, "cwd" | "lastActiveAt">): Effect.Effect<string | undefined>;
  }
>()("hiramake/server/DiscardedChanges") {
  static readonly layer = Layer.effect(
    DiscardedChanges,
    Effect.gen(function* () {
      const store = yield* EventStore;
      const git = yield* Git;
      const lock = yield* Semaphore.make(1);
      const remembered = new Map<string, ReadonlyArray<Discarding>>();

      const entriesOf = (cwd: string, tree: string, paths: ReadonlyArray<string>) =>
        git.treeEntries(cwd, tree, paths.length > MAX_ASKED_PATHS ? {} : { paths });

      const contentOf = (cwd: string, entry: TreeEntry) => git.readBlob(cwd, entry.split(" ")[1]!);

      /** `current` with what makes `wanted` of `seen`, or undefined where it is another in the same place. */
      const merged = Effect.fnUntraced(function* (
        cwd: string,
        current: TreeEntry | undefined,
        seen: TreeEntry | undefined,
        wanted: TreeEntry | undefined,
      ) {
        const sides = [current, seen, wanted].flatMap((entry) => (entry?.startsWith("100") === true ? [entry] : []));
        const [ours, base, theirs] = sides;
        if (ours === undefined || base === undefined || theirs === undefined) return undefined;
        const [mode, seenMode, wantedMode] = sides.map((entry) => entry.split(" ")[0]!);
        const content = yield* git.mergeContents({
          ours: yield* contentOf(cwd, ours),
          base: yield* contentOf(cwd, base),
          theirs: yield* contentOf(cwd, theirs),
        });
        if (content === undefined) return undefined;
        return `${mode === seenMode ? wantedMode : mode} ${yield* git.writeBlob(cwd, content)}`;
      });

      /** What the files are to be, by their paths, as far as they are what they were at `to`. */
      const wantedFiles = Effect.fnUntraced(function* (
        cwd: string,
        files: ReadonlyArray<GitFileToPutBack>,
        past: ReadonlyMap<string, TreeEntry>,
        seen: ReadonlyMap<string, TreeEntry>,
      ) {
        const wanted = new Map<string, TreeEntry | undefined>();
        const failed: Array<string> = [];
        for (const { path, origPath, lines } of files) {
          if (lines === null) {
            wanted.set(path, past.get(path));
            if (origPath !== null) wanted.set(origPath, past.get(origPath));
            continue;
          }
          const before = past.get(origPath ?? path);
          const now = wanted.get(path) ?? seen.get(path);
          const content =
            before === undefined || now === undefined
              ? undefined
              : withLinesBack(yield* contentOf(cwd, now), yield* contentOf(cwd, before), lines);
          if (now === undefined || content === undefined) failed.push(path);
          else wanted.set(path, `${now.split(" ")[0]} ${yield* git.writeBlob(cwd, content)}`);
        }
        return { wanted, failed };
      });

      const remember = (cwd: string, files: ReadonlyArray<string>, span: GitSpan, takenBack: boolean) =>
        Effect.map(DateTime.now, (now) => {
          const at = DateTime.formatIso(now);
          const all = [...(remembered.get(cwd) ?? []), ...files.map((file) => ({ file, at, takenBack, span }))];
          remembered.set(cwd, all.slice(-MAX_REMEMBERED));
        });

      const failIfAtWork = Effect.fnUntraced(function* (cwd: string) {
        const { threads } = yield* store.workspace;
        const working = [...threads.values()].find(
          (thread) => thread.activeTurnId !== null && normalizeCwd(thread.cwd) === cwd,
        );
        if (working !== undefined) return yield* new TurnInProgress({ threadId: working.threadId });
      });

      const pathsOf = ({ path, origPath }: GitFileToPutBack) => (origPath === null ? [path] : [origPath, path]);

      const putBack = Effect.fn("DiscardedChanges.putBack")(
        function* (
          cwd: string,
          { from, to, files }: GitSpan & { readonly files?: ReadonlyArray<GitFileToPutBack> | undefined },
        ) {
          yield* failIfAtWork(cwd);
          const asked =
            files ??
            (yield* git.changesBetween(cwd, from, to)).map(({ path, origPath, kind }) => ({
              path,
              // What is a copy of another file leaves that one alone.
              origPath: kind === "renamed" ? origPath : null,
              lines: null,
            }));
          const paths = asked.flatMap(pathsOf);
          const conflicted = yield* git.conflictedFiles(cwd);
          const conflict = paths.find((file) => conflicted.has(file));
          if (conflict !== undefined) {
            return yield* new GitError({ message: serverMessages()("git.fileConflicted", { file: conflict }) });
          }
          const [past, seen] = yield* Effect.all([entriesOf(cwd, from, paths), entriesOf(cwd, to, paths)], {
            concurrency: 2,
          });
          const meant = asked.filter(
            (file) => !pathsOf(file).some((path) => isRepository(past.get(path)) || isRepository(seen.get(path))),
          );
          if (meant.length < asked.length && (files !== undefined || meant.length === 0)) {
            const { path } = asked.find((file) => !meant.includes(file))!;
            return yield* new GitError({ message: serverMessages()("git.innerRepository", { file: path }) });
          }
          const { wanted, failed } = yield* wantedFiles(cwd, meant, past, seen);
          const place = placeAt(yield* store.workspace, cwd);
          const refs = `${DISCARDED_REFS}/${place?.worktree?.worktreeId ?? place?.repository.repositoryId ?? "none"}/`;
          const { before, after } = yield* git.changeFiles(cwd, {
            change: Effect.fnUntraced(function* (tree) {
              const current = yield* entriesOf(cwd, tree, paths);
              const next = new Map<string, TreeEntry | undefined>();
              const moved = [...failed];
              for (const [path, entry] of wanted) {
                const now = current.get(path);
                if (now === entry) continue;
                const settled = now === seen.get(path) ? entry : yield* merged(cwd, now, seen.get(path), entry);
                if (settled === undefined && now !== seen.get(path)) moved.push(path);
                else next.set(path, settled);
              }
              if (moved.length > 0) return yield* new FilesChangedSince({ path: cwd, files: moved });
              // One may have begun while the folder was read, which takes a while where it is large.
              yield* failIfAtWork(cwd);
              return next;
            }),
            keep: Effect.fnUntraced(function* (commit) {
              yield* git.setRef(cwd, `${refs}${commit}`, commit);
              yield* git.deleteRefs(cwd, (yield* git.listRefs(cwd, refs)).slice(KEPT_CHECKPOINTS));
            }),
          });
          const isTakenBack = (remembered.get(cwd) ?? []).some(({ span }) => span.from === from && span.to === to);
          const span = { from: before, to: after } satisfies GitSpan;
          yield* remember(
            cwd,
            meant.map(({ path }) => path),
            span,
            isTakenBack,
          );
          return span;
        },
        (effect, cwd) =>
          Effect.catchTag(effect, "GitError", ({ message }) => new GitCommandFailed({ path: cwd, message })),
        // Whoever asked for it may leave, but half of the files must not stay as they were.
        Effect.uninterruptible,
        lock.withPermits(1),
      );

      const newsFor = ({ cwd, lastActiveAt }: Pick<ThreadState, "cwd" | "lastActiveAt">) =>
        Effect.sync(() => {
          const counts = new Map<string, number>();
          for (const { file, at, takenBack } of remembered.get(normalizeCwd(cwd)) ?? []) {
            if (at > lastActiveAt) counts.set(file, (counts.get(file) ?? 0) + (takenBack ? -1 : 1));
          }
          const filesWith = (is: (count: number) => boolean) =>
            Array.from(counts).flatMap(([file, count]) => (is(count) ? [file] : []));
          const discarded = filesWith((count) => count > 0);
          const takenBack = filesWith((count) => count < 0);
          return discarded.length + takenBack.length === 0 ? undefined : discardedNote(discarded, takenBack);
        });

      return DiscardedChanges.of({ putBack, newsFor });
    }),
  );
}
