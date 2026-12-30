import { tmpdir } from "node:os";
import { join } from "node:path";
import { Clock, Context, DateTime, Duration, Effect, FileSystem, Layer, Predicate, Schema, Semaphore } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { type McpApp, McpApps, McpConnectionFailed, type McpConnections as Connections } from "@hiramake/protocol";
import { MCP_ACCESS_FILE, McpAccessFile } from "@hiramake/protocol/cli";
import { collectOutput } from "../host/collectOutput";
import { serverMessages } from "../host/ServerLanguage";
import { lastLines } from "../providers/AgentCliService";
import { CliAccess } from "./CliAccess";

export const McpAppNames: Readonly<Record<McpApp, string>> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  "claude-desktop": "Claude Desktop",
};

/** When which app last called, by its name. */
const USED_FILE = "mcp-used.json";
const Used = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));
/** An agent that waits for a thread calls all the time. */
const USED_SAVED_EVERY = Duration.minutes(1);
const COMMAND_TIMEOUT = "30 seconds";

export interface McpConnectionsOptions {
  /** The server's folder. */
  readonly stateDir: string;
  /** Whether `stateDir` is where `hrmk` looks by itself. */
  readonly isDefaultStateDir: boolean;
  /** The folder with `hrmk`. */
  readonly bin: string;
  /** What the server is called in the settings of other apps, which is also the scheme of the links to this app. */
  readonly name: string;
  readonly home: string;
  /** The folders with the installed apps. */
  readonly applications: ReadonlyArray<string>;
  readonly commands: { readonly claude: string; readonly codex: string; readonly cursor: string };
  /** Where the apps say in it that their settings are elsewhere than usual. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** Quoted for a shell, unless it is plain. */
const quoted = (word: string): string => (/^[\w./:@%+=-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`);

const parseToml = (text: string): unknown => Bun.TOML.parse(text);
const parseJson = (text: string): unknown => (text.trim() === "" ? {} : JSON.parse(text));

const field = (value: unknown, key: string): unknown => (Predicate.isObject(value) ? value[key] : undefined);

/**
 * Lets other apps on this machine use hiramake over MCP: they run `hrmk mcp`, which finds the server by a file that is
 * there while the server runs. This also adds that command to the settings of the apps it knows.
 */
export class McpConnections extends Context.Service<
  McpConnections,
  {
    readonly list: Effect.Effect<Connections>;
    /** Adds hiramake to the app's own settings, or takes it out. All else in them stays. */
    setConnected(app: McpApp, connected: boolean): Effect.Effect<Connections, McpConnectionFailed>;
    /** An agent in the app of that name called. */
    used(name: string): Effect.Effect<void>;
  }
>()("hiramake/server/McpConnections") {
  static readonly layer = (options: McpConnectionsOptions) =>
    Layer.effect(
      McpConnections,
      Effect.gen(function* () {
        const { stateDir, bin, name, home, applications, commands, env } = options;
        const fs = yield* FileSystem.FileSystem;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const access = yield* CliAccess;
        const lock = yield* Semaphore.make(1);

        const command = join(bin, "hrmk");
        const place = options.isDefaultStateDir ? [] : ["--home", stateDir];
        const argsFor = (app: McpApp) => ["mcp", "--app", app, ...place];

        /** Never leaves half a file, nor one that others can read which could not before. */
        const replaceFile = Effect.fnUntraced(function* (path: string, text: string) {
          // A link stays one, as to a folder with the user's dotfiles.
          const target = yield* fs.realPath(path).pipe(Effect.orElseSucceed(() => path));
          const mode = yield* fs.stat(target).pipe(
            Effect.map((info) => info.mode & 0o777),
            Effect.orElseSucceed(() => 0o600),
          );
          const next = `${target}.${crypto.randomUUID()}.tmp`;
          yield* fs.writeFileString(next, text, { mode }).pipe(
            Effect.andThen(fs.rename(next, target)),
            Effect.onError(() => Effect.ignore(fs.remove(next))),
          );
        });

        const accessFile = join(stateDir, MCP_ACCESS_FILE);
        yield* Effect.acquireRelease(
          // One that a crash left could be readable by others.
          fs
            .remove(accessFile, { force: true })
            .pipe(
              Effect.andThen(
                replaceFile(
                  accessFile,
                  Schema.encodeSync(Schema.fromJsonString(McpAccessFile))({ ...access.app, scheme: name }),
                ),
              ),
            ),
          () => Effect.ignore(fs.remove(accessFile)),
        ).pipe(Effect.orDie);

        const usedFile = join(stateDir, USED_FILE);
        const lastUsed = new Map(
          Object.entries(
            yield* fs.readFileString(usedFile).pipe(
              Effect.flatMap(Schema.decodeEffect(Used)),
              Effect.orElseSucceed(() => ({})),
            ),
          ),
        );
        const savedAt = new Map<string, number>();
        const used = Effect.fnUntraced(
          function* (app: string) {
            const now = yield* Clock.currentTimeMillis;
            lastUsed.set(app, DateTime.formatIso(DateTime.makeUnsafe(now)));
            if (now - (savedAt.get(app) ?? -Infinity) < Duration.toMillis(USED_SAVED_EVERY)) return;
            savedAt.set(app, now);
            yield* replaceFile(usedFile, Schema.encodeSync(Used)(Object.fromEntries(lastUsed))).pipe(Effect.ignore);
          },
          Semaphore.withPermits(lock, 1),
        );

        const isThere = (path: string) => fs.exists(path).pipe(Effect.orElseSucceed(() => false));
        const hasApp = (app: string) =>
          Effect.map(
            Effect.filter(applications, (folder) => isThere(join(folder, `${app}.app`))),
            (folders) => folders.length > 0,
          );
        const which = (cli: string) => Bun.which(cli) ?? undefined;
        /** The command comes along in the app, where the user may not have it in the PATH. */
        const codexCommand = Effect.gen(function* () {
          const found = which(commands.codex);
          if (found !== undefined) return found;
          for (const folder of applications) {
            const bundled = join(folder, "Codex.app/Contents/Resources/codex");
            if (yield* isThere(bundled)) return bundled;
          }
          return undefined;
        });

        const isInstalled = (app: McpApp): Effect.Effect<boolean> => {
          switch (app) {
            case "claude-code":
              return Effect.sync(() => which(commands.claude) !== undefined);
            case "codex":
              return Effect.map(codexCommand, (found) => found !== undefined);
            case "cursor":
              return which(commands.cursor) === undefined ? hasApp("Cursor") : Effect.succeed(true);
            case "claude-desktop":
              return hasApp("Claude");
          }
        };

        const claudeHome = env.CLAUDE_CONFIG_DIR || home;
        const codexHome = env.CODEX_HOME || join(home, ".codex");
        /** Where each app has its MCP servers, how the file is written, and under which key they are. */
        const settingsOf = {
          "claude-code": { path: join(claudeHome, ".claude.json"), parse: parseJson, key: "mcpServers" },
          codex: { path: join(codexHome, "config.toml"), parse: parseToml, key: "mcp_servers" },
          cursor: { path: join(home, ".cursor/mcp.json"), parse: parseJson, key: "mcpServers" },
          "claude-desktop": {
            path: join(home, "Library/Application Support/Claude/claude_desktop_config.json"),
            parse: parseJson,
            key: "mcpServers",
          },
        } satisfies Record<McpApp, unknown>;

        const failed = (message: string) => new McpConnectionFailed({ message });
        const unreadable = (path: string) => () => failed(serverMessages()("mcp.settingsUnreadable", { path }));

        /** The app's settings; empty if it has none yet. */
        const readSettings = Effect.fnUntraced(function* (app: McpApp) {
          const { path, parse } = settingsOf[app];
          if (!(yield* fs.exists(path).pipe(Effect.mapError(unreadable(path))))) return {};
          const text = yield* fs.readFileString(path).pipe(Effect.mapError(unreadable(path)));
          const settings = yield* Effect.try({ try: () => parse(text), catch: unreadable(path) });
          return Predicate.isObject(settings) ? settings : yield* unreadable(path)();
        });

        /** What the app has under hiramake's name, if anything. */
        const entryOf = (app: McpApp) =>
          Effect.map(readSettings(app), (settings) => field(field(settings, settingsOf[app].key), name));

        /** One of another copy of hiramake, as before it was moved, is no connection to this. */
        const isOwn = (app: McpApp, entry: unknown): boolean =>
          field(entry, "command") === command && Bun.deepEquals(field(entry, "args"), argsFor(app));

        const runFor = Effect.fnUntraced(function* (app: McpApp, executable: string, args: ReadonlyArray<string>) {
          const appName = McpAppNames[app];
          // In no repository, whose settings it would take for the ones that are meant.
          const command = ChildProcess.make(executable, args, {
            cwd: tmpdir(),
            stdin: "ignore",
            forceKillAfter: "5 seconds",
          });
          const { exitCode, stdout, stderr } = yield* collectOutput(spawner, command).pipe(
            Effect.mapError((err) =>
              failed(serverMessages()("cli.execFailed", { name: appName, message: err.message })),
            ),
            Effect.timeoutOrElse({
              duration: COMMAND_TIMEOUT,
              orElse: () => Effect.fail(failed(serverMessages()("mcp.commandTimedOut", { name: appName }))),
            }),
          );
          if (exitCode !== 0) {
            return yield* failed(
              lastLines(stderr || stdout) || serverMessages()("mcp.commandFailed", { name: appName, code: exitCode }),
            );
          }
        });

        /** The file is the app's only way in. */
        const editSettings = Effect.fnUntraced(function* (app: McpApp, connected: boolean) {
          const { path, key } = settingsOf[app];
          const settings = yield* readSettings(app);
          const servers = field(settings, key) ?? {};
          if (!Predicate.isObject(servers)) return yield* unreadable(path)();
          const { [name]: _, ...others } = servers;
          const next = connected ? { ...others, [name]: { command, args: argsFor(app) } } : others;
          yield* fs.makeDirectory(join(path, ".."), { recursive: true }).pipe(
            Effect.andThen(replaceFile(path, `${JSON.stringify({ ...settings, [key]: next }, null, 2)}\n`)),
            Effect.mapError(({ message }) => failed(message)),
          );
        });

        const notInstalled = (app: McpApp) => failed(serverMessages()("mcp.notInstalled", { name: McpAppNames[app] }));

        const change = Effect.fnUntraced(function* (app: McpApp, connected: boolean) {
          const entry = yield* entryOf(app);
          if (connected ? isOwn(app, entry) : entry === undefined) return;
          switch (app) {
            case "claude-code": {
              const claude = which(commands.claude);
              if (claude === undefined) return yield* notInstalled(app);
              // It does not take a second one of the same name.
              if (entry !== undefined) yield* runFor(app, claude, ["mcp", "remove", "--scope", "user", name]);
              if (connected) {
                yield* runFor(app, claude, ["mcp", "add", "--scope", "user", name, "--", command, ...argsFor(app)]);
              }
              return;
            }
            case "codex": {
              const codex = yield* codexCommand;
              if (codex === undefined) return yield* notInstalled(app);
              yield* runFor(
                app,
                codex,
                connected ? ["mcp", "add", name, "--", command, ...argsFor(app)] : ["mcp", "remove", name],
              );
              return;
            }
            case "cursor":
            case "claude-desktop":
              return yield* editSettings(app, connected);
          }
        });

        const list = Effect.gen(function* () {
          const installed = yield* Effect.filter(McpApps, isInstalled);
          const apps = yield* Effect.forEach(installed, (app) =>
            entryOf(app).pipe(
              Effect.map((entry) => isOwn(app, entry)),
              // It is told once the user connects it.
              Effect.orElseSucceed(() => false),
              Effect.map((connected) => ({
                app,
                name: McpAppNames[app],
                connected,
                lastUsedAt: lastUsed.get(McpAppNames[app]) ?? null,
              })),
            ),
          );
          return { apps, command: [command, "mcp", ...place].map(quoted).join(" ") };
        });

        const setConnected = Effect.fn("McpConnections.setConnected")(
          function* (app: McpApp, connected: boolean) {
            yield* change(app, connected);
            return yield* list;
          },
          Semaphore.withPermits(lock, 1),
        );

        return McpConnections.of({ list, setConnected, used });
      }),
    );
}
