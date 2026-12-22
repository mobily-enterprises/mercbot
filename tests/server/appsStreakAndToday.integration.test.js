import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { onDay } from "../../packages/apps/src/server/homeZone.js";
import { appGuide } from "../../packages/apps/src/shared/appGuide.js";
import { checkApp } from "../../packages/apps/src/shared/check.js";

// Day roll-ups (D-334): a habit's streak, the days in a row up to today (or yesterday, while today isn't ticked yet) on
// which one of its ticks falls, and whether it is ticked today. Both depend on today, so neither is stored: the data gate
// works them out as records are read, for the records read, in one grouped read of the ticks a page, over the ticks the
// reader reaches, so on a personal table each person's own. Lists can't filter, sort or total by them, and say why.
// Each test tries to break one rule; the day is fixed with onDay, as an app's test fixes it.
const TODAY = "2026-12-20";

/** A home with Ann (its first user) and Ben, habits everyone shares and ticks that are each person's own. */
async function habits(context, slug) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  const ben = String((await home.knex("users").orderBy("id").offset(1).first()).id);
  await home.knex("workspace_memberships").insert([
    { workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" },
    { workspace_id: home.workspaceId, user_id: ben, role_sid: "member", status: "active" }
  ]);
  const { registry, gate } = appsParts(home, { context });
  const person = (id, name) => ({ type: "person", id, name });
  const ann = { options: home.options, actor: person(home.userId, "Ann"), via: { kind: "data" } };
  const benCtx = { options: home.memberOptions(ben, home.workspace), actor: person(ben, "Ben"), via: { kind: "data" } };
  const { options } = home;
  await registry.createTable(ann.actor, { key: "habits", fields: [{ key: "name", type: "text" }] }, options);
  await registry.createTable(ann.actor, { key: "ticks", personal: true, fields: [{ key: "habit", type: "link", target: "habits" }, { key: "day", type: "date" }] }, options);
  const add = (input) => registry.addField(ann.actor, "habits", input, options);
  await add({ key: "streak", type: "number", rollup: { from: "ticks", link: "habit", measure: "streak", field: "day" } });
  await add({ key: "done_today", type: "yesno", rollup: { from: "ticks", link: "habit", measure: "today", field: "day" } });
  const fieldsOf = async (table) => (await registry.loadTables(options)).find((entry) => entry.key === table).fields;
  const idOf = async (table, key) => (await fieldsOf(table)).find((field) => field.key === key).id;
  /** A habit as `ctx` reads it today, its streak and whether it's done today. */
  const seen = async (ctx, habit) => {
    const record = await onDay(TODAY, () => gate.get(ctx, "habits", habit.id));
    return { streak: record[await idOf("habits", "streak")], today: record[await idOf("habits", "done_today")] };
  };
  const tick = (ctx, habit, days) => gate.createMany(ctx, "ticks", days.map((day) => ({ habit: habit.id, day })));
  return { home, registry, gate, ann, ben: benCtx, fieldsOf, idOf, seen, tick, add };
}

