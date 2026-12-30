import { appendFileSync, existsSync, mkdirSync, readlinkSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Where the git is that `/usr/bin/git` stands for on a Mac. The latter looks for it each time it runs, which takes as
 * long again as most of what the tests ask of git.
 */
const developerTools = () => {
  try {
    const bin = join(readlinkSync("/var/db/xcode_select_link"), "usr/bin");
    return existsSync(join(bin, "git")) ? [bin] : [];
  } catch {
    // Without it, git is as it is on the PATH.
    return [];
  }
};

// For the server's own git as well as for the tests'.
if (Bun.which("git") === "/usr/bin/git") process.env.PATH = [...developerTools(), process.env.PATH].join(":");

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
};

export const git = (cwd: string, ...args: ReadonlyArray<string>) => {
  const result = Bun.spawnSync(["git", ...args], { cwd, env: GIT_ENV, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
  // Only the end: a line of `git status --porcelain` can begin with a space.
  return result.stdout.toString().trimEnd();
};

/** Lets `repo` commit whatever the git config of this machine says. */
export const setUser = (repo: string) => {
  const dotGit = join(repo, ".git");
  const config = join(dotGit, "config");
  if (existsSync(dotGit) && statSync(dotGit).isDirectory() && existsSync(config)) {
    // No housekeeping after each commit and fetch either, for repositories that are gone in a second.
    appendFileSync(
      config,
      "\n[user]\n\temail = test@example.com\n\tname = Test\n[commit]\n\tgpgsign = false\n[maintenance]\n\tauto = false\n",
    );
    return;
  }
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "commit.gpgsign", "false");
};

/** Makes the folder `path` a repository on main, without commits. */
export const initRepo = (path: string) => {
  mkdirSync(path, { recursive: true });
  git(path, "init", "-q", "-b", "main");
  setUser(path);
};

/** Makes a commit that changes no file. */
export const commit = (cwd: string, message: string) => git(cwd, "commit", "-q", "--allow-empty", "-m", message);

/** Commits `text` as the whole of `file`. */
export const commitFile = (cwd: string, file: string, text: string) => {
  writeFileSync(join(cwd, file), text);
  git(cwd, "add", file);
  git(cwd, "commit", "-q", "-m", `${file}: ${text}`);
};
