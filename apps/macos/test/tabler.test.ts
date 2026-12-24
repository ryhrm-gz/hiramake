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
      "tabler-outline-arrow-down.svg",
      "tabler-outline-arrow-up.svg",
      "tabler-outline-blockquote.svg",
      "tabler-outline-bolt.svg",
      "tabler-outline-check.svg",
      "tabler-outline-chevron-down.svg",
      "tabler-outline-chevron-right.svg",
      "tabler-outline-cloud-upload.svg",
      "tabler-outline-cube.svg",
      "tabler-outline-file.svg",
      "tabler-outline-folder-plus.svg",
      "tabler-outline-folder.svg",
      "tabler-outline-git-commit.svg",
      "tabler-outline-git-merge.svg",
      "tabler-outline-git-pull-request.svg",
      "tabler-outline-plus.svg",
      "tabler-outline-settings.svg",
      "tabler-outline-trash.svg",
      "tabler-outline-wand.svg",
      "tabler-outline-x.svg",
    ]);
    expect(await Bun.file(join(resources, "tabler-outline-folder.svg")).text()).toContain('stroke-width="1.5"');
  } finally {
    await rm(resources, { recursive: true, force: true });
  }
});
