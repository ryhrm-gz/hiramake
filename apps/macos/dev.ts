/**
 * Runs the menu bar app from the sources until it quits, with its output in the terminal. It is a debug build in
 * `dist/hiramake-dev.app`, whose server is not compiled but a script that runs `apps/server/src/main.ts`.
 *
 * It has the data and the port of `bun run dev`, so only one of the two can run. Variables that are set win.
 */
import { chmod, cp, mkdir, rm, symlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";

const here = import.meta.dir;
const contents = join(here, "dist/hiramake-dev.app/Contents");
const executable = join(contents, "MacOS/hiramake");
const server = join(contents, "Helpers/hiramake-server");
const plist = join(contents, "Info.plist");

const [{ stdout: binPath }] = await Promise.all([
  $`swift build --product hiramake 1>&2 && swift build --show-bin-path`.cwd(here),
  $`bun run build`.cwd(join(here, "../desktop")).quiet(),
]);

await rm(contents, { recursive: true, force: true });
await Promise.all(["MacOS", "Helpers", "Resources"].map((dir) => mkdir(join(contents, dir), { recursive: true })));
await Promise.all([
  cp(join(here, "Info.plist"), plist),
  cp(join(binPath.toString().trim(), "hiramake"), executable),
  Bun.write(server, `#!/bin/sh\nexec "${process.execPath}" "${join(here, "../server/src/main.ts")}" "$@"\n`),
  symlink(join(here, "../desktop/dist/renderer"), join(contents, "Resources/ui")),
]);
await chmod(server, 0o755);
// Another app than the built one, so that opening that does not bring up this.
await $`plutil -replace CFBundleIdentifier -string app.hiramake.dev ${plist}`;

const app = Bun.spawn([executable], {
  env: {
    HIRAMAKE_HOME: join(homedir(), ".hiramake-dev"),
    HIRAMAKE_PORT: "4101",
    HIRAMAKE_WORKTREE_ROOT: join(homedir(), "hiramake-dev"),
    ...process.env,
  },
  stdio: ["inherit", "inherit", "inherit"],
});
process.exit(await app.exited);
