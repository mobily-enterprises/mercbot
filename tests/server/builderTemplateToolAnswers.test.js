import assert from "node:assert/strict";
import test from "node:test";
import { buildBuilderTemplateTools } from "../../packages/bots/src/server/builderTemplateTools.js";

// The Builder's template tools' answers (D-35, D-162, D-175): template_compare cuts a changed part too long for a turn
// to read, and template_install and template_update say when the draft needs fixing or its tests fail, adding a draft
// card only for a draft that's ready. The apps capability is the edge, a stand-in answering as it does.

/** The Builder's template tools over `apps`; `after` is the cards under the reply. */
function templateTools(apps) {
  const after = [];
  const tools = buildBuilderTemplateTools({
    apps: {
      templateSummaries: () => [],
      // As apps' own appTests.failureOf: the first failing result's reason.
      appTests: { failureOf: (outcome) => outcome.results.find((entry) => !entry.ok)?.why ?? null },
      ...apps
    },
    call: {},
    ctx: async () => ({}),
    failed: (error) => ({ error: error.message }),
    after
  });
  return { tools, after };
}

/** A screen's JSON of exactly `length` characters, as JSON.stringify writes it. */
const screenOf = (length) => ({ title: "x".repeat(length - '{"title":""}'.length) });

test("template_compare cuts a changed part over 3,000 characters to its start, and keeps one of 3,000 whole", async () => {
  const long = screenOf(3001);
  const whole = screenOf(3000);
  const empty = { added: [], removed: [], changed: [] };
  const { tools } = templateTools({
    compareWithTemplate: async () => ({
      screens: { added: [], removed: [], changed: [{ key: "home", yours: long, template: whole }] },
      scripts: empty
    })
  });
  const compared = await tools.templateCompare.execute({ app: "crm" });
  assert.deepEqual(compared.screens.changed, [{ key: "home", yours: { cut: true, start: JSON.stringify(long).slice(0, 3000) }, template: whole }]);
  assert.deepEqual(compared.scripts.changed, []);
});

test("an installed template whose draft has errors says the draft needs fixing, with no draft card", async () => {
  const errors = [{ message: "Screen home: the list's table isn't there." }];
  const { tools, after } = templateTools({ installTemplate: async () => ({ app: { slug: "crm", name: "CRM" }, errors }) });
  assert.deepEqual(await tools.templateInstall.execute({ key: "crm" }), { status: "installed; the draft needs fixing", slug: "crm", errors });
  assert.deepEqual(after, []);
});

test("an installed template whose draft is ready says so, with its draft card from the ready-made app", async () => {
  const { tools, after } = templateTools({ installTemplate: async () => ({ app: { slug: "crm", name: "CRM" }, errors: [] }) });
  assert.deepEqual(await tools.templateInstall.execute({ key: "crm" }), { status: "draft saved", slug: "crm", errors: [] });
  assert.deepEqual(after, [{ kind: "app_draft", role: "bot", body: { slug: "crm", name: "CRM", summary: "From the ready-made app CRM" } }]);
});

test("an update whose draft has errors says the draft needs fixing, with no draft card", async () => {
  const errors = [{ message: "Screen home: the list's table isn't there." }];
  const { tools, after } = templateTools({
    updateFromTemplate: async () => ({ app: { slug: "crm", name: "CRM" }, errors, previous: {}, upgrades: [], tests: null })
  });
  const updated = await tools.templateUpdate.execute({ app: "crm" });
  assert.deepEqual([updated.status, updated.errors, updated.tests], ["updated; the draft needs fixing", errors, undefined]);
  assert.deepEqual(after, []);
});

test("an update whose tests fail says so, with the tests' line and the first failure, and its draft card", async () => {
  const tests = {
    passed: false,
    total: 2,
    line: "1 of 2 tests passed",
    results: [{ ok: true }, { ok: false, why: "Adding a contact: the list shows 0 records, not 1." }]
  };
  const { tools, after } = templateTools({
    updateFromTemplate: async () => ({ app: { slug: "crm", name: "CRM" }, errors: [], previous: {}, upgrades: [], tests })
  });
  const updated = await tools.templateUpdate.execute({ app: "crm" });
  assert.deepEqual([updated.status, updated.tests], [
    "updated; its tests fail",
    { line: "1 of 2 tests passed", failure: "Adding a contact: the list shows 0 records, not 1." }
  ]);
  assert.deepEqual(after, [{ kind: "app_draft", role: "bot", body: { slug: "crm", name: "CRM", summary: "Updated from the ready-made app CRM" } }]);
});

test("an update whose tests pass says the draft is saved, with the tests' line and no failure", async () => {
  const tests = { passed: true, total: 2, line: "2 of 2 tests passed", results: [{ ok: true }, { ok: true }] };
  const { tools } = templateTools({
    updateFromTemplate: async () => ({ app: { slug: "crm", name: "CRM" }, errors: [], previous: {}, upgrades: [], tests })
  });
  const updated = await tools.templateUpdate.execute({ app: "crm" });
  assert.deepEqual([updated.status, updated.tests], ["draft saved", { line: "2 of 2 tests passed" }]);
});
