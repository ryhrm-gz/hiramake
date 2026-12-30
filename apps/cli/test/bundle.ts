import { join } from "node:path";

/**
 * Puts `hrmk` into one file in `dir`, and gives its path. The tests run it dozens of times, and from there it starts in
 * less than half the time.
 */
export const bundleHrmk = async (dir: string) => {
  const { outputs } = await Bun.build({
    entrypoints: [join(import.meta.dir, "../src/main.ts")],
    target: "bun",
    outdir: dir,
    naming: "hrmk.js",
  });
  return outputs[0]!.path;
};
