import { app, BrowserWindow, dialog } from "electron";
import { type ServerCommand, type ServerConnection, startServer } from "./serverProcess";

/** How many threads have a turn running; none if the server does not answer. */
const countRunningThreads = async ({ url, token }: ServerConnection): Promise<number> => {
  try {
    const response = await fetch(`${url}/threads/running`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(2_000),
    });
    return response.ok ? ((await response.json()) as { readonly count: number }).count : 0;
  } catch {
    return 0;
  }
};

const confirmQuit = async (count: number): Promise<boolean> => {
  const { response } = await dialog.showMessageBox({
    type: "warning",
    message: "エージェントが実行中です",
    detail: `hiramake を終了すると、実行中の ${count} 件のスレッドが中断されます。`,
    buttons: ["終了", "キャンセル"],
    defaultId: 1,
    cancelId: 1,
  });
  return response === 0;
};

/**
 * Runs the server for as long as the app runs, and gives where it listens. Quitting asks first if threads are
 * running, then waits until the server has ended them. `onStay` runs when the user chose not to quit after all.
 */
export const runServer = (command: ServerCommand, { onStay }: { readonly onStay: () => void }) => {
  const server = startServer(command);
  let state: "running" | "quitting" | "stopped" = "running";
  /** Null until the server listens: before that no thread can be running. */
  let connection: ServerConnection | null = null;
  server.connection.then(
    (value) => {
      connection = value;
    },
    () => {},
  );

  app.on("before-quit", (event) => {
    if (state === "stopped") return;
    event.preventDefault();
    if (state === "quitting") return;
    state = "quitting";
    void (async () => {
      const running = connection === null ? 0 : await countRunningThreads(connection);
      if (running > 0 && !(await confirmQuit(running))) {
        state = "running";
        return onStay();
      }
      for (const win of BrowserWindow.getAllWindows()) win.hide();
      await server.stop();
      state = "stopped";
      app.quit();
    })();
  });

  void server.exited.then(async () => {
    if (state !== "running") return;
    state = "stopped";
    const failure = await server.connection.then(
      () => null,
      (error: Error) => error.message,
    );
    if (failure !== null) {
      dialog.showErrorBox("サーバーを起動できませんでした", failure);
      return app.quit();
    }
    const { response } = await dialog.showMessageBox({
      type: "error",
      message: "サーバーが停止しました",
      detail: "続けるには hiramake を再起動してください。",
      buttons: ["再起動", "終了"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) app.relaunch();
    app.quit();
  });

  return server.connection;
};
