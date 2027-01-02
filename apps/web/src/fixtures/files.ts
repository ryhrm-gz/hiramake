/**
 * A worktree's files and their content, and fake query Layers that answer from them.
 */
import { Duration, Effect, Layer } from "effect";
import type { FileEntry } from "@hiramake/protocol";
import { CommandError } from "../services/Commands";
import { WorktreeFileContent, WorktreeFileImageUrl, WorktreeFileList, WorktreeFolder } from "../services/FileQueries";
import { gitFailureLayer, gitLayer, gitLoadingLayer, makeGitStatus, modifiedFile, untrackedFile } from "./git";
import { FIXTURE_CWD } from "./workspace";

const gitTs = `import { Effect, Schema } from "effect"
import { ChildProcess } from "effect/process"

export const MAX_DIFF_BYTES = 256 * 1024

/** A failed run of the \`git\` CLI. */
export class GitError extends Schema.TaggedError<GitError>()("GitError", {
  message: Schema.String,
}) {}

// Reads must not wait for a lock another git holds.
const readOnlyEnv = { GIT_OPTIONAL_LOCKS: "0" }

export const currentBranch = Effect.fn("Git.currentBranch")(function*(cwd: string) {
  const args = ["symbolic-ref", "--short", "-q", "HEAD"]
  const result = yield* run(ChildProcess.make("git", args, { cwd, env: readOnlyEnv }))
  if (result.exitCode !== 0) {
    return yield* new GitError({ message: \`git \${args.join(" ")}: \${result.stderr}\` })
  }
  return result.stdout.trim() === "" ? undefined : result.stdout.trim()
})
`;

const gitTsLines = gitTs.split("\n");
const unchanged = (from: number, to: number) => gitTsLines.slice(from - 1, to).map((line) => ` ${line}`);
const added = (from: number, to: number) => gitTsLines.slice(from - 1, to).map((line) => `+${line}`);

/** A change of `gitTs` with lines that are new, others in place of old ones, and one that is gone. */
const gitTsPatch = [
  "diff --git a/apps/server/src/Git.ts b/apps/server/src/Git.ts",
  "--- a/apps/server/src/Git.ts",
  "+++ b/apps/server/src/Git.ts",
  "@@ -1,19 +1,21 @@",
  ...unchanged(1, 3),
  "-export const MAX_DIFF_BYTES = 128 * 1024",
  ...added(4, 4),
  ...unchanged(5, 10),
  ...added(11, 13),
  ...unchanged(14, 15),
  '-  const result = yield* run(ChildProcess.make("git", args, { cwd }))',
  ...added(16, 16),
  ...unchanged(17, 19),
  "-  // Nothing is checked out.",
  ...unchanged(20, 21),
  "",
].join("\n");

const packageJson = `{
  "name": "hiramake",
  "private": true,
  "type": "module",
  "workspaces": ["apps/*", "packages/*"],
  "scripts": {
    "dev": "bun run --filter '@hiramake/server' --filter '@hiramake/desktop' dev",
    "test": "bun test"
  },
  "devDependencies": {
    "effect": "4.2.1",
    "typescript": "7.0.2"
  }
}
`;

const readmeMd = `<p align="center"> <img src="apps/desktop/assets/icon.png" alt="hiramake" width="120" height="120" /> </p>
<h1 align="center">hiramake</h1>
<p align="center"> A macOS menu bar app for running coding agents in Git worktrees. </p>
<p align="center"> English | <a href="AGENTS.md">AGENTS</a> </p>

## Details

<details>
<summary>Shortcuts</summary>

Press <kbd>⌘</kbd>+<kbd>K</kbd> to search.

</details>
`;

const agentsMd = `# hiramake

サーバー・クライアント・UI をひとつのワークスペースで管理するリポジトリ。

- 書き方は \`bun lint\` と **\`bun fmt\`** でそろえる。
- ガイドは https://effect.website を見る。
- git の操作は [\`Git.ts\`](apps/server/src/Git.ts) にあり、ブランチは \`Git.ts:14-21\` で読む。
`;

const skillMd = `---
name: effect-ui
description: Guide for writing Effect UI components and queries.
tags:
  - effect
  - ui
metadata:
  homepage: https://effect.website
---

# Effect UI

\`effect/ui\` のガイドとソースを参照する。
`;

const logoSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120" viewBox="0 0 160 120">
  <rect x="24" y="24" width="72" height="72" rx="16" fill="#3aa99f"/>
  <circle cx="108" cy="60" r="28" fill="#d0a215"/>
