import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts, holdRegistryClock } from "../support/appsHome.mjs";
import { planOf, queriesDuring, statementsDuring } from "../support/queryCount.mjs";

// A screen's lists, the Data tab's export, the hourly sweep and removing a field cost what their rows cost (the data
// pass): a list showing several pages is read again in one read; a calendar or timeline reads the days it shows, before
// its page; an export pages by record id without counting; old coding rounds and send counts are swept in batches; a
// field used by many apps is taken out of them in the same statements as of a few.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/** A home whose member is in it, with a deals table: title, due (a date), visit (a date and time), ends (a date). */
async function home(context, slug) {
  const started = await appsHome(context, { slug });
  await started.knex("workspace_memberships").insert({ workspace_id: started.workspaceId, user_id: started.userId, role_sid: "owner", status: "active" });
  const person = { type: "person", id: started.userId, name: "Pat" };
  const { registry, gate, apps, runtime, scripts } = started.apps;
  await registry.createTable(person, {
    key: "deals",
    fields: [{ key: "title", type: "text", required: true }, { key: "due", type: "date" }, { key: "visit", type: "datetime" }, { key: "ends", type: "date" }]
  }, started.options);
  const importing = started.ctx(person, { kind: "import", file: "deals.csv" });
  const deals = (await registry.loadTables(started.options)).find((table) => table.key === "deals");
  const field = (key) => deals.fields.find((entry) => entry.key === key).id;
  /** `count` deals from `from` on, titled "Deal 0000" on, with the values `values(index)` gives. */
  const seed = async (from, count, values = () => ({})) => {
    const rows = Array.from({ length: count }, (_, offset) => {
      const index = from + offset;
      return { [field("title")]: `Deal ${String(index).padStart(4, "0")}`, ...Object.fromEntries(Object.entries(values(index)).map(([key, value]) => [field(key), value])) };
    });
    for (let start = 0; start < rows.length; start += 490) {
      const sheet = rows.slice(start, start + 490);
      assert.deepEqual(await gate.importRecords({ ...importing }, "deals", sheet), { imported: sheet.length, errors: [] });
    }
  };
  /** An app whose screen `main` has `data` and a table of each of its queries. */
  const app = async (name, data) => {
    await apps.createApp(person, { name }, started.options);
    const content = Object.keys(data).map((query) => ({ type: "table", rows: `=data.${query}`, columns: [{ label: "Title", value: "=row.title" }], empty: "No deals yet: add one." }));
    const saved = await apps.saveDraft(person, name.toLowerCase(), { home: "main", screens: { main: { data, content } } }, "v1", started.options);
    assert.deepEqual(saved.errors, []);
    await apps.publish(person, name.toLowerCase(), {}, started.options);
    return (await apps.find(name.toLowerCase(), started.options)).id;
  };
  return { ...started, person, registry, gate, appsService: apps, runtime, scripts, deals, field, seed, app };
}

const titles = (answer) => answer.records.map((record) => record.title);
const numbered = (from, count) => Array.from({ length: count }, (_, index) => `Deal ${String(from + index).padStart(4, "0")}`);

test("a list showing more than its first page is read again in one read, as cheap as its first page alone", async (context) => {
  // The registry's cache clock held, so a refresh of the home's tables never lands in one count and not another.
  holdRegistryClock(context);
  const h = await home(context, "apps-list-span");
  await h.seed(0, 250);
  const appId = await h.app("Pipeline", { all: { from: "deals", sort: "title" } });
  const ask = (page, pages) => h.runtime.query(h.ctx(h.person), { slug: appId, version: "live", screen: "main", query: "all", page, pages });
  await ask(1, 1); // the app and tables, read once
  let first = null;
  let both = null;
  const one = await queriesDuring(h.knex, async () => (first = await ask(1, 1)));
  const two = await queriesDuring(h.knex, async () => (both = await ask(1, 2)));
  assert.deepEqual([titles(first), first.page, first.total], [numbered(0, 100), { size: 100, number: 1, pages: 1 }, 250]);
  assert.deepEqual([titles(both), both.page, both.total], [numbered(0, 200), { size: 100, number: 1, pages: 2 }, 250]);
  assert.equal(two, one, `two pages took ${two} statements, one ${one}`);
  // At most 200 records a read: three pages are read as two, and the third after them.
  const three = await ask(1, 3);
  assert.deepEqual([three.records.length, three.page], [200, { size: 100, number: 1, pages: 2 }]);
  assert.deepEqual(titles(await ask(3, 1)), numbered(200, 50));
});

