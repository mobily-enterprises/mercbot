import assert from "node:assert/strict";
import test from "node:test";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { asOwner } from "../support/templateTests.mjs";
import { __testables as anyapiTestables } from "../../packages/apps/src/server/anyapi.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";

// A form of its own fields (D-334): `fields: [{ key, type, label, … }]` and no record or table. What is typed in it is
// handed to its buttons' steps and its onSubmit as `form.<key>` and `form.values`, held to each field's type and rules
// on the server, and the form itself saves no record anywhere.

const { tenantOf } = anyapiTestables;

// A report's period and a question's answer: the form's own fields, a script reading them.
const REPORT_FORM = {
  type: "form",
  fields: [
    { key: "from", type: "date", label: "From", required: true },
    { key: "to", type: "date", label: "To", required: true },
    { key: "kind", type: "choice", label: "Kind", choices: ["All", "Food"] },
    { key: "copies", type: "number", label: "Copies", min: 1, max: 5 }
  ],
  buttons: [{
    type: "button",
    label: "Make the report",
    do: [{ runScript: { script: "report", input: { from: "=form.from", to: "=form.to", values: "=form.values" } } }]
  }],
  onSubmit: [{ notify: { to: "owners", text: '="Report asked for " + form.from + " to " + form.to' } }]
};
const DEFINITION = { home: "report", screens: { report: { content: [REPORT_FORM] } } };
const REPORT = {
  key: "report",
  kind: "action",
  summary: "Says the period it was asked for",
  code: 'async function main(input) { return { notify: "From " + input.from + " to " + input.to + ", " + JSON.stringify(input.values) } }',
  tests: [{ name: "says the period", input: { from: "2026-03-01", to: "2026-03-31", values: {} }, expect: { notify: "From 2026-03-01 to 2026-03-31, {}" } }]
};