</svg>
`;

const sampleFileContents: Readonly<Record<string, string>> = {
  ".agents/skills/effect-ui/SKILL.md": skillMd,
  ".gitignore": "node_modules\ndist\n",
  "AGENTS.md": agentsMd,
  "README.md": readmeMd,
  "apps/desktop/assets/icon.icns": "",
  "apps/desktop/assets/icon.png": "",
  "apps/desktop/assets/logo.svg": logoSvg,
  "apps/desktop/src/renderer/components/app/App.ts": gitTs,
  "apps/desktop/src/renderer/components/app/a-component-with-quite-a-long-file-name.cases.ts": gitTs,
  "apps/desktop/src/renderer/styles/theme.css":
    "@theme {\n  --color-bg: light-dark(#fffcf0, #100f0f);\n  --text-sm: 13px;\n}\n",
  "apps/server/package.json": packageJson,
  "apps/server/src/Git.ts": gitTs,
  "bun.lock": '{\n  "lockfileVersion": 1\n}\n',
  "mise.toml": '[tools]\nbun = "1.4.5"\n',
  "package.json": packageJson,
  "packages/protocol/src/empty.ts": "",
};

/** What git leaves out of the sample files, and what is in the folders among it. */
const sampleOutside: Readonly<Record<string, ReadonlyArray<FileEntry>>> = {
  "apps/server/dist/": [
    { path: "apps/server/dist/chunks", kind: "directory" },
    { path: "apps/server/dist/main.js", kind: "file" },
  ],
  "debug.log": [],
  "node_modules/": [
    { path: "node_modules/effect", kind: "directory" },
    { path: "node_modules/typescript", kind: "directory" },
    { path: "node_modules/.package-lock.json", kind: "file" },
  ],
};

/** A circle and a square on a transparent ground. */
const pngPixels =
  "iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAYAAADlNHIOAAAAzUlEQVR42u3bsQ3CUBBEQTfhZtwsEhnduCM7QiJxQHT77+ZJbmAng3/bJkmSJEnq2fF5Xf9+VisYHUbY8CBChn+CON/7lfy1HP8XAUDR+N9vPEDl+CsgtB8/HWHE+MkIY8ZPRRg1fiICgE4AK4yfhgCgC8BK4ychAAAAYOT4KQgAAAAAAAAAAAAAAAAAAAAAAAAAAPg1FAAAAP4T9p8wAO+CvAsC4G2ot6FeR7sPcB/gQsaNmBsxV5KrAlTdCcul/AwIaxZgWE2SJElSx27CEzTjIvUfJgAAAABJRU5ErkJggg==";

interface FilesFixture {
  /** Content by path; the paths are the files of every worktree. */
  readonly contents?: Readonly<Record<string, string>>;
  /** What git leaves out, a folder with a slash at its end and with what is in it. */
  readonly outside?: Readonly<Record<string, ReadonlyArray<FileEntry>>>;
  readonly truncated?: ReadonlyArray<string>;
  /** Delay before each answer, to see loading states briefly. */
  readonly latency?: Duration.Input;
}

/** File queries that answer from `fixture`. */
export const fileQueriesLayer = (fixture: FilesFixture = {}) => {
  const contents = fixture.contents ?? sampleFileContents;
  const outside = fixture.outside ?? (fixture.contents === undefined ? sampleOutside : {});
  const delay = fixture.latency ?? Duration.zero;
  return Layer.mergeAll(
    WorktreeFileList.toLayer(() =>
      Effect.succeed({ files: Object.keys(contents), outside: Object.keys(outside) }).pipe(Effect.delay(delay)),
    ),
    WorktreeFolder.toLayer(({ folder }) => Effect.succeed(outside[`${folder}/`] ?? []).pipe(Effect.delay(delay))),
    WorktreeFileImageUrl.toLayer(() => Effect.succeed("")),
    WorktreeFileContent.toLayer(({ file }) => {
      const content = contents[file];
      return content === undefined
        ? Effect.fail(new CommandError({ message: `ファイルが見つかりません: ${file}` }))
        : Effect.succeed({
            file,
            content,
            binary: /\.(png|icns)$/.test(file),
            truncated: fixture.truncated?.includes(file) ?? false,
            image: file.endsWith(".png") ? `data:image/png;base64,${pngPixels}` : null,
          }).pipe(Effect.delay(delay));
    }),
  );
};

const changedStatus = makeGitStatus(FIXTURE_CWD, {
  files: [modifiedFile("apps/server/src/Git.ts", 5, 3), untrackedFile("mise.toml", 2)],
});

/** Everything `FilesPanel` and `FilePanel` need, with a few changed files. */
export const filesLayer = (fixture: FilesFixture = {}) =>
  Layer.mergeAll(
    fileQueriesLayer(fixture),
    gitLayer({
      status: changedStatus,
      patches: { "apps/server/src/Git.ts": gitTsPatch },
      ...(fixture.latency === undefined ? {} : { latency: fixture.latency }),
    }),
  );

/** File queries that never answer. */
export const filesLoadingLayer = Layer.mergeAll(
  WorktreeFileList.toLayer(() => Effect.never),
  WorktreeFolder.toLayer(() => Effect.never),
  WorktreeFileContent.toLayer(() => Effect.never),
  WorktreeFileImageUrl.toLayer(() => Effect.never),
  gitLoadingLayer,
);

/** File queries that fail with `message`. */
export const filesFailureLayer = (message: string) =>
  Layer.mergeAll(
    WorktreeFileList.toLayer(() => Effect.fail(new CommandError({ message }))),
    WorktreeFolder.toLayer(() => Effect.fail(new CommandError({ message }))),
    WorktreeFileContent.toLayer(() => Effect.fail(new CommandError({ message }))),
    WorktreeFileImageUrl.toLayer(() => Effect.succeed("")),
    gitFailureLayer(message),
  );
