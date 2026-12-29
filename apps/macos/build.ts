/**
 * Builds `dist/hiramake.app`, which has all it needs but the agents:
 *
 *   Contents/MacOS/hiramake            the menu bar app (this package)
 *   Contents/Helpers/hiramake-server   the server, with Bun in it (`apps/server`)
 *   Contents/Resources/web/            the page the server serves (`apps/web`)
 *   Contents/Resources/bin/hrmk        the command for agents and terminals (`apps/cli`), which runs `hrmk.js` next to
 *                                      `bin` with the server's Bun
 *   Contents/Resources/                the providers' logos and the page's icons
 */
import { chmod, cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { $ } from "bun";
import { compileIcons } from "./icon";
import { copyLogos } from "./logos";
import { copyPageIcons } from "./pageIcons";
import { buildSwift } from "./swift";

const here = import.meta.dir;
const app = join(here, "dist/hiramake.app");
const contents = join(app, "Contents");
const server = join(contents, "Helpers/hiramake-server");
const hrmk = join(contents, "Resources/bin/hrmk");

await rm(app, { recursive: true, force: true });
await Promise.all(["MacOS", "Helpers", "Resources/bin"].map((dir) => mkdir(join(contents, dir), { recursive: true })));

const [built] = await Promise.all([
  buildSwift("release"),
  $`bun build --compile --minify --outfile ${server} ${join(here, "../server/src/main.ts")}`.quiet(),
  $`bun build --target bun --minify --outfile ${join(contents, "Resources/hrmk.js")} ${join(here, "../cli/src/main.ts")}`.quiet(),
  // Without what an earlier build left: everything in the folder goes into the app.
  $`rm -rf dist/app && bun run build`.cwd(join(here, "../web")).quiet(),
]);

await Promise.all([
  cp(join(here, "Info.plist"), join(contents, "Info.plist")),
  copyLogos(join(contents, "Resources")),
  copyPageIcons(join(contents, "Resources")),
  compileIcons("AppIcon", join(contents, "Resources")),
  cp(built, join(contents, "MacOS/hiramake")),
  cp(join(here, "../web/dist/app"), join(contents, "Resources/web"), { recursive: true }),
  // It runs in the user's repositories, so without what Bun would read there: an `.env`, and scripts that a `bunfig.toml`
  // has it load first.
  Bun.write(
    hrmk,
    `#!/bin/sh
resources=$(cd -- "$(dirname -- "$0")/.." && pwd)
# What \`hrmk mcp\` opens when hiramake is not running.
export HRMK_APP="\${resources%/Contents/Resources}"
BUN_BE_BUN=1 exec "$resources/../Helpers/hiramake-server" --no-env-file --config=/dev/null "$resources/hrmk.js" "$@"
`,
  ),
]);
await chmod(hrmk, 0o755);

// For this Mac only ("-" is no identity). To give the app to others it has to be signed and notarized by Apple.
await $`codesign --force --sign - ${server}`.quiet();
await $`codesign --force --sign - ${app}`.quiet();
console.log(`Built ${app}`);
