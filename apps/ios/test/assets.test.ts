import { expect, test } from "bun:test";
import { join } from "node:path";
import { generatedFiles } from "../assets";

const app = join(import.meta.dir, "../App");

test("the app's colors, icons and logos are the page's (bun run assets in apps/ios writes them)", async () => {
  const files = await generatedFiles();
  const there = Array.from(new Bun.Glob("Assets.xcassets/**/*").scanSync(app)).toSorted();
  expect(there).toEqual(
    Array.from(files.keys())
      .filter((path) => path.startsWith("Assets"))
      .toSorted(),
  );
  for (const [path, content] of files) {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    expect(Bun.deepEquals(await Bun.file(join(app, path)).bytes(), bytes), path).toBe(true);
  }
});
