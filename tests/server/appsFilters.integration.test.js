import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, holdRegistryClock } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { asMember, asOwner } from "../support/templateTests.mjs";

// A records piece filtering by several fields (D-334): `filter` lists them, and each is a row of chips narrowing the
// records in the query, as one field's always was (D-196). A person field is one "Mine" chip (the records whose field
// is the person using it), a yes/no field one chip naming the field (the records saying Yes), and a tags field a chip
// for each tag in use, with how many records hold it. A piece saved with one `filter` field works as it did.

const FIELDS = [
  { key: "name", type: "text", required: true },
  { key: "status", type: "choice", choices: ["New", "Doing", "Done"] },
  { key: "owner", type: "person" },
  { key: "urgent", type: "yesno" },
  { key: "tags", type: "tags" }
];

/** A home with a jobs table and an app whose screen `list` holds `piece`, saved and published: its gate, ctx, a second member, and readers. */
async function jobsApp(context, slug, piece) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  const ctx = await asOwner(home);
  const bo = await asMember(home, cleanup, "Bo");
  const { registry, gate, apps, runtime } = home.apps;
  await registry.createTable(ctx.actor, { key: "jobs", fields: FIELDS }, home.options);
  await apps.createApp(ctx.actor, { name: "Jobs" }, home.options);
  const definition = { home: "list", screens: { list: { content: [{ type: "records", kind: "list", from: "jobs", name: "job", empty: "No jobs yet.", ...piece }] } } };
  const saved = await apps.saveDraft(ctx.actor, "jobs", definition, "v1", home.options);
  assert.deepEqual(saved.errors, []);
  await apps.publish(ctx.actor, "jobs", {}, home.options);
  const appId = (await apps.find("jobs", home.options)).id;
  const ask = (query, state = {}) => runtime.query(ctx, { slug: appId, version: "live", screen: "list", query, state });
  /** The names of the jobs the piece shows with the screen's state as `state` says. */
  const shown = async (state) => (await ask("jobs_shown", state)).records.map((row) => row.name);
  return { home, ctx, bo, gate, ask, shown };
}

const SEVERAL = { filter: ["status", "owner", "urgent", "tags"] };

