import { expect, test } from "bun:test";
import { lineIndexAt } from "../src/components/code/lib/FollowLineDrag";
import { computeLineAnchor } from "../src/components/comment/lib/FollowLines";

const baseViewport = {
  viewTop: 40,
  viewBottom: 440,
  viewLeft: 100,
  viewRight: 700,
  scrollTop: 0,
  padTop: 4,
  gutterWidth: 64,
  rowHeight: 20,
};

test("computeLineAnchor anchors right beside the gutter on the last picked line", () => {
  expect(computeLineAnchor({ ...baseViewport, to: 5 })).toEqual({
    left: 172,
    top: 124,
    height: 20,
    room: 528,
    dock: "line",
    place: "below",
  });
});

test("computeLineAnchor flips above when the picked line is near the bottom of the viewport", () => {
  // Line 19: top = 40 + 4 + 18*20 = 404, bottom = 424; 424 + 40 > 440 => flips above
  expect(computeLineAnchor({ ...baseViewport, to: 19 })).toEqual({
    left: 172,
    top: 404,
    height: 20,
    room: 528,
    dock: "line",
    place: "above",
  });
});

test("computeLineAnchor docks at the top or bottom edge when picked lines scroll out of view", () => {
  // Scrolled down past line 5 -> docks at top edge
  expect(computeLineAnchor({ ...baseViewport, scrollTop: 300, to: 5 })).toEqual({
    left: 172,
    top: 48,
    height: 32,
    room: 528,
    dock: "above",
    place: "docked",
  });

  // Picked line 50 is far below the viewport -> docks at bottom edge
  expect(computeLineAnchor({ ...baseViewport, scrollTop: 0, to: 50 })).toEqual({
    left: 172,
    top: 400,
    height: 32,
    room: 528,
    dock: "below",
    place: "docked",
  });
});

test("lineIndexAt maps pointer coordinates in a virtualized viewport to 1-based lines", () => {
  const opts = { viewportTop: 40, scrollTop: 200, padTop: 4, rowHeight: 20, lineCount: 50 };
  // clientY = 44 -> y = 200 -> line 11
  expect(lineIndexAt({ ...opts, clientY: 44 })).toBe(11);
  // clientY = 84 -> y = 240 -> line 13
  expect(lineIndexAt({ ...opts, clientY: 84 })).toBe(13);
  // Clamps above first line and past last line
  expect(lineIndexAt({ ...opts, scrollTop: 0, clientY: 0 })).toBe(1);
  expect(lineIndexAt({ ...opts, scrollTop: 900, clientY: 500 })).toBe(50);
});
