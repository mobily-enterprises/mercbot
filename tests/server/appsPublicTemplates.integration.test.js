import assert from "node:assert/strict";
import test from "node:test";
import { compile } from "../../packages/apps/src/server/visitorAccess.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner } from "../support/templateTests.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The ready-made public apps hold their visitors to what each page is for (D-66): the Contact form and Visitor sign-in
// only add a submission, which keeps the status and time the app gives it whatever the visitor sends, and never list
// what others sent; Appointments' signed-in visitors book bookable services only, never set a status, and see only
// their own. Each app is installed from its template as it is now, and its visitors' calls go through the runtime and
// the data gate as a public page's do.
const forbidden = { statusCode: 403, code: "apps_visitor_forbidden" };

test("the public templates' visitors reach only what each page is for", async (context) => {
  // Now stands still while the test runs: the presets' today() and now() are this day and this moment.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const day = new Date().toISOString().slice(0, 10);
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, {
    slug: "public-templates",
    knex,
    records: await startBotRecords(knex, cleanup),
    extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } }
  });
  const ctx = await asOwner(home);
  const { gate, apps, runtime, registry } = home.apps;

  /** The template's app, published, and a visitor of it (`email` signed in, else signed out). */
  const slugs = {};
  async function installed(key) {
    const { app } = await home.apps.installTemplate(ctx, key);
    slugs[key] = app.slug;
    await apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
    const { definition } = await apps.get(app.slug, { version: "draft" }, home.options);
    const tables = await registry.loadTables(home.options);
    const visitor = (email = "") => {
      const who = email ? { signedIn: true, email } : { signedIn: false, email: "" };
      return { options: home.job, actor: { type: "visitor", id: null, name: `${key} (public page)` }, visitor: who, access: compile(definition, tables, who) };
    };
    return { slug: app.slug, visitor };
  }
  const press = (visitorCtx, slug, screen, path, values) => runtime.action(visitorCtx, { slug, version: "live", screen, path, values });
  /** A table's records, each by its fields' names, as a member reads them. */
  const all = async (key) => {
    const table = (await registry.loadTables(home.options)).find((entry) => entry.key === key);
    const named = (record) => Object.fromEntries(table.fields.map((field) => [field.key, record[field.id]]));
    return (await gate.read(ctx, key, { page: { size: 20, number: 1 } })).records.map(named);
  };

  const contact = await installed("contact_form");
  await context.test("a Contact form submission is New and dated today, whatever its visitor sends", async () => {
    const { slug, visitor } = contact;
    await press(visitor(), slug, "contact", "content/1/buttons/0/do", { name: "Rosa", email: "rosa@example.com", message: "Do you deliver?", status: "Answered", received: "2000-01-01" });
    assert.deepEqual((await all("enquiries")).map((row) => [row.name, row.status, row.received]), [["Rosa", "New", day]]);
  });

  await context.test("a Contact form visitor reads no enquiries", async () => {
    const { slug, visitor } = contact;
    await assert.rejects(gate.read(visitor(), "enquiries"), forbidden);
    await assert.rejects(runtime.query(visitor(), { slug, screen: "inbox", query: "enquiries_shown" }), { statusCode: 404, code: "apps_screen_not_found" });
  });

  await context.test("a Visitor sign-in is Here, arrived now, with no badge or leaving time from its visitor", async () => {
    const { slug, visitor } = await installed("visitor_log");
    await press(visitor(), slug, "sign_in", "content/1/buttons/0/do", {
      name: "Dan", visiting: "Ana", status: "Left", arrived: "2000-01-01T09:00:00.000Z", badge_number: "B-7", left_at: "2000-01-01T10:00:00.000Z"
    });
    const [visit] = await all("office_visits");
    assert.deepEqual(
      [visit.name, visit.visiting, visit.status, visit.badge_number ?? null, visit.left_at ?? null, new Date(visit.arrived).toISOString()],
      ["Dan", "Ana", "Here", null, null, new Date().toISOString()],
      "arrived at sign-in, not when the visitor said"
    );
    await assert.rejects(gate.read(visitor(), "office_visits"), forbidden, "nobody at reception lists the visits");
  });

  await context.test("Appointments' visitors book bookable services only, never set a status, and see only their own", async () => {
    const { slug, visitor } = await installed("appointments");
    const trim = await gate.create(ctx, "services", { name: "Trim", minutes: 30, price: 2500, bookable: true });
    const staff = await gate.create(ctx, "services", { name: "Staff only", minutes: 60, price: 0, bookable: false });
    const book = (email, service, extra = {}) => press(visitor(email), slug, "book", "content/3/buttons/0/do", {
      service: String(service.id), starts: "2030-03-04T10:00:00.000Z", name: email.split("@")[0], ...extra
    });
    await book("ann@example.com", trim, { status: "Confirmed", email: "bob@example.com" });
    await book("bob@example.com", trim);
    assert.deepEqual(
      (await all("appointments")).map((row) => [row.name, row.email, row.status ?? null]).sort(),
      [["ann", "ann@example.com", "Requested"], ["bob", "bob@example.com", "Requested"]],
      "each is its visitor's own, Requested (its status's default) and waiting to be confirmed"
    );
    const mine = async (email) => (await runtime.query(visitor(email), { slug, screen: "mine", query: "mine" })).records.map((row) => row.name);
    assert.deepEqual(await mine("ann@example.com"), ["ann"]);
    assert.deepEqual(await mine(""), [], "signed out, nobody's");
    await assert.rejects(book("ann@example.com", staff), { statusCode: 400, code: "apps_link_value_missing" }, "a service that isn't bookable");
  });

  // A public form's fixed presets (a status, the day it came in) are the app's to set, past the visitor fence (D-66,
  // amended 2026-12-02): a feedback's visitor filed theirs as "Followed up" while presets had to be in `write`.
  const feedback = await installed("feedback");
  await context.test("Customer feedback is New and dated today, whatever its visitor sends", async () => {
    const { slug, visitor } = feedback;
    await press(visitor(), slug, "give", "content/1/buttons/0/do", { rating: 5, comments: "Lovely", status: "Followed up", received: "2000-01-01" });
    assert.deepEqual((await all("feedback")).map((row) => [row.comments, row.status, row.received]), [["Lovely", "New", day]]);
  });

  await context.test("Event sign-ups' sign-up is Going and dated today, for the page's event, whatever its visitor sends", async () => {
    const { slug, visitor } = await installed("event_signups");
    const fair = await gate.create(ctx, "events", { title: "Fair", starts: new Date(Date.now() + 5 * 86400000).toISOString(), status: "Confirmed", signups_open: true });
    await runtime.action(visitor(), {
      slug, version: "live", screen: "join", path: "content/2/buttons/0/do", params: { id: String(fair.id) },
      values: { name: "Ola", email: "ola@example.com", status: "Not going", signed_up: "2000-01-01" }
    });
    assert.deepEqual((await all("signups")).map((row) => [row.name, row.event?.id, row.status, row.signed_up]), [["Ola", fair.id, "Going", day]]);
  });

  await context.test("no public template's visitors write what its form sets itself", async () => {
    const set = { feedback: ["status", "received"], event_signups: ["status", "signed_up"], contact_form: ["status", "received"], visitor_log: ["status", "arrived"] };
    const tableOf = { feedback: "feedback", event_signups: "signups", contact_form: "enquiries", visitor_log: "office_visits" };
    const refusals = [];
    for (const [key, fields] of Object.entries(set)) {
      const { definition } = await apps.get(slugs[key], {}, home.options);
      const { write } = definition.public.tables[tableOf[key]];
      assert.deepEqual(fields.filter((name) => write.includes(name)), [], `${key}: its visitors' write`);
      const visitorCtx = { options: home.job, actor: { type: "visitor", id: null, name: key }, visitor: { signedIn: false, email: "" }, access: compile(definition, await registry.loadTables(home.options), { signedIn: false, email: "" }) };
      const { statusCode, code, message } = await gate.create(visitorCtx, tableOf[key], { [fields[0]]: "Done" }).then(() => ({}), (error) => error);
      refusals.push([key, { statusCode, code, message }]);
    }
    const refusedStatus = (table) => ({ ...forbidden, message: `Visitors can't write Status of ${table}.` });
    assert.deepEqual(refusals, [
      ["feedback", refusedStatus("Feedback")],
      ["event_signups", refusedStatus("Signups")],
      ["contact_form", refusedStatus("Enquiries")],
      ["visitor_log", refusedStatus("Office visits")]
    ]);
  });
});
