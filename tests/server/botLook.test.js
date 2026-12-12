import assert from "node:assert/strict";
import test from "node:test";
import { lookOf } from "../../packages/bots/src/server/botList.js";

// A new bot's look as New bot gives it (botList.js lookOf, D-44): Mercbot's own cloud is always its orange, any other
// cloud one of the palette's colours.

test("Mercbot's own cloud is always its orange, whatever colour is sent", () => {
  assert.deepEqual(lookOf({ name: "Merc", shape: "mercbot", color: "#1E86FC" }), { name: "Merc", shape: "mercbot", color: "#FD690F" });
  assert.deepEqual(lookOf({ name: "Merc", shape: "mercbot" }), { name: "Merc", shape: "mercbot", color: "#FD690F" });
});

test("another cloud keeps the palette colour sent, read in any case", () => {
  assert.deepEqual(lookOf({ name: "Rota", shape: "storm", color: "#1e86fc" }), { name: "Rota", shape: "storm", color: "#1E86FC" });
});

test("a cloud of no known shape is the plain cloud", () => {
  assert.deepEqual(lookOf({ name: "Rota", shape: "square", color: "#1E86FC" }), { name: "Rota", shape: "cloud", color: "#1E86FC" });
});

test("a colour not in the palette is refused, saying to pick one", () => {
  assert.throws(() => lookOf({ name: "Rota", shape: "storm", color: "#123456" }), {
    statusCode: 400,
    code: "bots_colour_unknown",
    message: "Pick one of the colours."
  });
});
