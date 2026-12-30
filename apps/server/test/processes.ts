import { openProcessTable } from "../src/host/processTable";

const table = openProcessTable();

/** Not one that has ended: that has its pid until its parent, or launchd in its place, has taken note of it. */
export const isRunning = (pid: number) => table.list().some((process) => process.pid === pid && process.usage !== null);