test("a form of its own fields hands what is typed to its steps and saves no record", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const notices = [];
  let home = null;
  const connected = {
    ...NO_CONNECTED_APPS,
    members: async () => [home.userId],
    managers: async () => [home.userId],
    notifyMembers: async (_call, notice) => notices.push(notice)
  };
  home = await appsHome(context, { slug: "apps-free-form", extras: { inputs: { "mercbot.app-connected": connected } } });
  const ctx = await asOwner(home);
  const { apps, registry, runtime, scripts } = home.apps;
  const { options } = home;
  // A table of the home's own, which the form never writes to.
  await registry.createTable(ctx.actor, { key: "sales", fields: [{ key: "day", type: "date" }] }, options);
  await apps.createApp(ctx.actor, { name: "Reports" }, options);
  assert.deepEqual((await scripts.save(ctx.actor, "reports", REPORT, options)).errors, []);
  assert.deepEqual((await apps.saveDraft(ctx.actor, "reports", DEFINITION, "", options)).errors, [], "the save check takes a form of its own fields");
  await apps.publish(ctx.actor, "reports", { canManage: true }, options);
  await scripts.sending.choose(ctx.actor, await apps.find("reports", options), { notify: true }, options);
  const press = (values) => runtime.action(ctx, { slug: "reports", version: "live", screen: "report", path: "content/0/buttons/0/do", values });
  const stored = async () => Number((await home.knex("any_records").where({ tenant_id: tenantOf(home.workspaceId) }).count({ count: "*" }))[0].count);
  const refusal = async (work) => {
    const error = await work.catch((caught) => caught);
    return { code: error.code, message: error.message };
  };

  await context.test("its button runs a script with the values typed", async () => {
    const result = await press({ from: "2026-03-01", to: "2026-03-31", kind: "Food", copies: "2" });
    assert.deepEqual(result.effects[0], {
      notify: 'From 2026-03-01 to 2026-03-31, {"from":"2026-03-01","to":"2026-03-31","kind":"Food","copies":2}'
    });
  });

  await context.test("its onSubmit sends with the values typed", async () => {
    notices.length = 0;
    await press({ from: "2026-04-01", to: "2026-04-30" });
    assert.deepEqual(notices, [{ userIds: [home.userId], text: "From Reports: Report asked for 2026-04-01 to 2026-04-30" }]);
  });

  await context.test("nothing is written to any table", async () => {
    const before = await stored();
    const result = await press({ from: "2026-05-01", to: "2026-05-31" });
    assert.equal(result.created, undefined, "no record made");
    assert.equal(await stored(), before);
  });

  await context.test("a required field left empty is refused, and nothing runs", async () => {
    notices.length = 0;
    assert.deepEqual(await refusal(press({ from: "2026-03-01", to: "" })), { code: "apps_field_required", message: "To is required." });
    assert.deepEqual(notices, [], "no send either");
  });

  await context.test("a value that breaks its field's type or limits is refused", async () => {
    assert.deepEqual(await refusal(press({ from: "2026-03-01", to: "2026-03-31", kind: "Drinks" })),
      { code: "apps_value_choice_unknown", message: "Kind: must be one of: All, Food." });
    assert.deepEqual(await refusal(press({ from: "2026-03-01", to: "2026-03-31", copies: 9 })),
      { code: "apps_value_out_of_range", message: "Copies: must be at most 5." });
  });

  // The Builder's tryout (D-175) says what the form is and presses it as the screen shows it, its typed values handed on.
  await context.test("the tryout describes the form and presses it with its values", async () => {
    const trial = createTrial({ apps, runtime, scripts });
    await apps.saveDraft(ctx.actor, "reports", DEFINITION, "", options);
    const tried = await trial.tryScreen(ctx, { slug: "reports", press: "Make the report", values: { from: "2026-03-01", to: "2026-03-31" } });
    assert.deepEqual(tried.shown.parts[0], {
      form: "of its own fields (saves no record)",
      fields: ["from", "to", "kind", "copies"],
      buttons: tried.shown.parts[0].buttons
    });
    assert.deepEqual(tried.pressed.effects?.[0], { notify: 'From 2026-03-01 to 2026-03-31, {"from":"2026-03-01","to":"2026-03-31","kind":null,"copies":null}' });
    assert.deepEqual(tried.pressed.saved, []);
  });
});

// The save check: a form of its own fields takes only types it can hold without a record, and a form naming neither a
// record, a table nor fields of its own is still refused, as before.
test("the save check of a form of its own fields", async (context) => {
  const home = await appsHome(context, { slug: "apps-free-form-check" });
  const ctx = await asOwner(home);
  const { apps } = home.apps;
  await apps.createApp(ctx.actor, { name: "Asks" }, home.options);
  const errors = async (form) => (await apps.saveDraft(ctx.actor, "asks", { home: "main", screens: { main: { content: [form] } } }, "", home.options))
    .errors.map(({ path, message }) => ({ path, message }));
  const buttons = [{ type: "button", label: "Send", do: [{ notify: "=form.answer" }] }];

  await context.test("a file field and a repeated key are refused", async () => {
    assert.deepEqual(await errors({
      type: "form",
      fields: [{ key: "answer", type: "text", label: "Answer" }, { key: "answer", type: "text", label: "Again" }, { key: "photo", type: "image", label: "Photo" }],
      buttons
    }), [
      { path: "screens.main.content[0].fields[1].key", message: "answer appears twice: each field of the form has a name of its own." },
      { path: "screens.main.content[0].fields[2].type", message: "is one of text, longtext, email, phone, url, choice, tags, number, money, date, datetime, yesno: a form of its own fields holds what is typed, never a link, a file or a picture." }
    ]);
  });

  await context.test("a form with no record, table or fields of its own is refused", async () => {
    assert.deepEqual(await errors({ type: "form", fields: ["answer"], buttons }), [
      { path: "screens.main.content[0]", message: 'a form needs exactly one of record (to edit) or table (to add a new record), or fields of its own ({ "key", "type", "label" }) that save no record.' }
    ]);
  });
});
