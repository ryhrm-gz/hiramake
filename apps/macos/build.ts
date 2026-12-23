/**
 * Builds `dist/hiramake.app`, which has all it needs but the agents:
 *
 *   Contents/MacOS/hiramake            the menu bar app (this package)
 *   Contents/Helpers/hiramake-server   the server, with Bun in it (`apps/server`)
 *   Contents/Resources/ui/             the UI the server serves (`apps/desktop`)
 */
import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { $ } from "bun";

const here = import.meta.dir;
const app = join(here, "dist/hiramake.app");
const contents = join(app, "Contents");
const server = join(contents, "Helpers/hiramake-server");

await rm(app, { recursive: true, force: true });
await Promise.all(["MacOS", "Helpers", "Resources"].map((dir) => mkdir(join(contents, dir), { recursive: true })));

await Promise.all([
  $`swift build -c release --product hiramake`.cwd(here),
  $`bun build --compile --minify --outfile ${server} ${join(here, "../server/src/main.ts")}`.quiet(),
  // Without what an earlier build left: everything in the folder goes into the app.
  $`rm -rf dist/renderer && bun run build`.cwd(join(here, "../desktop")).quiet(),
]);

const { stdout: binPath } = await $`swift build -c release --show-bin-path`.cwd(here).quiet();
await Promise.all([
  cp(join(here, "Info.plist"), join(contents, "Info.plist")),
  cp(join(binPath.toString().trim(), "hiramake"), join(contents, "MacOS/hiramake")),
  cp(join(here, "../desktop/dist/renderer"), join(contents, "Resources/ui"), { recursive: true }),
]);

// For this Mac only ("-" is no identity). To give the app to others it has to be signed and notarized by Apple.
await $`codesign --force --sign - ${server}`.quiet();
await $`codesign --force --sign - ${app}`.quiet();
console.log(`Built ${app}`);
