/**
 * Runs the menu bar app from the sources until it quits, with its output in the terminal. It is a debug build in
 * `dist/hiramake-dev.app`, with data and a port of its own, and it follows changes to the sources:
 *
 * - The window shows the page of the Rsbuild dev server, which loads it again or replaces its styles. A phone gets a
 *   built one, which it has to load again itself. That one is built only while phones are let in.
 * - `apps/server/src/main.ts` runs with `bun --watch`, which starts it anew. The page stays logged in.
 *
 * Only a change to the app itself needs this run again. `HIRAMAKE_HOME`, `HIRAMAKE_PORT` and
 * `HIRAMAKE_WORKTREE_ROOT` win if they are set.
 */
import { watchFile } from "node:fs";
import { chmod, cp, mkdir, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { compileIcons } from "./icon";
import { copyLogos } from "./logos";
import { copyPageIcons } from "./pageIcons";
import { buildSwift, copySwift } from "./swift";

const here = import.meta.dir;
const web = join(here, "../web");
const contents = join(here, "dist/hiramake-dev.app/Contents");
const executable = join(contents, "MacOS/hiramake");
const server = join(contents, "Helpers/hiramake-server");
const hrmk = join(contents, "Resources/bin/hrmk");
const plist = join(contents, "Info.plist");

/** Where `apps/web/rsbuild.config.ts` has the dev server. */
const webUrl = "http://localhost:3000";
const env = {
  HIRAMAKE_HOME: join(homedir(), ".hiramake-dev"),
  HIRAMAKE_PORT: "4101",
  HIRAMAKE_WORKTREE_ROOT: join(homedir(), "hiramake-dev"),
  ...process.env,
  HIRAMAKE_WEB_URL: webUrl,
};

const devServer = Bun.spawn([join(web, "node_modules/.bin/rsbuild"), "dev"], {
  cwd: web,
  env: { ...env, HIRAMAKE_SERVER_URL: `http://127.0.0.1:${env.HIRAMAKE_PORT}` },
  stdio: ["ignore", "inherit", "inherit"],
});
process.on("exit", () => devServer.kill());
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit(1));

/** Also by a signal, for which there is no exit code. */
const devServerEnded = () => devServer.exitCode !== null || devServer.signalCode !== null;

/** Until the page is there, which the app would otherwise fail to load. Answered after the first build. */
const webReady = async () => {
  while (!devServerEnded()) {
    if (
      await fetch(webUrl).then(
        ({ ok }) => ok,
        () => false,
      )
    )
      return;
    await Bun.sleep(100);
  }
};

const [built] = await Promise.all([buildSwift("debug"), webReady()]);
// It says why itself, as when its port is taken.
if (devServerEnded()) process.exit(1);

await rm(contents, { recursive: true, force: true });
await Promise.all(["MacOS", "Helpers", "Resources/bin"].map((dir) => mkdir(join(contents, dir), { recursive: true })));
await Promise.all([
  cp(join(here, "Info.plist"), plist),
  copyLogos(join(contents, "Resources")),
  copyPageIcons(join(contents, "Resources")),
  compileIcons("AppIconDev", join(contents, "Resources")),
  copySwift(built, contents),
  // Reads the token in place of the server, which could not again after a restart (`apps/server/src/ManagedStart.ts`).
  Bun.write(
    server,
    `#!/bin/sh
read -r HIRAMAKE_TOKEN
export HIRAMAKE_TOKEN
exec "${process.execPath}" --watch "${join(here, "../server/src/main.ts")}" "$@"
`,
  ),
  // Like the built one (`build.ts`), without what Bun would read in the folder it runs in.
  Bun.write(
    hrmk,
    `#!/bin/sh
exec "${process.execPath}" --no-env-file --config=/dev/null "${join(here, "../cli/src/main.ts")}" "$@"
`,
  ),
]);
await Promise.all([server, hrmk].map((file) => chmod(file, 0o755)));
// Another app than the built one, so that opening that does not bring up this.
await $`plutil -replace CFBundleIdentifier -string com.hiramake.dev ${plist}`;
// Its links too, as the server names them in development (`main.ts`).
await $`plutil -replace CFBundleURLTypes.0.CFBundleURLName -string com.hiramake.dev ${plist}`;
await $`plutil -replace CFBundleURLTypes.0.CFBundleURLSchemes.0 -string hiramake-dev ${plist}`;
// Its notifications, and its entry in the system's settings for them, are told from the built one's by the name.
await $`plutil -replace CFBundleName -string ${"hiramake dev"} ${plist}`;
await $`plutil -replace CFBundleIconFile -string AppIconDev ${plist}`;
await $`plutil -replace CFBundleIconName -string AppIconDev ${plist}`;
// The system lets only a signed app show notifications.
await $`codesign --force --sign - ${server}`.quiet();
await $`codesign --force --sign - ${join(contents, "..")}`.quiet();

/** Where the server keeps whether phones are let in (`apps/server/src/mobile/MobileAccess.ts`). */
const mobile = join(env.HIRAMAKE_HOME, "mobile.json");
let phonePage: Bun.Subprocess | null = null;
/**
 * For a phone, which can't reach the dev server. It takes the server it came from for its own. No port is open for
 * phones until the user lets them in, and the page is built anew with each change, so not before that. Nor is it made
 * small, which would take most of the time.
 */
const followPhones = async () => {
  const kept: { readonly enabled?: boolean } | null = await Bun.file(mobile)
    .json()
    .catch(() => null);
  if (kept?.enabled === true) {
    const build = ["build", "--watch", "--mode", "development", "--dist-path", join(contents, "Resources/web")];
    phonePage ??= Bun.spawn([join(web, "node_modules/.bin/rsbuild"), ...build], {
      cwd: web,
      env,
      stdio: ["ignore", "ignore", "inherit"],
    });
  } else {
    phonePage?.kill();
    phonePage = null;
  }
};
process.on("exit", () => phonePage?.kill());
await followPhones();
watchFile(mobile, { interval: 1000 }, () => void followPhones());

const app = Bun.spawn([executable], { env, stdio: ["inherit", "inherit", "inherit"] });
process.on("exit", () => app.kill());
process.exit(await app.exited);
