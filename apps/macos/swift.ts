import { cp } from "node:fs/promises";
import { join } from "node:path";
import { $ } from "bun";
import { writeGenerated } from "../../packages/i18n/generate";
import { writeFlexoki } from "./flexoki";

const here = import.meta.dir;

/** Builds the app's executable, with its output on stderr, and answers with the folder it is in. */
export const buildSwift = async (configuration: "debug" | "release"): Promise<string> => {
  await Promise.all([writeFlexoki(), writeGenerated()]);
  const [plist, sdk] = await Promise.all([
    $`plutil -extract LSMinimumSystemVersion raw ${join(here, "Info.plist")}`.text(),
    $`xcrun --show-sdk-version`.text(),
  ]);
  // SwiftPM puts the oldest system the app runs on into it as the SDK too, and the system then draws the app's
  // windows and controls as that one did.
  const version = ["-platform_version", "macos", plist.trim(), sdk.trim()].flatMap((arg) => ["-Xlinker", arg]);
  const frameworks = ["-Xlinker", "-rpath", "-Xlinker", "@executable_path/../Frameworks"];
  // Without the keychain, which SwiftPM would look for a password in before it fetches Sparkle, and ask the user to open.
  await $`swift build -c ${configuration} --disable-keychain --product hiramake ${version} ${frameworks} 1>&2`.cwd(
    here,
  );
  // Where SwiftPM links the folder of each configuration to. It takes as long to tell (`--show-bin-path`) as to find
  // that nothing has changed.
  return join(here, ".build", configuration);
};

/** Puts what `buildSwift` has built into `contents`, the folder of that name in the app. */
export const copySwift = async (built: string, contents: string): Promise<void> => {
  await cp(join(built, "hiramake"), join(contents, "MacOS/hiramake"));
  // With the links in it as they are, or its signature would not hold.
  await $`ditto ${join(built, "Sparkle.framework")} ${join(contents, "Frameworks/Sparkle.framework")}`;
  // Which has to come with it.
  await cp(
    join(here, ".build/artifacts/macos/Sparkle/LICENSE"),
    join(contents, "Resources/Sparkle.framework.LICENSE.txt"),
  );
};
