import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { appIconsDir } from "@hiramake/design";
import { $ } from "bun";

const here = import.meta.dir;

type AppIconName = "AppIcon" | "AppIconDev";

const menuBarIcons = ["menubar.svg", "menubar-waiting.svg", "menubar-dev.svg", "menubar-dev-waiting.svg"] as const;

const options = (icon: AppIconName) =>
  `--output-format human-readable-text --errors --warnings --app-icon ${icon} --include-all-app-icons --enable-on-demand-resources NO --development-region ja --target-device mac --minimum-deployment-target 26.0 --platform macosx`.split(
    " ",
  );

/** A hash of all that goes into the compiled icons. */
const hashOf = async (icon: AppIconName, bundle: string): Promise<string> => {
  // Xcode has another SDK with each version, and with it another `actool`.
  const hash = new Bun.CryptoHasher("sha256").update(await $`xcrun --show-sdk-build-version`.text());
  hash.update(options(icon).join(" "));
  const files = (await readdir(bundle, { recursive: true, withFileTypes: true })).filter((file) => file.isFile());
  for (const path of files.map(({ parentPath, name }) => join(parentPath, name)).sort())
    hash.update(path.slice(bundle.length)).update(await Bun.file(path).bytes());
  return hash.digest("hex");
};

/**
 * Compiles the Icon Composer bundle (`packages/design/app-icons/<icon>.icon`) into `Assets.car` and `<icon>.icns`, and
 * answers with their folder. `actool` takes seconds and leaves a daemon running, and the icons hardly ever change, so
 * they are kept in `dist/icons` until they do.
 */
const compiled = async (icon: AppIconName): Promise<string> => {
  const bundle = join(appIconsDir, `${icon}.icon`);
  const folder = join(here, "dist/icons", icon);
  const madeOf = Bun.file(`${folder}.sha256`);
  const hash = await hashOf(icon, bundle);
  if ((await madeOf.exists()) && (await madeOf.text()) === hash) return folder;

  await Promise.all([rm(folder, { recursive: true, force: true }), rm(madeOf.name!, { force: true })]);
  await mkdir(folder, { recursive: true });
  await $`xcrun actool ${bundle} --compile ${folder} --output-partial-info-plist ${`${folder}.plist`} ${options(icon)}`.quiet();
  // Last, so that one that was broken off is made again.
  await Bun.write(madeOf, hash);
  return folder;
};

/** Puts the compiled app icons into the app's `Resources`, and the menu bar template SVGs next to them. */
export const compileIcons = async (icon: AppIconName, resources: string) => {
  await Promise.all([
    compiled(icon).then((folder) => cp(folder, resources, { recursive: true })),
    ...menuBarIcons.map((file) => cp(join(here, "Resources", file), join(resources, file))),
  ]);
};
