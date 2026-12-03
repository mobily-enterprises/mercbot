import assert from "node:assert/strict";
import test from "node:test";
import { BOT_PALETTE, BRAND_COLOR } from "../../packages/bots/src/server/botPalette.js";
import { MAIN_BOT } from "../../packages/bots/src/server/mainBot.js";
import { BOT_PALETTE as SHOWN_PALETTE, BRAND_ORANGE, ONBOARDING_BLACK } from "../../src/theme/palettes.js";

// The bot palette: the server accepts exactly the colours the new bot dialog offers, in the same order,
// and Mercbot's own cloud keeps the brand orange (D-44).
test("the server's bot palette is the one the client shows", () => {
  assert.deepEqual([...BOT_PALETTE], SHOWN_PALETTE.map((entry) => entry.color));
  assert.equal(BRAND_COLOR, BRAND_ORANGE);
});

// The home's main bot is drawn in the onboarding black, a content colour the client keeps (ui-style.md section 1).
test("the main bot's colour is the client's onboarding black", () => {
  assert.equal(MAIN_BOT.color, ONBOARDING_BLACK);
});
