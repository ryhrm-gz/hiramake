/**
 * A worktree's files and their content, and fake query Layers that answer from them.
 */
import { Duration, Effect, Layer } from "effect";
import { CommandError, CopyText } from "../services/Commands";
import { WorktreeFileContent, WorktreeFileList } from "../services/FileQueries";
import { RefreshWorktreeGit } from "../services/GitQueries";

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

const agentsMd = `# Backward compatibility

このプロジェクトはまだ本番運用も公開もしていない。後方互換を考えた実装は不要。

- 名前や API を変えるときは、\`古い名前\` を残さず **すべての呼び出し元** を書き換える。
- ガイドは https://effect.website を見る。
`;

export const sampleFileContents: Readonly<Record<string, string>> = {
  ".agents/skills/effect-ui/SKILL.md": agentsMd,
  ".gitignore": "node_modules\ndist\n",
  "AGENTS.md": agentsMd,
  "apps/desktop/assets/icon.png": "",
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

export interface FilesFixture {
  /** Content by path; the paths are the files of every worktree. */
  readonly contents?: Readonly<Record<string, string>>;
  readonly binary?: ReadonlyArray<string>;
  readonly truncated?: ReadonlyArray<string>;
  /** Delay before each answer, to see loading states briefly. */
  readonly latency?: Duration.Input;
}

/** File queries that answer from `fixture`. */
export const fileQueriesLayer = (fixture: FilesFixture = {}) => {
  const contents = fixture.contents ?? sampleFileContents;
  const binary = fixture.binary ?? ["apps/desktop/assets/icon.png"];
  const delay = fixture.latency ?? Duration.zero;
  return Layer.mergeAll(
    WorktreeFileList.toLayer(() => Effect.succeed(Object.keys(contents)).pipe(Effect.delay(delay))),
    WorktreeFileContent.toLayer(({ path, file }) => {
      const content = contents[file];
      return content === undefined
        ? Effect.fail(new CommandError({ message: `ファイルが見つかりません: ${file}` }))
        : Effect.succeed({
            path,
            file,
            content,
            binary: binary.includes(file),
            truncated: fixture.truncated?.includes(file) ?? false,
          }).pipe(Effect.delay(delay));
    }),
  );
};

const filesPanelCommands = Layer.mergeAll(
  RefreshWorktreeGit.toLayer(() => Effect.sleep("400 millis")),
  CopyText.toLayer(({ text }) => Effect.succeed({ text })),
);

/** Everything `FilesPanel` needs. */
export const filesLayer = (fixture: FilesFixture = {}) => Layer.mergeAll(fileQueriesLayer(fixture), filesPanelCommands);

/** File queries that never answer. */
export const filesLoadingLayer = Layer.mergeAll(
  WorktreeFileList.toLayer(() => Effect.never),
  WorktreeFileContent.toLayer(() => Effect.never),
  filesPanelCommands,
);

/** File queries that fail with `message`. */
export const filesFailureLayer = (message: string) =>
  Layer.mergeAll(
    WorktreeFileList.toLayer(() => Effect.fail(new CommandError({ message }))),
    WorktreeFileContent.toLayer(() => Effect.fail(new CommandError({ message }))),
    filesPanelCommands,
  );
