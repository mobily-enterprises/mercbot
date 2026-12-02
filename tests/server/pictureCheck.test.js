import assert from "node:assert/strict";
import test from "node:test";
import { CLAIM_CHECKS } from "../../packages/bots/src/server/replyChecks.js";

// The picture check sends back a reply that speaks of a picture none was made for. In production (1 Dec) it sent back
// the Builder's reply to an app brief that said "image allowed" and "versions under each item": no picture was asked.
const run = { tools: {}, picturesOn: true, madePicture: () => false, attempted: [], after: [], savedFiles: () => [], showsCard: () => false, tabsSeen: () => null, webFinished: () => false };
const checks = (text, about) => CLAIM_CHECKS.map((check) => check(run, text, about)).filter(Boolean);

test("an app brief speaking of images and versions isn't a picture asked for", () => {
  const brief = "Stream types, each with its limits: text-only, image allowed. Versions stay under each item, the one with images.";
  assert.deepEqual(checks("I'll build the tables first: items, and their versions for each stream.", brief), []);
});

test("asking for versions or an image of something still is, and a reply claiming them without one goes back", () => {
  for (const asked of ["Make me three versions of the poster", "Can you create an image of a cat?", "Draw me a dragon"]) {
    assert.deepEqual(checks("Here are three versions, in different styles.", asked), [
      "(Check from Mercbot: your reply talks about a picture, but you didn't call make_picture in this reply, so no picture is shown. " +
        "If the person wants a picture, call make_picture now; otherwise answer again without saying a picture is shown.)"
    ], asked);
  }
});
