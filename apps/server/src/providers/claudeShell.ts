import { basename, join } from "node:path";
import { Effect, FileSystem } from "effect";

const FILE_NAME = "claude-shell.sh";

/**
 * Claude writes its commands for bash, but Claude Code runs them in the user's shell. In zsh a pattern without a match,
 * such as an unquoted `--include=*.ts`, ends the whole command, and an unquoted `$files` stays one word. These options
 * make zsh do as bash does. Arrays still start at 1: `KSH_ARRAYS` would break the user's own functions.
 */
const LIKE_BASH = `if [ -n "\${ZSH_VERSION-}" ]; then
  setopt NO_NOMATCH SH_WORD_SPLIT
fi
`;

/** What runs before each command of Claude's. `userFile` is the user's own file for this, which has the last word. */
export const claudeShellScript = (userFile: string | undefined): string => {
  // What Claude starts inherits the variable. So a server that was started from a thread finds hiramake's own file in
  // it, which would then read itself.
  if (!userFile || basename(userFile) === FILE_NAME) return LIKE_BASH;
  const quoted = `'${userFile.replaceAll("'", `'\\''`)}'`;
  return `${LIKE_BASH}if [ -r ${quoted} ]; then
  . ${quoted}
fi
`;
};

/** Writes the script to `directory` and gives its path, for Claude Code's `CLAUDE_ENV_FILE`. */
export const writeClaudeShellScript = Effect.fnUntraced(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const file = join(directory, FILE_NAME);
  yield* fs.writeFileString(file, claudeShellScript(process.env.CLAUDE_ENV_FILE));
  return file;
});
