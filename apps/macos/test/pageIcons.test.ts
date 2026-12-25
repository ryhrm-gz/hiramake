import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyPageIcons } from "../pageIcons";

test("the icons named in PageIcon.swift are copied from the page", async () => {
  const resources = await mkdtemp(join(tmpdir(), "hiramake-icons-"));
  try {
    await copyPageIcons(resources);
    const swift = await Bun.file(join(import.meta.dir, "../Sources/hiramake/Window/PageIcon.swift")).text();
    expect(await readdir(resources)).toHaveLength(swift.match(/^ {2}case /gm)!.length);
  } finally {
    await rm(resources, { recursive: true, force: true });
  }
});
