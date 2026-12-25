import { basename } from "node:path";

/** The command that starts the user's shell with `args`, as a login shell if it is one that can be. */
export const userShell = (...args: ReadonlyArray<string>): ReadonlyArray<string> => {
  const shell = process.env.SHELL?.trim() || "/bin/zsh";
  return [shell, ...(["zsh", "bash", "fish"].includes(basename(shell)) ? ["-l"] : []), ...args];
};