test("a calendar or timeline reads the days it shows, however many records come before them", async (context) => {
  const h = await home(context, "apps-list-window");
  // 150 deals in January, before the 5 in March the calendar shows: the query's first page of 100 has none of those.
  await h.seed(0, 150, (index) => ({ due: `2026-01-${String(1 + (index % 28)).padStart(2, "0")}`, visit: `2026-01-10T12:00:00.000Z` }));
  await h.seed(150, 5, (index) => ({ due: `2026-03-${String(index - 140).padStart(2, "0")}`, visit: `2026-03-${String(index - 140).padStart(2, "0")}T23:30:00.000Z`, ends: `2026-04-${String(index - 140).padStart(2, "0")}` }));
  // A record visited just before the month, late in UTC's day: the day around it is read too, for the home's time zone.
  await h.seed(155, 1, () => ({ due: "2026-02-20", visit: "2026-02-28T23:00:00.000Z" }));
  const appId = await h.app("Calendar", { all: { from: "deals", sort: "title" } });
  const ask = (windows) => h.runtime.query(h.ctx(h.person), { slug: appId, version: "live", screen: "main", query: "all", windows });

  assert.deepEqual(titles(await ask(null)).slice(-1), ["Deal 0099"], "without its days, the first 100 of them");
  const march = { from: "2026-03-01", to: "2026-04-04" };
  const byDate = await ask([{ date: "due", ...march }]);
  assert.deepEqual([titles(byDate), byDate.total], [numbered(150, 5), 5]);
  const byTime = await ask([{ date: "visit", ...march }]);
  assert.deepEqual(titles(byTime), [...numbered(150, 5), "Deal 0155"]);
  // A timeline: a bar from its start to its end, shown when it crosses the days; one without an end is its start's day.
  const april = await ask([{ start: "due", end: "ends", from: "2026-04-12", to: "2026-04-30" }]);
  assert.deepEqual(titles(april), numbered(152, 3));
  const unended = await ask([{ start: "due", end: "ends", from: "2026-01-28", to: "2026-02-25" }]);
  assert.deepEqual(titles(unended), ["Deal 0027", "Deal 0055", "Deal 0083", "Deal 0111", "Deal 0139", "Deal 0155"]);
  // Days that aren't days, or a field that isn't a date, leave the query as it is.
  assert.equal((await ask([{ date: "title", ...march }])).total, 156);
  assert.equal((await ask([{ date: "due", from: "March", to: "2026-04-04" }])).total, 156);
});

