import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";

const here = import.meta.dir;

export type AppIconName = "AppIcon" | "AppIconDev";

const menuBarIcons = ["menubar.svg", "menubar-waiting.svg", "menubar-dev.svg", "menubar-dev-waiting.svg"] as const;

/**
 * Compiles the Icon Composer bundle (`Resources/<icon>.icon`) into `Assets.car` and `<icon>.icns` inside the app's
 * `Resources`, and copies the menu bar template SVGs next to them.
 */
export const compileIcons = async (icon: AppIconName, resources: string) => {
  const scratch = await mkdtemp(join(tmpdir(), "hiramake-actool-"));
  try {
    await Promise.all([
      $`xcrun actool ${join(here, "Resources", `${icon}.icon`)} --compile ${resources} --output-format human-readable-text --errors --warnings --output-partial-info-plist ${join(scratch, "Info.plist")} --app-icon ${icon} --include-all-app-icons --enable-on-demand-resources NO --development-region ja --target-device mac --minimum-deployment-target 26.0 --platform macosx`.quiet(),
      ...menuBarIcons.map((file) => cp(join(here, "Resources", file), join(resources, file))),
    ]);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
};
