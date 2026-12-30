import { setDefaultTimeout } from "bun:test";

// For each test, also when only some files run: on a busy machine a test takes several times as long.
setDefaultTimeout(15_000);
