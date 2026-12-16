import assert from "node:assert/strict";
import test from "node:test";
import { commonKnowledgeRefusal } from "../../packages/bots/src/server/botActions.js";

// What the home's common knowledge refuses before any card (D-113): nine or more digits in a run, a phone or card
// number, wherever it is in the text. commonKnowledge.integration.test.js has the card and the entries.
const CONTACT = "That has contact or card details, which never go in the home's common knowledge. Leave them out.";

test("a phone number written right after a date is refused, as one written alone is", () => {
  assert.equal(commonKnowledgeRefusal("On 2026-12-24 0412 345 678 is the caterer"), CONTACT);
});