test("each field's chips offer its values in use, with how many records hold each", async (context) => {
  const { ctx, bo, gate, ask } = await jobsApp(context, "apps-filters-values", SEVERAL);
  await gate.create(ctx, "jobs", { name: "Sink", status: "New", owner: ctx.actor.id, urgent: true, tags: ["kitchen", "water"] });
  await gate.create(ctx, "jobs", { name: "Oven", status: "Done", owner: bo.actor.id, tags: ["kitchen"] });
  await gate.create(ctx, "jobs", { name: "Roof", status: "New", owner: ctx.actor.id });
  const totals = async (query) => (await ask(query)).totals.map((row) => [row.key, row.count]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  assert.deepEqual(await totals("jobs_status_values"), [["Done", 1], ["New", 2]]);
  assert.deepEqual(await totals("jobs_owner_values"), [[ctx.actor.id, 2]], "one Mine chip: the person's own records");
  assert.deepEqual(await totals("jobs_urgent_values"), [[true, 1]], "one chip: the records saying Yes");
  assert.deepEqual(await totals("jobs_tags_values"), [["kitchen", 2], ["water", 1]], "a chip for each tag in use");
});

test("each field's chip narrows the records, and chips of several fields narrow them together", async (context) => {
  const { ctx, bo, gate, shown } = await jobsApp(context, "apps-filters-narrow", SEVERAL);
  await gate.create(ctx, "jobs", { name: "Sink", status: "New", owner: ctx.actor.id, urgent: true, tags: ["kitchen", "water"] });
  await gate.create(ctx, "jobs", { name: "Oven", status: "Done", owner: bo.actor.id, urgent: true, tags: ["kitchen"] });
  await gate.create(ctx, "jobs", { name: "Roof", status: "New", owner: ctx.actor.id });
  await gate.create(ctx, "jobs", { name: "Gate", owner: bo.actor.id, urgent: false, tags: ["garden"] });

  await context.test("nothing picked shows every record", async () => {
    assert.deepEqual(await shown({}), ["Gate", "Oven", "Roof", "Sink"]);
  });
  await context.test("Mine shows the records whose person is the one using it", async () => {
    assert.deepEqual(await shown({ jobs_owner: "mine" }), ["Roof", "Sink"]);
  });
  await context.test("a yes/no field's chip shows the records saying Yes", async () => {
    assert.deepEqual(await shown({ jobs_urgent: "yes" }), ["Oven", "Sink"]);
  });
  await context.test("a tag's chip shows the records holding that tag", async () => {
    assert.deepEqual(await shown({ jobs_tags: "kitchen" }), ["Oven", "Sink"]);
  });
  await context.test("a choice's chip shows the records with that value", async () => {
    assert.deepEqual(await shown({ jobs_status: "New" }), ["Roof", "Sink"]);
  });
  await context.test("chips of several fields keep the records every one keeps", async () => {
    assert.deepEqual(await shown({ jobs_owner: "mine", jobs_urgent: "yes", jobs_tags: "kitchen" }), ["Sink"]);
  });
});

test("a piece saved with one filter field narrows by it as before", async (context) => {
  const { ctx, gate, shown } = await jobsApp(context, "apps-filters-older", { filter: "status" });
  await gate.create(ctx, "jobs", { name: "Sink", status: "New" });
  await gate.create(ctx, "jobs", { name: "Oven", status: "Done" });
  assert.deepEqual(await shown({ jobs_status: "Done" }), ["Oven"]);
});

test("a filter of a field no chips can show is refused, saying which fields can", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-filters-refused" });
  const ctx = await asOwner(home);
  const { registry, apps } = home.apps;
  await registry.createTable(ctx.actor, { key: "jobs", fields: [...FIELDS, { key: "hours", type: "number" }] }, home.options);
  await apps.createApp(ctx.actor, { name: "Jobs" }, home.options);
  const save = async (filter) => (await apps.saveDraft(ctx.actor, "jobs", {
    home: "list",
    screens: { list: { content: [{ type: "records", kind: "list", from: "jobs", name: "job", empty: "No jobs yet.", filter }] } }
  }, "v1", home.options)).errors.map((error) => `${error.path}: ${error.message}`);
  const words = 'is the field its filter chips narrow the records by, or a list of them, each a choice, text, link, person, yes/no or tags field of its table, such as "status" or ["status", "owner"].';
  assert.deepEqual(await save(["status", "hours"]), [`screens.list.content[0].filter: ${words}`]);
  assert.deepEqual(await save([]), [`screens.list.content[0].filter: ${words}`]);
  assert.deepEqual(await save(["status", "status"]), ["screens.list.content[0].filter: names status twice: each field's chips once."]);
});

test("the filtered records and each field's values cost the same statements at a few records as at hundreds", async (context) => {
  holdRegistryClock(context);
  const { home, ctx, bo, gate, ask } = await jobsApp(context, "apps-filters-cost", SEVERAL);
  const job = (index) => ({
    name: `Job ${String(index).padStart(3, "0")}`,
    status: ["New", "Doing", "Done"][index % 3],
    owner: index % 2 ? ctx.actor.id : bo.actor.id,
    urgent: index % 4 === 1,
    tags: [`t${index % 5}`, "all"]
  });
  const seed = async (from, count) => {
    for (let start = from; start < from + count; start += 100) {
      await gate.createMany(ctx, "jobs", Array.from({ length: Math.min(100, from + count - start) }, (_, offset) => job(start + offset)));
    }
  };
  const picked = { jobs_owner: "mine", jobs_urgent: "yes", jobs_tags: "all", jobs_status: "Done" };
  const reads = ["jobs_shown", "jobs_status_values", "jobs_owner_values", "jobs_urgent_values", "jobs_tags_values"];
  /** Each read's statements and answer with the chips picked. */
  const measured = async () => {
    const counts = {};
    const answers = {};
    for (const query of reads) counts[query] = await queriesDuring(home.knex, async () => (answers[query] = await ask(query, picked)));
    return { counts, answers };
  };
  await seed(0, 6);
  await ask("jobs_shown", picked); // the app and its tables, read once
  const few = await measured();
  await seed(6, 294);
  const many = await measured();
  assert.deepEqual(many.counts, few.counts);
  // Mine is the odd jobs, urgent every 4th from Job 001, Done every 3rd from Job 002: Job 005 and every 12th after it.
  assert.equal(few.answers.jobs_shown.total, 1);
  assert.equal(many.answers.jobs_shown.total, 25);
  assert.deepEqual(many.answers.jobs_tags_values.totals.find((row) => row.key === "all"), { key: "all", count: 300 });
});
