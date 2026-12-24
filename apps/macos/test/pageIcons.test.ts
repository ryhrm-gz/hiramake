import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyPageIcons } from "../pageIcons";

test("the icons named in PageIcon.swift are copied from the page", async () => {
  const resources = await mkdtemp(join(tmpdir(), "hiramake-icons-"));
  try {
    await copyPageIcons(resources);
    expect((await readdir(resources)).sort()).toEqual([
      "icon-alert-triangle.svg",
      "icon-arrow-down.svg",
      "icon-arrow-up.svg",
      "icon-bell.svg",
      "icon-bolt.svg",
      "icon-check.svg",
      "icon-chevron-down.svg",
      "icon-chevron-left.svg",
      "icon-chevron-right.svg",
      "icon-close.svg",
      "icon-cloud-upload.svg",
      "icon-code.svg",
      "icon-copy.svg",
      "icon-cube.svg",
      "icon-file-diff.svg",
      "icon-file.svg",
      "icon-folder-plus.svg",
      "icon-folder.svg",
      "icon-git-branch.svg",
      "icon-git-commit.svg",
      "icon-git-merge.svg",
      "icon-git-pull-request.svg",
      "icon-history.svg",
      "icon-maximize.svg",
      "icon-message.svg",
      "icon-minimize.svg",
      "icon-panel-left.svg",
      "icon-panel-right.svg",
      "icon-play-circle.svg",
      "icon-play.svg",
      "icon-plus.svg",
      "icon-quote.svg",
      "icon-settings.svg",
      "icon-sparkles.svg",
      "icon-stack.svg",
      "icon-star.svg",
      "icon-terminal.svg",
      "icon-trash.svg",
      "icon-wand.svg",
    ]);
  } finally {
    await rm(resources, { recursive: true, force: true });
  }
});
