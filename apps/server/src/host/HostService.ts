import { homedir } from "node:os";
import { Context, Effect, Layer, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { HostActionFailed } from "@hiramake/protocol";
import { type ExternalActionResult, openInEditor, openInTerminal } from "./externalApps";

/**
 * Shows the folder dialog and prints what was picked, or nothing. A script has no window or Dock icon of its own, so
 * it comes to the front as an accessory, with a dialog that stays above the window that asked for it.
 */
const PICK_DIRECTORY = `
  ObjC.import("AppKit");
  const app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  const panel = $.NSOpenPanel.openPanel;
  panel.canChooseFiles = false;
  panel.canChooseDirectories = true;
  panel.canCreateDirectories = true;
  panel.prompt = "選択";
  panel.message = "フォルダを選択してください";
  panel.level = $.NSModalPanelWindowLevel;
  app.activateIgnoringOtherApps(true);
  panel.runModal == $.NSModalResponseOK ? panel.URL.path.js : "";
`;

/** What the machine the server runs on does for the UI, which is a page. */
export class HostService extends Context.Service<
  HostService,
  {
    readonly homeDir: string;
    /** The folder the user picks in the system's dialog, or null when they close it. */
    readonly pickDirectory: Effect.Effect<string | null, HostActionFailed>;
    openInEditor(path: string): Effect.Effect<void, HostActionFailed>;
    openInTerminal(path: string): Effect.Effect<void, HostActionFailed>;
  }
>()("hiramake/server/HostService") {
  static readonly layer = Layer.effect(
    HostService,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

      const pickDirectory = Effect.gen(function* () {
        if (process.platform !== "darwin") {
          return yield* new HostActionFailed({ message: "フォルダの選択ダイアログは macOS でのみ利用できます" });
        }
        const handle = yield* spawner.spawn(ChildProcess.make("osascript", ["-l", "JavaScript", "-e", PICK_DIRECTORY]));
        const [stdout, stderr, exitCode] = yield* Effect.all(
          [
            Stream.mkString(Stream.decodeText(handle.stdout)),
            Stream.mkString(Stream.decodeText(handle.stderr)),
            handle.exitCode,
          ],
          { concurrency: "unbounded" },
        );
        if (Number(exitCode) !== 0) return yield* new HostActionFailed({ message: stderr.trim() });
        // Only the line end that osascript adds: a folder's name can end in a space.
        const path = stdout.replace(/\n$/, "");
        return path === "" ? null : path;
      }).pipe(
        Effect.scoped,
        Effect.catchTag("PlatformError", (error) => Effect.fail(new HostActionFailed({ message: error.message }))),
      );

      const open = (action: () => Promise<ExternalActionResult>) =>
        Effect.promise(action).pipe(
          Effect.flatMap((result) =>
            result.ok ? Effect.void : Effect.fail(new HostActionFailed({ message: result.error })),
          ),
        );

      return HostService.of({
        homeDir: homedir(),
        pickDirectory,
        openInEditor: (path) => open(() => openInEditor(path)),
        openInTerminal: (path) => open(() => openInTerminal(path)),
      });
    }),
  );
}
