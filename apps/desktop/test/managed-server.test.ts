import { beforeEach, expect, mock, test } from "bun:test";

/** What the app did, in order, and what the user answers in its dialogs. */
let log: Array<string> = [];
let answer = 0;
const handlers = new Map<string, (event: { preventDefault(): void }) => void>();

/** As Electron does it: a quit goes through unless a `before-quit` handler prevents it. */
const quit = () => {
  let prevented = false;
  handlers.get("before-quit")?.({ preventDefault: () => void (prevented = true) });
  if (!prevented) log.push("quit");
};

mock.module("electron", () => ({
  app: {
    on: (name: string, handler: (event: { preventDefault(): void }) => void) => handlers.set(name, handler),
    quit,
    relaunch: () => log.push("relaunch"),
  },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {
    showMessageBox: async ({ message }: { message: string }) => {
      log.push(message);
      return { response: answer };
    },
    showErrorBox: (title: string) => log.push(title),
  },
}));

const { runServer } = await import("../src/main/managedServer");

/** A server that says `count` threads are running, and ends with stdin, or when asked for `/crash`. */
const fakeServer = (count: number) => ({
  command: process.execPath,
  args: [
    "-e",
    `
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(req) {
      if (req.url.endsWith("/crash")) process.exit(1)
      return Response.json({ count: ${count} })
    } })
    console.log("HIRAMAKE_READY http://127.0.0.1:" + server.port)
    process.stdin.on("end", () => process.exit(0)).resume()
  `,
  ],
});

const until = async (entry: string) => {
  for (let i = 0; i < 200 && !log.includes(entry); i++) await Bun.sleep(20);
  expect(log).toContain(entry);
};

beforeEach(() => {
  log = [];
  answer = 0;
});

test("quitting stops the server without a question when no thread runs", async () => {
  await runServer(fakeServer(0), { onStay: () => log.push("stay") });
  quit();
  await until("quit");
  expect(log).toEqual(["quit"]);
});

test("quitting asks while threads run, and the user can stay", async () => {
  const { url } = await runServer(fakeServer(2), { onStay: () => log.push("stay") });
  answer = 1;
  quit();
  await until("stay");
  expect(log).toEqual(["エージェントが実行中です", "stay"]);
  expect((await fetch(url)).status).toBe(200);

  answer = 0;
  quit();
  await until("quit");
  expect(log.slice(2)).toEqual(["エージェントが実行中です", "quit"]);
});

test("a server that ends by itself is reported, and the app can start again", async () => {
  const { url } = await runServer(fakeServer(0), { onStay: () => {} });
  await fetch(`${url}/crash`).catch(() => {});
  await until("quit");
  expect(log).toEqual(["サーバーが停止しました", "relaunch", "quit"]);
});

test("a server that does not start ends the app with the reason", async () => {
  runServer({ command: "false", args: [] }, { onStay: () => {} }).catch(() => {});
  await until("quit");
  expect(log).toEqual(["サーバーを起動できませんでした", "quit"]);
});
