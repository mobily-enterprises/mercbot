import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { templateProblems } from "../../packages/apps/src/server/appCatalogue.js";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { TEMPLATES_DIR } from "../../packages/bots/src/server/templateResults.js";
import { templateFiles } from "../../packages/bots/src/server/templates.js";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// Who reaches a ready-made app's records (D-138, amended 2026-12-23): a template keeps a table to the home's owners and
// admins from the start (`access: "managers"`), and its bots' tables are kept so too, whichever comes first, while the
// tables members work in themselves (asking for time off, ticking their onboarding steps) stay the home's; a public
// app lists no private table for visitors; and a person field that says whose a record is stays the acting person's
// unless an owner or admin names someone else, a bot acting only for the person it works for (`actor.for`).
const { TEMPLATES } = __testables;
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

const kept = (tables) => tables.filter((table) => typeof table === "object" && table.access === "managers").map((table) => table.key);

test("the ready-made apps keep staff's private details and hiring to the home's owners and admins", () => {
  const named = TEMPLATES.flatMap((template) => kept(template.tables).map((key) => `${template.key}: ${key}`)).sort();
  assert.deepEqual(named, ["hiring: candidates", "hiring: job_openings", "staff: staff_private"]);
});

test("Leave requests and New starter onboarding say their tables are the home's until an owner or admin narrows them", () => {
  const described = (key) => TEMPLATES.find((template) => template.key === key).description;
  assert.equal(described("leave"), "People ask for time off; someone approves or declines it. Everyone in the home sees the requests, sick leave included, until an owner or admin narrows who can see them.");
  assert.equal(described("onboarding"), "Each new starter's checklist, from before day one to the end of the first month, and who does each step. Everyone in the home sees the starters and their steps, until an owner or admin narrows who can see them.");
});

test("a bot's table its app keeps to owners and admins is kept so by the bot too, whichever is added first", () => {
  const managed = new Set(TEMPLATES.flatMap((template) => kept(template.tables)));
  const named = [];
  for (const file of templateFiles()) {
    const template = JSON.parse(readFileSync(path.join(TEMPLATES_DIR, file), "utf8"));
    for (const own of (template.tables || []).filter((table) => typeof table === "object")) {
      if (managed.has(own.key)) assert.equal(own.access, "managers", `${file}: ${own.key} is kept to owners and admins in its app`);
      if (own.access) named.push(`${file}: ${own.key}`);
    }
  }
  assert.deepEqual(named.sort(), ["recruiting-coordinator.json: candidates", "recruiting-coordinator.json: job_openings"]);
});

test("a template's table is everyone's or kept to owners and admins, and nothing else", async () => {
  const template = {
    key: "notes_kept",
    name: "Notes kept",
    definition: { home: "main", screens: { main: { title: "Notes", content: [{ type: "text", value: "Notes" }] } } },
    tables: [{ key: "notes", access: "people", fields: [{ key: "text", type: "text" }] }]
  };
  const checks = { checkScript: () => ({ errors: [] }), runTests: async () => [] };
  assert.deepEqual(await templateProblems(template, checks), [
    { where: "table notes", message: 'its access is "managers" (the home\'s owners and admins alone), or none for everyone' }
  ]);
  assert.deepEqual(await templateProblems({ ...template, tables: [{ ...template.tables[0], access: "managers" }] }, checks), []);
});

test("a public app can't list a private table for its visitors", () => {
  const leads = (access) => ({
    id: "t_leads", key: "leads", label: "Leads", access, obsolete: false,
    fields: [{ id: "f_name", key: "name", label: "Name", type: "text", options: {}, obsolete: false }]
  });
  const definition = {
    home: "ask",
    public: { home: "ask", tables: { leads: { can: ["create"], write: ["name"] } } },
    screens: { ask: { public: true, content: [{ type: "form", table: "leads", fields: ["name"] }] } }
  };
  const said = (access) => checkApp(definition, [leads(access)]).filter((error) => error.path === "public.tables.leads").map((error) => error.message);
  assert.deepEqual(said(null), []);
  assert.deepEqual(said({ read: "managers", change: "managers", people: [] }), [
    "Leads is private (only owners and admins may see it): a public app's visitors can't reach it. Leave it out, or let everyone in the home see it first."
  ]);
  assert.deepEqual(said({ read: "people", change: "people", people: ["4", "5"] }), [
    "Leads is private (only owners, admins and 2 people may see it): a public app's visitors can't reach it. Leave it out, or let everyone in the home see it first."
  ]);
  assert.deepEqual(said({ read: "everyone", change: "managers", people: [] }), [], "a table everyone reads, only managers change, stays listable");
});

const member = { type: "person", id: "3", name: "Kim", role: "member", for: { id: "3", name: "Kim", role: "member" } };
const owner = { type: "person", id: "1", name: "Pat", role: "owner", for: { id: "1", name: "Pat", role: "owner" } };
const membersBot = { type: "bot", id: "7", name: "Sage", role: "bot", for: { id: "3", name: "Kim", role: "member" } };
const rule = (template, script, input) => runTemplateScript(pool, template, script, { input, records: {} }).then(({ value }) => value);

for (const [template, script, field, refusal] of [
  ["study", "learner_is_its_maker", "learner", "A course is for whoever makes it: only an owner or admin of this home makes one for someone else."],
  ["learn_to_program", "learner_is_its_maker", "learner", "A course is made for whoever asks for it: only an owner or admin of this home makes one for someone else."],
  ["room_bookings", "booked_by_its_maker", "booked_by", "A booking is in the name of whoever makes it: only an owner or admin of this home books a room for someone else."]
]) {
  test(`${template}'s ${field} is the acting person's unless an owner or admin names someone else`, async () => {
    assert.deepEqual(await rule(template, script, { action: "create", record: { [field]: "2" }, actor: member }), { refuse: refusal }, "a member naming another");
    assert.deepEqual(await rule(template, script, { action: "create", record: { [field]: "2" }, actor: membersBot }), { refuse: refusal }, "a member's bot naming another");
    assert.deepEqual(await rule(template, script, { action: "update", record: { [field]: "3" }, previous: { [field]: "2" }, actor: member }), { refuse: refusal }, "taking over another's");
    assert.deepEqual(await rule(template, script, { action: "create", record: { [field]: "3" }, actor: membersBot }), {}, "a bot naming its person");
    assert.deepEqual(await rule(template, script, { action: "create", record: { [field]: "2" }, actor: owner }), {}, "an owner naming anyone");
  });
}
