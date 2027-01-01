/**
 * Builds `dist/hiramake.app`, which has all it needs but the agents:
 *
 *   Contents/MacOS/hiramake            the menu bar app (this package)
 *   Contents/Frameworks/               Sparkle, which installs updates
 *   Contents/Helpers/hiramake-server   the server (`apps/server`) and `hrmk` (`apps/cli`), compiled to machine code
 *                                      (`server.ts`)
 *   Contents/Resources/web/            the page the server serves (`apps/web`)
 *   Contents/Resources/bin/hrmk        the command for agents and terminals, a script that runs the above as `hrmk`
 *   Contents/Resources/                the providers' logos and the page's icons
 */
import { chmod, cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { $ } from "bun";
import { compileIcons } from "./icon";
import { copyLogos } from "./logos";
import { copyPageIcons } from "./pageIcons";
import { buildSwift, copySwift } from "./swift";

const here = import.meta.dir;
const app = join(here, "dist/hiramake.app");
const contents = join(app, "Contents");
const server = join(contents, "Helpers/hiramake-server");
const hrmk = join(contents, "Resources/bin/hrmk");

await rm(app, { recursive: true, force: true });
await Promise.all(["MacOS", "Helpers", "Resources/bin"].map((dir) => mkdir(join(contents, dir), { recursive: true })));

/**
 * Compiles the server into `dist/server`, or leaves the last one there if nothing that goes into it has changed:
 * finding that out takes a tenth of the time, and a fortieth of the CPU.
 */
const compileServer = async (): Promise<string> => {
  const entry = join(here, "server.ts");
  const executable = join(here, "dist/server/hiramake-server");
  const madeOf = Bun.file(`${executable}.sha256`);
  const { metafile, outputs } = await Bun.build({ entrypoints: [entry], target: "bun", metafile: true });
  const hash = new Bun.CryptoHasher("sha256").update(Bun.revision);
  for (const file of Object.keys(metafile!.inputs)) hash.update(await Bun.file(file).bytes());
  // What it is made into tells of all else, as how the names of packages were resolved.
  for (const output of outputs) hash.update(await output.arrayBuffer());
  const now = hash.digest("hex");
  if ((await Bun.file(executable).exists()) && (await madeOf.exists()) && (await madeOf.text()) === now)
    return executable;

  await rm(madeOf.name!, { force: true });
  await $`bun compile --outfile ${executable} ${entry}`.quiet();
  // Last, so that one that was broken off is made again.
  await Bun.write(madeOf, now);
  return executable;
};

const [built, compiled] = await Promise.all([
  buildSwift("release"),
  compileServer(),
  // Without what an earlier build left: everything in the folder goes into the app.
  $`rm -rf dist/app && bun run build`.cwd(join(here, "../web")).quiet(),
]);

await Promise.all([
  cp(join(here, "Info.plist"), join(contents, "Info.plist")),
  copyLogos(join(contents, "Resources")),
  copyPageIcons(join(contents, "Resources")),
  compileIcons("AppIcon", join(contents, "Resources")),
  copySwift(built, contents),
  cp(compiled, server),
  cp(join(here, "../web/dist/app"), join(contents, "Resources/web"), { recursive: true }),
  // It runs in the user's repositories. What is compiled reads no `.env` or `bunfig.toml` there.
  Bun.write(
    hrmk,
    `#!/bin/sh
resources=$(cd -- "$(dirname -- "$0")/.." && pwd)
# What \`hrmk mcp\` opens when hiramake is not running.
export HRMK_APP="\${resources%/Contents/Resources}"
exec "$resources/../Helpers/hiramake-server" hrmk "$@"
`,
  ),
]);
await chmod(hrmk, 0o755);

// For this Mac only ("-" is no identity). To give the app to others it has to be signed and notarized by Apple.
await $`codesign --force --sign - ${server}`.quiet();
await $`codesign --force --sign - ${app}`.quiet();
console.log(`Built ${app}`);