test("an export pages the table by record id, without counting it, each page read through the table's id index", async (context) => {
  const h = await home(context, "apps-list-export");
  await h.seed(0, 450);
  const call = h.browser({ member: { userId: h.userId, workspace: h.workspace } });
  const url = (after) => `/api/w/${h.workspace.slug}/app-data/tables/deals/records?size=200&after=${encodeURIComponent(after)}`;
  const pages = [];
  let after = "";
  const sent = [];
  for (let turn = 0; turn < 5; turn += 1) {
    let answer = null;
    sent.push(await statementsDuring(h.knex, async () => (answer = await call("GET", url(after))), /any_records/u));
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    pages.push(answer.body.records.map((record) => record[h.field("title")]));
    if (!answer.body.next) break;
    after = answer.body.next;
  }
  assert.deepEqual(pages.map((page) => page.length), [200, 200, 50]);
  assert.deepEqual(pages.flat().sort(), numbered(0, 450), "every record once");
  assert.deepEqual(sent.map((statements) => statements.filter(({ sql }) => /count\(/iu.test(sql)).length), [0, 0, 0], "no page counts the table");
  assert.deepEqual(sent.map((statements) => statements.length), [sent[0].length, sent[0].length, sent[0].length]);
  // The last page reads its own 50 rows (an index entry and a row each), not the 400 before it.
  const [read] = (await statementsDuring(h.knex, () => call("GET", url(after)), /any_records/u)).filter(({ sql }) => /^\s*select\b.*\blimit\b/isu.test(sql));
  await h.knex.raw("analyze any_records");
  const plan = await planOf(h.knex, read);
  assert.ok(plan.rowsRead <= 2 * 50, `the last page read ${plan.rowsRead} rows`);
  assert.ok(plan.indexes.has("any_records_tenant_resource_logical_id_unique"), [...plan.indexes].join(", "));
});

test("the hourly sweep keeps each script's newest 50 coding rounds and 90 days of send counts, in the same statements for many as for few", async (context) => {
  const h = await home(context, "apps-list-sweep");
  const day = (back) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  /** `scripts` scripts of a new app with 60 rounds each, and `stale` send counts from 91 days back, one a day, and today's. */
  const made = async (name, scripts, stale) => {
    const app = await h.appsService.createApp(h.person, { name }, h.options);
    const rounds = [];
    for (let script = 0; script < scripts; script += 1) {
      for (let round = 1; round <= 60; round += 1) {
        rounds.push({ workspace_id: h.workspaceId, app_id: app.id, script_key: `s${script}`, round, passed: round, failed: 0, failures: "[]" });
      }
    }
    for (let start = 0; start < rounds.length; start += 1000) await h.knex("app_script_rounds").insert(rounds.slice(start, start + 1000));
    const counts = [
      ...Array.from({ length: stale }, (_, index) => ({ day: day(91 + index), what: "notice" })),
      { day: day(90), what: "notice" },
      { day: day(0), what: "notice" }
    ];
    await h.knex("app_send_counts").insert(counts.map((row) => ({ ...row, workspace_id: h.workspaceId, app_id: app.id, count: 1 })));
    return app;
  };
  const kept = async (app) => ({
    rounds: (await h.knex("app_script_rounds").where({ app_id: app.id }).groupBy("script_key").select("script_key").min({ first: "round" }).max({ last: "round" }).count({ n: "*" }).orderBy("script_key"))
      .map((row) => [row.script_key, Number(row.first), Number(row.last), Number(row.n)]),
    // The day as the database writes it: node-postgres reads a date as the server's local midnight, which toISOString()
    // gives as the day before east of UTC.
    days: (await h.knex("app_send_counts").where({ app_id: app.id }).orderBy("day").select(h.knex.raw("day::text as day"))).map((row) => row.day)
  });
  const few = await made("Few", 2, 3);
  await h.scripts.prune(); // whatever else the database held
  const fewAgain = await made("Few again", 2, 3);
  const sweptFew = await queriesDuring(h.knex, () => h.scripts.prune());
  const many = await made("Many", 20, 300);
  let sweepReads = [];
  const sweptMany = await queriesDuring(h.knex, async () => {
    sweepReads = await statementsDuring(h.knex, () => h.scripts.prune(), /^\s*select\b.*app_send_counts/isu);
  });
  for (const app of [few, fewAgain]) assert.deepEqual(await kept(app), { rounds: [["s0", 11, 60, 50], ["s1", 11, 60, 50]], days: [day(90), day(0)] });
  const manyKept = await kept(many);
  assert.deepEqual([manyKept.rounds.length, manyKept.rounds.every(([, first, last, n]) => first === 11 && last === 60 && n === 50), manyKept.days], [20, true, [day(90), day(0)]]);
  assert.equal(sweptMany, sweptFew, `sweeping 200 rounds and 300 counts took ${sweptMany} statements, 20 and 3 took ${sweptFew}`);
  // A batch reads the old days' counts through ix_app_send_counts_day, not every app's counts: 300 old among 3,000 kept.
  await h.knex("app_send_counts").insert([
    ...Array.from({ length: 300 }, (_, index) => ({ day: day(91 + index), what: "email" })),
    ...Array.from({ length: 3000 }, (_, index) => ({ day: day(index % 90), what: `to:${index}@example.com` }))
  ].map((row) => ({ ...row, workspace_id: h.workspaceId, app_id: many.id, count: 1 })));
  await h.knex.raw("analyze app_send_counts");
  const batches = sweepReads.filter(({ sql }) => /\bday\b"?\s*<.*\blimit\b/isu.test(sql));
  assert.equal(batches.length, 1, sweepReads.map(({ sql }) => sql).join("\n"));
  const plan = await planOf(h.knex, batches[0]);
  // (A bitmap scan counts its index's entries and the rows it reads: the 300 old, and those deleted before them.)
  assert.deepEqual([[...plan.indexes], plan.rowsRead < 3000], [["ix_app_send_counts_day"], true], `${plan.rowsRead} rows read`);
});

test("removing a field used by 10 apps sends the same statements as by 2, each app a new version without it", async (context) => {
  const h = await home(context, "apps-list-remove");
  const parts = appsParts(h, { trustMs: Infinity });
  await h.registry.createTable(h.person, { key: "notes", fields: [{ key: "text", type: "text", required: true }, { key: "a", type: "text" }, { key: "b", type: "text" }] }, h.options);
  const using = async (prefix, count, key) => {
    const made = [];
    for (let index = 0; index < count; index += 1) {
      const name = `${prefix}${index}`;
      await h.appsService.createApp(h.person, { name }, h.options);
      const columns = [{ label: "Text", value: "=row.text" }, { label: "Field", value: `=row.${key}` }];
      const screen = { data: { all: { from: "notes" } }, content: [{ type: "table", rows: "=data.all", columns, empty: "No notes yet: add one." }] };
      assert.deepEqual((await h.appsService.saveDraft(h.person, name.toLowerCase(), { home: "main", screens: { main: screen } }, "v1", h.options)).errors, []);
      await h.appsService.publish(h.person, name.toLowerCase(), {}, h.options);
      made.push(name.toLowerCase());
    }
    return made;
  };
  const fewApps = await using("Few", 2, "a");
  const manyApps = await using("Many", 10, "b");
  const notes = (await parts.registry.loadTables(h.options)).find((table) => table.key === "notes");
  const fieldId = (key) => notes.fields.find((field) => field.key === key).id;
  let few = null;
  let many = null;
  const fewSent = await queriesDuring(h.knex, async () => (few = await parts.apps.removeField(h.person, fieldId("a"), h.options)));
  const manySent = await queriesDuring(h.knex, async () => (many = await parts.apps.removeField(h.person, fieldId("b"), h.options)));
  assert.deepEqual(few.affected.map((entry) => [entry.app, entry.version]), [["Few0", 2], ["Few1", 2]]);
  assert.deepEqual(many.affected.map((entry) => entry.version), Array(10).fill(2));
  for (const slug of [...fewApps, ...manyApps]) {
    const live = await parts.apps.get(slug, {}, h.options);
    assert.deepEqual([live.version.number, live.definition.screens.main.content[0].columns.map((column) => column.label)], [2, ["Text"]], slug);
  }
  const audits = await h.knex("audit_events").where({ workspace_id: h.workspaceId, action: "app" }).whereRaw("changes->'publishedVersion'->>'kind' = 'removal'").count({ n: "*" });
  assert.equal(Number(audits[0].n), 12, "each app's new version in its activity");
  assert.equal(manySent, fewSent, `10 apps took ${manySent} statements, 2 took ${fewSent}`);
});
