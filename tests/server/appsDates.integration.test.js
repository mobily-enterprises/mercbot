import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, holdRegistryClock } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// The home's time zone for its apps (D-140): owners and admins choose it, the apps' theme says whether anyone has,
// "today" in a screen's filter follows it, and totals group a date by month in it, in time order, labelled as people
// read them.

// Noon in UTC on 27 November, on a clock the test sets (or an audit entry's stamp): already the 28th in Kiribati, still
// the 27th in American Samoa.
const NOON = Date.parse("2026-11-27T12:00:00.000Z");

test("the home's time zone: who sets it, today in a filter, and totals by month", async (context) => {
  // The registry's cache clock held, so a refresh of the home's tables never lands in one count and not another.
  holdRegistryClock(context);
  context.mock.timers.enable({ apis: ["Date"], now: NOON });
  const home = await appsHome(context, { slug: "apps-dates" });
  const { knex, userId, options, workspace } = home;
  const { registry, gate, apps, runtime, homeZone } = home.apps;
  const person = { type: "person", id: userId, name: "Pat" };
  const ctx = home.ctx(person);
  await registry.createTable(person, { key: "tasks", fields: [{ key: "title", type: "text", required: true }, { key: "due", type: "date" }, { key: "amount", type: "money" }] }, options);
  // Kiribati and American Samoa are 25 hours apart, so their todays always differ.
  await gate.create(ctx, "tasks", { title: "Kiribati", due: "2026-11-28", amount: 100 });
  await gate.create(ctx, "tasks", { title: "Samoa", due: "2026-11-27", amount: 200 });
  await gate.create(ctx, "tasks", { title: "October", due: "2026-10-15", amount: 300 });
  await gate.create(ctx, "tasks", { title: "October too", due: "2026-10-30", amount: 400 });
  await apps.createApp(person, { name: "Tasks" }, options);
  const definition = {
    home: "s",
    screens: {
      s: {
        data: {
          due: { from: "tasks", where: "=due == today()" },
          monthly: { from: "tasks", groupBy: "due", by: "month", sum: "amount" }
        },
        content: [
          { type: "table", rows: "=data.due", columns: [{ label: "Title", value: "=row.title" }], empty: "Nothing here yet." },
          { type: "totals", label: "By month", rows: "=data.monthly" }
        ]
      }
    }
  };
  assert.deepEqual((await apps.saveDraft(person, "tasks", definition, "v1", options)).errors, []);
  await apps.publish(person, "tasks", {}, options);
  const appId = (await apps.find("tasks", options)).id;
  const due = async () => (await runtime.query(ctx, { slug: appId, version: "live", screen: "s", query: "due" })).records.map((row) => row.title);

  await context.test("the apps' theme says no time zone was chosen until someone chooses one, UTC too", async () => {
    const owner = home.browser({ member: { userId, workspace } });
    const theme = async () => {
      const { body } = await owner("GET", `/api/w/${workspace.slug}/apps-theme`);
      return { timeZone: body.timeZone, timeZoneChosen: body.timeZoneChosen };
    };
    assert.deepEqual(await theme(), { timeZone: "UTC", timeZoneChosen: false });
    await owner("PUT", `/api/w/${workspace.slug}/apps-time-zone`, { timeZone: "UTC" });
    assert.deepEqual(await theme(), { timeZone: "UTC", timeZoneChosen: true });
  });

  await context.test("a page filling the time zone where none was chosen leaves the one someone chose", async () => {
    const owner = home.browser({ member: { userId, workspace } });
    const route = `/api/w/${workspace.slug}/apps-time-zone`;
    assert.deepEqual((await owner("PUT", route, { timeZone: "Australia/Perth", unlessChosen: true })).body, { timeZone: "UTC" });
    assert.equal((await owner("GET", `/api/w/${workspace.slug}/apps-theme`)).body.timeZone, "UTC");
  });

  await context.test("owners and admins choose the home's time zone by its route, and a member is refused", async () => {
    const owner = home.browser({ member: { userId, workspace } });
    const member = home.browser({ member: { userId, workspace, role: "member", permissions: [] } });
    const route = `/api/w/${workspace.slug}/apps-time-zone`;
    assert.equal((await member("PUT", route, { timeZone: "Pacific/Kiritimati" })).body.code, "apps_time_zone_forbidden");
    assert.equal((await owner("PUT", route, { timeZone: "Mars/Base" })).body.code, "apps_time_zone_invalid");
    assert.deepEqual((await owner("PUT", route, { timeZone: "Pacific/Kiritimati" })).body, { timeZone: "Pacific/Kiritimati" });
    assert.equal((await owner("GET", `/api/w/${workspace.slug}/apps-theme`)).body.timeZone, "Pacific/Kiritimati");
  });

  await context.test("today() in a screen's filter is the day in the home's time zone, and a change counts at once", async () => {
    assert.deepEqual(await due(), ["Kiribati"]);
    await homeZone.chooseZone(person, "Pacific/Pago_Pago", options);
    assert.deepEqual(await due(), ["Samoa"], "a change counts at once on this server");
  });

  await context.test("totals by month come oldest first, labelled as people read them", async () => {
    const { totals } = await runtime.query(ctx, { slug: appId, version: "live", screen: "s", query: "monthly" });
    // October holds $3.00 and $4.00; November Kiribati's $1.00 and Samoa's $2.00.
    assert.deepEqual(totals.map(({ key, label, count, total }) => ({ key, label, count, total })), [
      { key: "2026-10-01", label: "Oct 2026", count: 2, total: 700 },
      { key: "2026-11-01", label: "Nov 2026", count: 2, total: 300 }
    ], "each month's count and cents, oldest first, labelled like Oct 2026");
  });

  await context.test("totals by month cost the same however many records fall on the same days", async () => {
    const monthly = () => queriesDuring(knex, () => runtime.query(ctx, { slug: appId, version: "live", screen: "s", query: "monthly" }));
    const before = await monthly();
    const tables = await registry.loadTables(options);
    const ids = Object.fromEntries(tables.find((table) => table.key === "tasks").fields.map((field) => [field.key, field.id]));
    await gate.importRecords(ctx, "tasks", Array.from({ length: 300 }, (_, index) => ({ [ids.title]: `More ${index}`, [ids.due]: index % 2 ? "2026-10-15" : "2026-10-30", [ids.amount]: 1 })));
    assert.equal(await monthly(), before, "300 more records on the same days read no more");
  });
});

