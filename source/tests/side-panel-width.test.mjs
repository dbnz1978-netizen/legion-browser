import test from "node:test";
import assert from "node:assert/strict";
import {
  clampSidePanelWidth,
  SIDE_PANEL_DEFAULT_WIDTH
} from "../dist/main/side-panel/side-panel-width.js";

test("side panel width is clamped to the allowed range", () => {
  assert.equal(clampSidePanelWidth(320, 1440), 320);
  assert.equal(clampSidePanelWidth(1, 1440), 240);
  assert.equal(clampSidePanelWidth(9999, 1440), 1080);
  assert.equal(clampSidePanelWidth(9999, 1120), 760);
  assert.equal(clampSidePanelWidth(Number.NaN, 1440), SIDE_PANEL_DEFAULT_WIDTH);
  assert.equal(clampSidePanelWidth(333.6, 1440), 334);
});
