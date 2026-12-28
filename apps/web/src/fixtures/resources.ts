/** Resource fixtures: processes of `sampleWorkspace`, and Layers that give them. */
import type { ResourceOwner, ResourceProcess } from "@hiramake/protocol";
import { Effect } from "effect";
import { CommandError } from "../services/Commands";
import { LiveResources } from "../services/ResourceQueries";
import { FEAT_WORKTREE, FIXTURE_CWD } from "./workspace";

export const makeProcess = (
  pid: number,
  name: string,
  owner: ResourceOwner,
  { cpu = 0, mb = 10, ...overrides }: Partial<ResourceProcess> & { readonly cpu?: number; readonly mb?: number } = {},
): ResourceProcess => ({
  pid,
  parentPid: null,
  name,
  args: "",
  owner,
  usage: { cpuPercent: cpu, memoryBytes: Math.round(mb * 1024 * 1024) },
  ...overrides,
});

const app = (part: "window" | "server" | "helper") => ({ _tag: "App", part }) as const;
const feat = { _tag: "Thread", threadId: "t-feat" } as const;
const main = { _tag: "Thread", threadId: "t-main" } as const;
const terminal = { _tag: "Terminal", terminalId: "terminal-1", cwd: FIXTURE_CWD, run: null } as const;

export const sampleProcesses: ReadonlyArray<ResourceProcess> = [
  makeProcess(100, "hiramake", app("window"), { cpu: 1.4, mb: 96 }),
  makeProcess(101, "hiramake-server", app("server"), { parentPid: 100, cpu: 2.1, mb: 148, args: "--ui ui --bin bin" }),
  makeProcess(110, "com.apple.WebKit.WebContent", app("helper"), { cpu: 6.3, mb: 212 }),
  makeProcess(111, "com.apple.WebKit.GPU", app("helper"), { cpu: 3.2, mb: 74 }),
  makeProcess(112, "com.apple.WebKit.Networking", app("helper"), { mb: 9.4 }),
  makeProcess(200, "claude", feat, { parentPid: 101, cpu: 18.6, mb: 412, args: "--output-format stream-json" }),
  makeProcess(201, "zsh", feat, { parentPid: 200, mb: 2.1, args: "-c bun test apps/desktop" }),
  makeProcess(202, "bun", feat, { parentPid: 201, cpu: 243.8, mb: 1340, args: "test apps/desktop" }),
  makeProcess(210, "claude", main, { parentPid: 101, cpu: 0.2, mb: 387, args: "--output-format stream-json" }),
  makeProcess(300, "zsh", terminal, { parentPid: 101, mb: 3.8 }),
  makeProcess(301, "node", terminal, {
    parentPid: 300,
    cpu: 4.5,
    mb: 286,
    args: "/Users/me/src/hiramake/apps/web/node_modules/.bin/rsbuild dev --port 3000 --config rsbuild.config.ts",
  }),
  makeProcess(302, "sudo", terminal, { parentPid: 300, usage: null, args: "" }),
  makeProcess(400, "node", { _tag: "Worktree", path: FEAT_WORKTREE }, { cpu: 0.1, mb: 164, args: "server.js" }),
];

export const resourcesLayer = (processes: ReadonlyArray<ResourceProcess> = sampleProcesses) =>
  LiveResources.toLayer(() => Effect.succeed(processes));

export const resourcesLoadingLayer = LiveResources.toLayer(() => Effect.never);

export const resourcesFailingLayer = (message: string) =>
  LiveResources.toLayer(() => Effect.fail(new CommandError({ message })));
