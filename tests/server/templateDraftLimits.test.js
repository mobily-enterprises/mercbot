import assert from "node:assert/strict";
import test from "node:test";
import { createTemplateDrafts } from "../../packages/bots/src/server/templateDrafts.js";

// What drafting a template takes (templateDrafts.js, D-98): a description of at most 600 characters, and a draft to
// change of at most 60,000 as JSON. Past either, the person is told so (400, with its code) before the model is asked.
// The model is a stand-in that answers what isn't a template, so a request that reaches it ends in the drafting's own
// refusal after its two calls.

/** The drafting, with each model call kept in `calls`. */
function drafting() {
  const calls = [];
  const records = { homeTemplates: { tagsOf: async () => new Set() } };
  const meter = { track: async (_who, work) => work() };
  const write = async (system, messages) => {
    calls.push({ system, messages });
    return "Not a template.";
  };
  return { calls, drafts: createTemplateDrafts({ records, meter, summaryOf: async () => "", write }) };
}

const FAILED = { status: 422, code: "bots_template_draft_failed", message: "Couldn't write a template from that. Try different words." };

test("a new template's description past 600 characters is refused before the model is asked", async () => {
  const { calls, drafts } = drafting();
  await assert.rejects(drafts.draftTemplate({ purpose: "new", describe: "a".repeat(601) }, {}), {
    status: 400,
    code: "bots_template_draft_describe_too_long",
    message: "That's longer than 600 characters. Say it more briefly."
  });
  assert.equal(calls.length, 0);
  // 600 characters are taken, and asked of the model.
  await assert.rejects(drafts.draftTemplate({ purpose: "new", describe: "a".repeat(600) }, {}), FAILED);
  assert.equal(calls.length, 2);
});

test("a draft to change past 60,000 characters is refused before the model is asked", async () => {
  const { calls, drafts } = drafting();
  // A draft is measured as its five parts' JSON, as the drafting call reads it.
  const empty = JSON.stringify({ tag: "", description: "", greeting: "", instructions: "", skills: [] }).length;
  const draftOf = (length) => ({ instructions: "x".repeat(length - empty) });
  await assert.rejects(drafts.draftTemplate({ purpose: "change", draft: draftOf(60001), request: "Shorter." }, {}), {
    status: 400,
    code: "bots_template_draft_too_long",
    message: "That draft is too long to change. Shorten it first."
  });
  assert.equal(calls.length, 0);
  // 60,000 are taken, and asked of the model.
  await assert.rejects(drafts.draftTemplate({ purpose: "change", draft: draftOf(60000), request: "Shorter." }, {}), FAILED);
  assert.equal(calls.length, 2);
});
