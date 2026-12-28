import { join } from "node:path";
import { $ } from "bun";
import { writeGenerated } from "../../packages/i18n/generate";
import { writeFlexoki } from "./flexoki";

const here = import.meta.dir;

/** Builds the app's executable, with its output on stderr, and answers with its path. */
export const buildSwift = async (configuration: "debug" | "release"): Promise<string> => {
  await Promise.all([writeFlexoki(), writeGenerated()]);
  const [plist, sdk] = await Promise.all([
    $`plutil -extract LSMinimumSystemVersion raw ${join(here, "Info.plist")}`.text(),
    $`xcrun --show-sdk-version`.text(),
  ]);
  // SwiftPM puts the oldest system the app runs on into it as the SDK too, and the system then draws the app's
  // windows and controls as that one did.
  const version = ["-platform_version", "macos", plist.trim(), sdk.trim()].flatMap((arg) => ["-Xlinker", arg]);
  const build = ["build", "-c", configuration, "--product", "hiramake"];
  await $`swift ${build} ${version} 1>&2`.cwd(here);
  const binPath = await $`swift ${build} --show-bin-path`.cwd(here).text();
  return join(binPath.trim(), "hiramake");
};