test("a habit's streak and whether it's done today", async (context) => {
  const { gate, ann, ben, seen, tick, idOf, registry, home, add } = await habits(context, "apps-streaks");
  const [running, broken, waiting] = await gate.createMany(ann, "habits", [{ name: "Run" }, { name: "Read" }, { name: "Stretch" }]);
  await tick(ann, running, ["2026-12-18", "2026-12-19", TODAY, "2026-12-23"]);
  await tick(ann, broken, ["2026-12-15", "2026-12-16", "2026-12-18"]);
  await tick(ann, waiting, ["2026-12-17", "2026-12-18", "2026-12-19"]);

  await context.test("three days in a row up to today are a streak of 3, a tick after today not counted", async () => {
    assert.deepEqual(await seen(ann, running), { streak: 3, today: true });
  });

  await context.test("a day missed since breaks it: 0", async () => {
    assert.deepEqual(await seen(ann, broken), { streak: 0, today: false });
  });

  await context.test("today not ticked yet, it counts up to yesterday", async () => {
    assert.deepEqual(await seen(ann, waiting), { streak: 3, today: false });
  });

  await context.test("on a personal table each person's own: Ben hasn't ticked Ann's habits", async () => {
    assert.deepEqual(await seen(ben, running), { streak: 0, today: false }, "Ann's ticks aren't his");
    await tick(ben, running, [TODAY]);
    assert.deepEqual(await seen(ben, running), { streak: 1, today: true }, "his own tick today");
    assert.deepEqual(await seen(ann, running), { streak: 3, today: true }, "and Ann's stay hers");
  });

  await context.test("a list shows each row's, and nothing is stored", async () => {
    const listed = await onDay(TODAY, () => gate.read(ann, "habits", { sort: [{ field: "id" }] }));
    const streak = await idOf("habits", "streak");
    const today = await idOf("habits", "done_today");
    assert.deepEqual(listed.records.map((record) => [record[streak], record[today]]), [[3, true], [0, false], [3, false]]);
    const rows = await home.knex("app_fields").where({ id: streak }).first("type", "options");
    const ids = { from: (await registry.loadTables(home.options)).find((table) => table.key === "ticks").id, link: await idOf("ticks", "habit"), field: await idOf("ticks", "day") };
    assert.deepEqual(rows, { type: "number", options: { rollup: { from: ids.from, link: ids.link, measure: "streak", field: ids.field } } }, "its settings by ids, and no slot");
  });

  await context.test("a list can't be filtered, sorted or totalled by one, and says why", async () => {
    const streak = await idOf("habits", "streak");
    const refusal = {
      code: "apps_day_rollup_unqueried",
      message: "Streak is worked out from Ticks for today as records are read, so Habits can't be filtered, sorted or totalled by it: show it, or filter Ticks by their date."
    };
    await assert.rejects(gate.read(ann, "habits", { sort: [{ field: streak }] }), refusal, "sorted");
    const where = { plan: { kind: "compare", field: { name: streak }, op: ">", value: "1" }, variables: {}, values: {} };
    await assert.rejects(gate.read(ann, "habits", { where }), refusal, "filtered");
    await assert.rejects(gate.totals(ann, "habits", { groupBy: streak, measure: "count" }), refusal, "grouped");
  });

  await context.test("its settings are refused in words unless they name a date of the linked table", async () => {
    const refused = async (input) => {
      const { code, message } = await add(input).catch((error) => error);
      return { code, message };
    };
    const invalid = (problem) => ({ code: "apps_rollup_invalid", message: `A roll-up ${problem}` });
    assert.deepEqual(
      await refused({ key: "a", type: "number", rollup: { from: "ticks", link: "habit", measure: "streak", field: "habit" } }),
      invalid('streak counts the days of a date field of ticks ("field"), and "habit" isn\'t one.'),
      "a date field"
    );
    assert.deepEqual(
      await refused({ key: "b", type: "money", rollup: { from: "ticks", link: "habit", measure: "streak", field: "day" } }),
      invalid("streak is a number field: it holds how many days in a row."),
      "a streak is a number"
    );
    assert.deepEqual(
      await refused({ key: "c", type: "number", rollup: { from: "ticks", link: "habit", measure: "today", field: "day" } }),
      invalid("today is a yesno field: it holds whether a linked record falls today."),
      "today is a yes/no"
    );
    assert.deepEqual(
      await refused({ key: "d", type: "yesno", rollup: { from: "ticks", link: "habit", measure: "count" } }),
      invalid("is a number or money field: it holds a count or a total."),
      "a yes/no is only today's"
    );
  });

  await context.test("a calculated field can't use one, and says why", async () => {
    const { code, message } = await add({ key: "keen", type: "yesno", formula: "=streak > 6" }).catch((error) => error);
    assert.deepEqual({ code, message }, {
      code: "apps_calculated_formula_invalid",
      message: "keen: a calculated field can't use the roll-up streak: it is worked out for today after calculated fields are."
    });
  });

  await context.test("a screen's query can't filter or sort by one, and the save check says why", async () => {
    const tables = await registry.loadTables(home.options);
    const list = { from: "habits", where: "=done_today", sort: "-streak" };
    const columns = [{ label: "Streak", value: "=row.streak" }, { label: "Today", value: "=row.done_today" }];
    const app = { home: "main", screens: { main: { data: { all: list }, content: [{ type: "table", rows: "=data.all", columns, empty: "No habits yet." }] } } };
    const why = (name, doing) => `"${name}" is a roll-up worked out for today as records are read, and ${doing} runs in the database, where it isn't stored, so it can't use it. Show it in a column instead.`;
    assert.deepEqual(checkApp(app, tables).map((error) => `${error.path}: ${error.message}`), [
      `screens.main.data.all.where: ${why("done_today", "a filter")}`,
      `screens.main.data.all.sort: ${why("streak", "sorting")}`
    ]);
    delete list.where;
    delete list.sort;
    assert.deepEqual(checkApp(app, tables), [], "shown in a column, it passes");
    const outline = appGuide({ name: "Habits", definition: app, tables }).split("\n").filter((line) => /^- (Streak|Done today) /u.test(line));
    assert.deepEqual(outline, [
      "- Streak (streak): number, roll-up: days in a row, up to today, with a record of Ticks (ticks) by habit on its day, worked out as records are read (no filter or sort)",
      "- Done today (done_today): yesno, roll-up: whether a record of Ticks (ticks) by habit has today as its day, worked out as records are read (no filter or sort)"
    ], "the app's outline says what each is");
  });
});

