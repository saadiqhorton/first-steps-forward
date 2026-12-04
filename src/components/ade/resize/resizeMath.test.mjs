import assert from "node:assert/strict";
import test from "node:test";
import {
  clampSize,
  edgeSign,
  keyboardDelta,
  paneBounds,
  parseStoredSize,
  shouldCollapse,
  sizeFromDrag,
} from "./resizeMath.mjs";

test("a handle on the pane's left or top edge grows the pane when dragged back", () => {
  assert.equal(edgeSign("left"), -1);
  assert.equal(edgeSign("top"), -1);
  assert.equal(edgeSign("right"), 1);
  assert.equal(edgeSign("bottom"), 1);
  // Right pane, seam at x=1000: dragging the seam to 800 grows it by 200.
  assert.equal(sizeFromDrag(500, 1000, 800, "left"), 700);
  assert.equal(sizeFromDrag(500, 1000, 1100, "left"), 400);
  // Left list, seam at its right edge: dragging right grows it.
  assert.equal(sizeFromDrag(300, 300, 360, "right"), 360);
  // Bottom pane, seam on its top edge: dragging up grows it.
  assert.equal(sizeFromDrag(200, 500, 400, "top"), 300);
});

test("a drag's direction never depends on earlier drags", () => {
  // Alternate directions from each committed size, as four drags in a row would.
  let size = 600;
  let seam = 1200;
  for (const move of [-200, -200, 300, -150]) {
    const next = sizeFromDrag(size, seam, seam + move, "left");
    assert.equal(Math.sign(next - size), -Math.sign(move));
    size = next;
    seam += move;
  }
  assert.equal(size, 850);
});

test("clamp keeps the size in bounds and falls back for non-finite values", () => {
  assert.equal(clampSize(50, 100, 400), 100);
  assert.equal(clampSize(500, 100, 400), 400);
  assert.equal(clampSize(250, 100, 400), 250);
  assert.equal(clampSize(Number.NaN, 100, 400, 300), 300);
  assert.equal(clampSize(Number.POSITIVE_INFINITY, 100, 400, 300), 300);
  // A container too small for both floors keeps the pane's own minimum.
  assert.equal(clampSize(250, 300, 120), 300);
  assert.equal(clampSize(900, 300, Number.POSITIVE_INFINITY), 900);
});

test("bounds keep the main column's floor and ignore an unmeasured container", () => {
  // 1856 px shell: main keeps 480 px plus a 1 px seam.
  assert.deepEqual(paneBounds(1856, { min: 300, reserve: 481 }), { min: 300, max: 1375 });
  assert.deepEqual(paneBounds(1856, { min: 240, max: 440, reserve: 361 }), { min: 240, max: 440 });
  assert.deepEqual(paneBounds(600, { min: 240, max: 440, reserve: 361 }), { min: 240, max: 240 });
  assert.deepEqual(paneBounds(0, { min: 300, reserve: 481 }), {
    min: 300,
    max: Number.POSITIVE_INFINITY,
  });
  assert.deepEqual(paneBounds(0, { min: 200, max: 420 }), { min: 200, max: 420 });
});

test("a collapsible pane collapses only below half its minimum", () => {
  assert.equal(shouldCollapse(149, 300), true);
  assert.equal(shouldCollapse(150, 300), false);
  assert.equal(shouldCollapse(-40, 300), true);
});

test("stored sizes must be positive finite numbers", () => {
  assert.equal(parseStoredSize("512"), 512);
  assert.equal(parseStoredSize("512.5"), 512.5);
  for (const raw of [null, undefined, "", "abc", "0", "-20", "Infinity", "NaN"]) {
    assert.equal(parseStoredSize(raw), null, String(raw));
  }
});

test("arrow keys move the seam 16 px along the handle's axis", () => {
  assert.equal(keyboardDelta("ArrowLeft", "x", "left"), 16);
  assert.equal(keyboardDelta("ArrowRight", "x", "left"), -16);
  assert.equal(keyboardDelta("ArrowLeft", "x", "right"), -16);
  assert.equal(keyboardDelta("ArrowUp", "y", "top"), 16);
  assert.equal(keyboardDelta("ArrowDown", "y", "top"), -16);
  assert.equal(keyboardDelta("ArrowUp", "x", "left"), null);
  assert.equal(keyboardDelta("ArrowLeft", "y", "top"), null);
  assert.equal(keyboardDelta("Enter", "x", "left"), null);
});
