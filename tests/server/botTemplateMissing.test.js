import assert from "node:assert/strict";
import test from "node:test";
import { templateOf } from "../../packages/bots/src/server/botTemplate.js";

// The template a bot points at (D-98), when it isn't there: a library template Mercbot no longer has, or a home template
// the home's records don't find. Either is Mercbot's own fault, never the person's: 500 bots_template_missing, naming
// the bot and what it points at. The home's templates are the edge, a stand-in answering as records.homeTemplates.find.

test("a bot on a library template Mercbot doesn't have is refused as missing its template", async () => {
  const row = { name: "Pantry", library_template: "no-such-template" };
  await assert.rejects(templateOf(row, { find: async () => assert.fail("a library template isn't looked up in the home") }, {}), {
    statusCode: 500,
    code: "bots_template_missing",
    message: "Pantry points at Mercbot's template no-such-template, which isn't there."
  });
});

test("a bot on a home template its home doesn't have is refused as missing its template", async () => {
  const asked = [];
  const row = { name: "Pantry", library_template: null, home_template_id: 42 };
  await assert.rejects(templateOf(row, { find: async (id) => (asked.push(id), null) }, {}), {
    statusCode: 500,
    code: "bots_template_missing",
    message: "Pantry points at its home's template, which isn't there."
  });
  assert.deepEqual(asked, ["42"]);
});

test("a bot on no template yet has none", async () => {
  assert.equal(await templateOf({ name: "Pantry", library_template: null, home_template_id: null }, { find: async () => assert.fail("nothing to find") }, {}), null);
});