// A script's today() is the home's day (D-166, amended): a bot's app_call has no screen to pass one, and the server's
// UTC is yesterday or tomorrow in much of the world for part of each day. At noon UTC on the 27th, on a clock the test
// sets, the home in Kiribati is on the 28th; a script's own tests give today() a fixed day.
test("a script's today() is the day in the home's time zone, and its tests give it a fixed day", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: NOON });
  const home = await appsHome(context, { slug: "apps-script-day" });
  const { options, userId } = home;
  const { apps, scripts, homeZone } = home.apps;
  const person = { type: "person", id: userId, name: "Pat" };
  await homeZone.chooseZone(person, "Pacific/Kiritimati", options);
  await apps.createApp(person, { name: "Days" }, options);
  const script = (today) => ({
    key: "day", kind: "source", summary: "Today's date", code: "async function main() { return today() }",
    tests: [{ name: "the day the test gives", input: {}, today, expect: "2020-02-14" }]
  });
  assert.deepEqual((await scripts.save(person, "days", script("Friday"), options)).errors, [
    { path: "tests[0].today", message: 'is the day the script\'s today() answers in this test, "YYYY-MM-DD".' }
  ]);
  assert.deepEqual((await scripts.save(person, "days", script("2020-02-14"), options)).errors, []);
  const definition = { home: "s", screens: { s: { data: { day: { script: "day" } }, content: [{ type: "text", value: "=data.day" }] } } };
  assert.deepEqual((await apps.saveDraft(person, "days", definition, "v1", options)).errors, []);
  await apps.publish(person, "days", {}, options);
  const appId = (await apps.find("days", options)).id;
  assert.equal(await scripts.runNamed("source", appId, "day", {}, { kind: "tool" }, null, options), "2026-11-28");
});

// A date and time is kept in UTC, so its first ten characters are UTC's day; homeDay() gives the day it falls on in the
// home's time zone (D-166, amended), as a moment's day in formulas is. Perth is UTC+8 all year, so 20:30 UTC on 1 Dec is
// already 2 Dec there; a script's own tests run in UTC.
test("a script's homeDay() is the day a date and time falls on in the home's time zone, and homeDay() alone is today()", async (context) => {
  const home = await appsHome(context, { slug: "apps-script-home-day" });
  const { options, userId } = home;
  const { apps, scripts, homeZone } = home.apps;
  const person = { type: "person", id: userId, name: "Pat" };
  await homeZone.chooseZone(person, "Australia/Perth", options);
  await apps.createApp(person, { name: "Days" }, options);
  const code = 'async function main() { return [homeDay("2026-12-01T20:30:00.000Z"), homeDay("2026-12-01"), homeDay(""), homeDay(null), homeDay() === today()] }';
  const script = {
    key: "days", kind: "source", summary: "Days", code,
    tests: [{ name: "in UTC", input: {}, today: "2026-12-01", expect: ["2026-12-01", "2026-12-01", "", "", true] }]
  };
  assert.deepEqual((await scripts.save(person, "days", script, options)).errors, []);
  const definition = { home: "s", screens: { s: { data: { days: { script: "days" } }, content: [{ type: "text", value: "=data.days" }] } } };
  assert.deepEqual((await apps.saveDraft(person, "days", definition, "v1", options)).errors, []);
  await apps.publish(person, "days", {}, options);
  const appId = (await apps.find("days", options)).id;
  assert.deepEqual(await scripts.runNamed("source", appId, "days", {}, { kind: "tool" }, null, options), ["2026-12-02", "2026-12-01", "", "", true]);
});

// The Activity tab's From and To are the home's days (D-140): a change is on its day in the home's time zone, which is
// another day than UTC's. The change's entry is stamped at NOON, fixed, so no run's own clock decides which day it's on.
test("the Activity tab's From and To pick changes by the day in the home's time zone", async (context) => {
  const home = await appsHome(context, { slug: "apps-activity-day" });
  const { knex, options, userId, workspaceId } = home;
  const { registry, gate, homeZone } = home.apps;
  const person = { type: "person", id: userId, name: "Pat" };
  await homeZone.chooseZone(person, "Pacific/Kiritimati", options);
  await registry.createTable(person, { key: "notes", fields: [{ key: "title", type: "text", required: true }] }, options);
  const note = await gate.create(home.ctx(person), "notes", { title: "Today's" });
  const stamped = await knex("audit_events").where({ workspace_id: workspaceId, record_id: String(note.id), action: "create" }).update({ at: new Date(NOON) });
  assert.equal(stamped, 1, "the note's one create entry");
  const created = async (day) => (await gate.activity(home.ctx(person), { from: day, to: day })).filter((entry) => entry.action === "create").length;
  // Noon in UTC on the 27th is already the 28th in Kiribati.
  assert.deepEqual([await created("2026-11-28"), await created("2026-11-27")], [1, 0]);
});
