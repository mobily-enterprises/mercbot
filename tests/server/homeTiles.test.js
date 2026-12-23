import assert from "node:assert/strict";
import test from "node:test";
import { __testables } from "../../packages/apps/src/shared/theme/index.js";
import { HOME_TILES, ON_IDENTITY } from "../../src/theme/palettes.js";

// WCAG's contrast ratio of two #RRGGBB colours, as the product works it out.
const { contrast } = __testables;

// A home's tile in the home switcher (D-36, src/theme/palettes.js): its white initial (ON_IDENTITY) on each of the
// tiles' colours reads at 4.5:1 or more, WCAG's minimum for text of its size.

test("each home tile's colour gives its white initial 4.5:1 or more", () => {
  const faint = HOME_TILES.filter((colour) => contrast(colour, ON_IDENTITY) < 4.5).map((colour) => `${colour} ${contrast(colour, ON_IDENTITY).toFixed(2)}:1`);
  assert.deepEqual([HOME_TILES.length, ON_IDENTITY, faint], [8, "#FFFFFF", []]);
});
