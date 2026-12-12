import assert from "node:assert/strict";
import test from "node:test";
import { HOME_TILES, ON_IDENTITY } from "../../src/theme/palettes.js";

// A home's tile in the home switcher (D-36, src/theme/palettes.js): its white initial (ON_IDENTITY) on each of the
// tiles' colours reads at 4.5:1 or more, WCAG's minimum for text of its size.

/** WCAG's contrast ratio of two #RRGGBB colours. */
function contrast(one, two) {
  const luminance = (hex) => {
    const [red, green, blue] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
      .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [light, dark] = [luminance(one), luminance(two)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

test("each home tile's colour gives its white initial 4.5:1 or more", () => {
  const faint = HOME_TILES.filter((colour) => contrast(colour, ON_IDENTITY) < 4.5).map((colour) => `${colour} ${contrast(colour, ON_IDENTITY).toFixed(2)}:1`);
  assert.deepEqual([HOME_TILES.length, ON_IDENTITY, faint], [8, "#FFFFFF", []]);
});