test("a stored roll-up saved before day roll-ups reads as it did, with no read of its own", async (context) => {
  const { gate, ann, registry, home, idOf } = await habits(context, "apps-streaks-older");
  await registry.createTable(ann.actor, { key: "plain", fields: [{ key: "name", type: "text" }] }, home.options);
  await registry.createTable(ann.actor, { key: "notes", fields: [{ key: "plain", type: "link", target: "plain" }, { key: "text", type: "text" }] }, home.options);
  await registry.addField(ann.actor, "plain", { key: "notes_count", type: "number", rollup: { from: "notes", link: "plain", measure: "count" } }, home.options);
  const [one] = await gate.createMany(ann, "plain", [{ name: "One" }]);
  await gate.createMany(ann, "notes", [{ plain: one.id, text: "a" }, { plain: one.id, text: "b" }]);
  const count = await idOf("plain", "notes_count");
  const queries = await queriesDuring(home.knex, async () => {
    const read = await onDay(TODAY, () => gate.read(ann, "plain"));
    assert.deepEqual(read.records.map((record) => record[count]), [2], "its stored count");
  });
  assert.equal(queries, 2, "the page and its total");
});

test("reading 5 habits with long histories and 200 sends the same statements", async (context) => {
  const { gate, ann, home, idOf } = await habits(context, "apps-streaks-counts");
  /** The `days` days up to today. */
  const lastDays = (days) => Array.from({ length: days }, (_, back) => new Date(Date.UTC(2026, 11, 20 - back)).toISOString().slice(0, 10));
  /** `count` more habits, each ticked every one of the last `days` days, their ticks made 100 at a time. */
  const made = async (from, count, days) => {
    const added = await gate.createMany(ann, "habits", Array.from({ length: count }, (_, index) => ({ name: `H${from + index}` })));
    const ticks = added.flatMap((habit) => lastDays(days).map((day) => ({ habit: habit.id, day })));
    for (let start = 0; start < ticks.length; start += 100) await gate.createMany(ann, "ticks", ticks.slice(start, start + 100));
  };
  const page = { size: 200 };
  const reading = () => onDay(TODAY, () => gate.read(ann, "habits", { page }));
  // Five habits ticked every day for the last 60 days, then 195 more for the last 5.
  await made(0, 5, 60);
  await reading();
  const few = await queriesDuring(home.knex, reading);
  await made(5, 95, 5);
  await made(100, 100, 5);
  const many = await queriesDuring(home.knex, reading);
  const listed = await reading();
  const streak = await idOf("habits", "streak");
  const streaks = listed.records.map((record) => record[streak]);
  assert.deepEqual([streaks.slice(0, 5), new Set(streaks.slice(5))], [[60, 60, 60, 60, 60], new Set([5])], "each habit's days in a row");
  assert.equal(listed.records.length, 200, "a full page");
  assert.equal(many, few);
  assert.equal(few, 3, "the page, its total and one grouped read of the ticks, for both roll-ups");
});
