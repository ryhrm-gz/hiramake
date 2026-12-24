/**
 * Builds `dist/hiramake.app`, which has all it needs but the agents:
 *
 *   Contents/MacOS/hiramake            the menu bar app (this package)
 *   Contents/Helpers/hiramake-server   the server, with Bun in it (`apps/server`)
 *   Contents/Resources/ui/             the UI the server serves (`apps/ui`)
 *   Contents/Resources/                the providers' logos and the sidebar's icons
 */
import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { $ } from "bun";
import { compileIcons } from "./icon";
import { copyLogos } from "./logos";
import { buildSwift } from "./swift";
import { copyTablerIcons } from "./tabler";

const here = import.meta.dir;
const app = join(here, "dist/hiramake.app");
const contents = join(app, "Contents");
const server = join(contents, "Helpers/hiramake-server");

await rm(app, { recursive: true, force: true });
await Promise.all(["MacOS", "Helpers", "Resources"].map((dir) => mkdir(join(contents, dir), { recursive: true })));

const [built] = await Promise.all([
  buildSwift("release"),
  $`bun build --compile --minify --outfile ${server} ${join(here, "../server/src/main.ts")}`.quiet(),
  // Without what an earlier build left: everything in the folder goes into the app.
  $`rm -rf dist/app && bun run build`.cwd(join(here, "../ui")).quiet(),
]);

await Promise.all([
  cp(join(here, "Info.plist"), join(contents, "Info.plist")),
  copyLogos(join(contents, "Resources")),
  copyTablerIcons(join(contents, "Resources")),
  compileIcons("AppIcon", join(contents, "Resources")),
  cp(built, join(contents, "MacOS/hiramake")),
  cp(join(here, "../ui/dist/app"), join(contents, "Resources/ui"), { recursive: true }),
]);

// For this Mac only ("-" is no identity). To give the app to others it has to be signed and notarized by Apple.
await $`codesign --force --sign - ${server}`.quiet();
await $`codesign --force --sign - ${app}`.quiet();
console.log(`Built ${app}`);
