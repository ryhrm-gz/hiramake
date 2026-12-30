/**
 * What `Contents/Helpers/hiramake-server` runs: the server, or `hrmk` if that is the first argument. They are one
 * executable since each has the whole runtime in it, and only the one that is asked for is loaded.
 */
if (process.argv[2] === "hrmk") {
  // Both read the arguments as if they were run by themselves.
  process.argv.splice(2, 1);
  await import("../cli/src/main");
} else {
  await import("../server/src/main");
}

export {};
