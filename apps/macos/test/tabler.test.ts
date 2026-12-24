import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyTablerIcons } from "../tabler";

test("the icons named in TablerIcon.swift are copied with the page's line width", async () => {
  const resources = await mkdtemp(join(tmpdir(), "hiramake-tabler-"));
  try {
    await copyTablerIcons(resources);
    expect((await readdir(resources)).sort()).toEqual([
      "tabler-filled-star.svg",
      "tabler-outline-chevron-right.svg",
      "tabler-outline-folder-plus.svg",
      "tabler-outline-folder.svg",
      "tabler-outline-plus.svg",
      "tabler-outline-settings.svg",
      "tabler-outline-trash.svg",
    ]);
    expect(await Bun.file(join(resources, "tabler-outline-folder.svg")).text()).toContain('stroke-width="1.5"');
  } finally {
    await rm(resources, { recursive: true, force: true });
  }
});
