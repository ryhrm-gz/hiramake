import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { Context, Effect, FileSystem, Layer } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { HostActionFailed, type HostFolder } from "@hiramake/protocol";
import { collectOutput } from "./collectOutput";
import { type ExternalActionResult, openInEditor, openInTerminal } from "./externalApps";
import { serverMessages } from "./ServerLanguage";

/**
 * Shows the dialog that `panel` makes and prints the path that was picked, or nothing. A script has no window or Dock
 * icon of its own, so it comes to the front as an accessory, with a dialog that stays above the window that asked for it.
 */
const pickScript = (panel: string) => `
  ObjC.import("AppKit");
  const app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  ${panel}
  panel.canCreateDirectories = true;
  panel.level = $.NSModalPanelWindowLevel;
  app.activateIgnoringOtherApps(true);
  panel.runModal == $.NSModalResponseOK ? panel.URL.path.js : "";
`;

const pickDirectoryScript = () => {
  const t = serverMessages();
  return pickScript(`
  const panel = $.NSOpenPanel.openPanel;
  panel.canChooseFiles = false;
  panel.canChooseDirectories = true;
  panel.prompt = ${JSON.stringify(t("repository.pickFolderPrompt"))};
  panel.message = ${JSON.stringify(t("repository.pickFolderMessage"))};
`);
};

/** The dialog to save a file asks for a name and a place in one, and here both are those of a folder. */
const pickNewFolderScript = () => {
  const t = serverMessages();
  return pickScript(`
  const panel = $.NSSavePanel.savePanel;
  panel.title = ${JSON.stringify(t("repository.createDialogTitle"))};
  panel.message = ${JSON.stringify(t("repository.createDialogMessage"))};
  panel.nameFieldLabel = ${JSON.stringify(t("repository.createDialogNameLabel"))};
  panel.nameFieldStringValue = "";
  panel.showsTagField = false;
  panel.prompt = ${JSON.stringify(t("repository.createDialogPrompt"))};
`);
};

/** What the machine the server runs on does for the UI, which is a page. */
export class HostService extends Context.Service<
  HostService,
  {
    readonly homeDir: string;
    /** The folder the user picks in the system's dialog, or null when they close it. */
    readonly pickDirectory: Effect.Effect<string | null, HostActionFailed>;
    /** Where the user wants a new folder, by the system's dialog, or null when they close it. */
    readonly pickNewFolder: Effect.Effect<string | null, HostActionFailed>;
    /** What is in the folder, or in the user's own one. Hidden ones are left out. */
    listFolders(path?: string): Effect.Effect<HostFolder, HostActionFailed>;
    openInEditor(path: string): Effect.Effect<void, HostActionFailed>;
    openInTerminal(path: string): Effect.Effect<void, HostActionFailed>;
  }
>()("hiramake/server/HostService") {
  static readonly layer = Layer.effect(
    HostService,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const fs = yield* FileSystem.FileSystem;

      const pick = Effect.fnUntraced(
        function* (script: string) {
          const { exitCode, stdout, stderr } = yield* collectOutput(
            spawner,
            ChildProcess.make("osascript", ["-l", "JavaScript", "-e", script]),
          );
          if (exitCode !== 0) return yield* new HostActionFailed({ message: stderr.trim() });
          // Only the line end that osascript adds: a folder's name can end in a space.
          const path = stdout.replace(/\n$/, "");
          return path === "" ? null : path;
        },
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
        pickDirectory: Effect.suspend(() => pick(pickDirectoryScript())),
        pickNewFolder: Effect.suspend(() => pick(pickNewFolderScript())),
        listFolders: Effect.fnUntraced(
          function* (asked = homedir()) {
            if (!isAbsolute(asked)) {
              const message = serverMessages()("externalApp.pathMustBeAbsolute", { targetPath: asked });
              return yield* new HostActionFailed({ message });
            }
            const path = resolve(asked);
            const names = (yield* fs.readDirectory(path)).filter((name) => !name.startsWith("."));
            const folders = yield* Effect.forEach(
              names,
              Effect.fnUntraced(function* (name) {
                const folder = join(path, name);
                // Also what a link leads to. One that can't be read is as good as none.
                const isFolder = yield* fs.stat(folder).pipe(
                  Effect.map(({ type }) => type === "Directory"),
                  Effect.orElseSucceed(() => false),
                );
                if (!isFolder) return [];
                const isRepository = yield* fs.exists(join(folder, ".git")).pipe(Effect.orElseSucceed(() => false));
                return [{ name, path: folder, isRepository }];
              }),
              { concurrency: 16 },
            );
            const parent = dirname(path);
            return {
              path,
              parent: parent === path ? null : parent,
              folders: folders.flat().toSorted((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
            };
          },
          Effect.catchTag("PlatformError", (error) => Effect.fail(new HostActionFailed({ message: error.message }))),
        ),
        openInEditor: (path) => open(() => openInEditor(path)),
        openInTerminal: (path) => open(() => openInTerminal(path)),
      });
    }),
  );
}
