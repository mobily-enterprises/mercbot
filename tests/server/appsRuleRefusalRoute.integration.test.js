import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { ownerMember } from "../support/homeMembers.mjs";

// A rule on an app's table (D-139) refuses a record's change sent to the Data tab's route in its own words: the route
// answers 400 with apps_rule_refused and the rule's message, and the record keeps its value. The home has the browser
// fixtures' Leads (tests/support/fixtures.mjs): its table, one lead, and its published rule that a score is at most 100.

const RULE = {
  key: "lead_rules", kind: "rule", summary: "Scores are at most 100", settings: { table: "leads" },
  code: "async function main({ record }) { if (record.score > 100) return { refuse: 'A score is at most 100.' }; return {} }",
  tests: [{ name: "too high", input: { record: { name: "X", score: 101 } }, expect: { refuse: "A score is at most 100." } }]
};

/** A home with Leads published with its rule, Fay Moss's lead (score 30) in it, and its owner's browser. */
async function leadsHome(context) {
  const home = await appsHome(context, { slug: "rule-route" });
  await ownerMember(home);
  const person = { type: "person", id: home.userId, name: "Pat" };
  const { registry, gate, apps, scripts } = home.apps;
  await registry.createTable(person, { key: "leads", fields: [{ key: "name", type: "text", required: true }, { key: "score", type: "number" }] }, home.options);
  const fay = await gate.create(home.ctx(person), "leads", { name: "Fay Moss", score: 30 });
  const leads = await apps.createApp(person, { name: "Leads" }, home.options);
  assert.deepEqual((await scripts.save(person, leads.slug, RULE, home.options)).errors, []);
  await apps.publish(person, leads.slug, {}, home.options);
  const owner = home.browser({ member: { userId: home.userId, workspace: home.workspace } });
  const score = (await registry.loadTables(home.options)).find((table) => table.key === "leads").fields.find((field) => field.key === "score").id;
  return { home, person, fay, owner, score, records: `/api/w/${home.workspace.slug}/app-data/tables/leads/records` };
}

test("a score over 100 sent to a record's route is refused with apps_rule_refused and the rule's words", async (context) => {
  const { owner, fay, records } = await leadsHome(context);
  const refused = await owner("PATCH", `${records}/${fay.id}`, { values: { score: 150 } });
  assert.deepEqual([refused.status, refused.body.code, refused.body.error], [400, "apps_rule_refused", "A score is at most 100."]);
});

test("a record a rule refused keeps its value", async (context) => {
  const { home, person, owner, fay, score, records } = await leadsHome(context);
  await owner("PATCH", `${records}/${fay.id}`, { values: { score: 150 } });
  assert.equal((await home.apps.gate.get(home.ctx(person), "leads", fay.id))[score], 30);
});
