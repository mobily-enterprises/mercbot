import assert from "node:assert/strict";
import test from "node:test";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";
import { LIBRARY } from "../../packages/bots/src/server/templates.js";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// What the library's bot templates tell their bots to read (D-130): data_query answers one page, at most 50 records (20
// unless asked) with how many match, so a template asks for the rows its work uses with a where, reads the rest of a
// bigger set with data_export, and looks related rows up once, never one by one. A stand-in for the model can't follow
// the words, so these tests hold the words and run each where they give through the bot's own tool at a realistic size.

/** Everything a template tells its bot: its job, every skill and every routine. */
const wordsOf = (slug) => {
  const template = LIBRARY.get(slug);
  return [
    template.instructions,
    ...template.skills.flatMap((skill) => [skill.description, skill.instructions]),
    ...template.routines.map((routine) => routine.what)
  ].join("\n");
};

// The wheres the templates give, run below as written.
const LOW_STOCK = "where quantity <= reorder_at";
const NO_REORDER_POINT = "where !(reorder_at > 0)";
const SUGGESTED = 'where status == "Suggested"';
const NEWEST_QUOTES = "sort -issued, limit 50";
const OPEN_LEADS = 'where stage != "Lost"';
const OPEN_DEALS = 'where stage in ["New", "Proposal"]';

test("Par Level asks for the stock at or below its reorder point and the stock with none, never every row", () => {
  const words = wordsOf("stock-reorder-planner");
  assert.equal(words.includes("Read every row of the Stock items table"), false);
  assert.equal(/read the Stock items table, add/u.test(words), false, "its routine reads the low items, not the table");
  assert.ok(words.includes(LOW_STOCK) && words.includes(NO_REORDER_POINT), "both wheres, as run below");
  assert.ok(
    words.includes("a page holds at most 50, so when a total is more than the records it gave, read that where with data_export."),
    "more than a page of them is read whole"
  );
});

test("Par Level reads the Suggested reorders once, not once for each item", () => {
  assert.ok(wordsOf("stock-reorder-planner").includes(`Suggested rows once (data_query ${SUGGESTED})`));
});

test("Nest Egg reads a month's transactions whole before adding any, so none goes in twice past a page", () => {
  const words = wordsOf("money-check-in");
  // Each person's own My transactions table (its rename by the security pass, 2026-12-23).
  assert.ok(words.includes("read that month's rows in the My transactions table whole, with data_export"));
  assert.ok(words.includes("worked out from the month's rows read whole"), "a month's totals too");
});

test("Longhand takes the next Planned topic from the plan, not the first page of every topic", () => {
  const words = wordsOf("blog-article-desk");
  assert.equal(words.includes('the rows of the "Article plan" table (data_query)'), false);
  assert.ok(words.includes('data_query where status == "Planned", sorted by planned_for, limit 1'));
});

test("Parley asks for the words still being learned in the person's language, not every word of it", () => {
  assert.ok(wordsOf("language-practice-partner").includes('where language is theirs and known != "Known"'));
});

test("Rapport reads the open leads, then their contacts in one read, not whole tables page by page or a contact at a time", () => {
  const words = wordsOf("customer-follow-up");
  assert.equal(words.includes("read the contacts, crm_contacts and deals tables"), false);
  assert.ok(words.includes(`the crm_contacts rows still open (data_query ${OPEN_LEADS})`));
  assert.ok(words.includes("their contacts' last contacted dates and tags in one read of the contacts table with data_export, never a contact at a time"));
  assert.ok(words.includes(`data_query ${OPEN_DEALS}`), "the open deals, as run below");
});

test("Shortlist's weekly status reads the candidates still in play, not every candidate ever", () => {
  const words = wordsOf("recruiting-coordinator");
  assert.equal(/On each run, read the Candidates table/u.test(words), false);
  assert.ok(words.includes('where stage in ["Applied", "Interview", "Offer"]'));
});

test("Gauge reads the weeks its charts show, and past a page of them with data_export", () => {
  const words = wordsOf("weekly-kpi-report");
  assert.ok(words.includes("where week_starting >= the first of the last twelve weeks"));
  assert.ok(words.includes("with several measures that's more than its page of 50, so when its total is more than the records it gave, read " +
    "that where with data_export."));
});

test("Tender takes the next quote number from the highest of the newest quotes, compared as a number", () => {
  const words = wordsOf("quote-writer");
  assert.ok(words.includes(`highest number among the newest quotes (data_query ${NEWEST_QUOTES}), its digits compared as a number, never as text`));
  assert.equal(words.includes("sort -number"), false);
});

test("the templates' wheres find every matching record among more than a page of them", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const records = await startBotRecords(knex, cleanup);
  const home = await appsHome(cleanup, { slug: "bot-template-reads", knex, records });
  const { apps, userId, workspaceId: homeId, options: call } = home;
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: homeId, name: "Par Level", color: "#F59312" }).returning("id");
  const botId = bot.id;
  cleanup.after(() => knex("bots").where({ id: botId }).del());
  const chat = await seedChat(knex, { homeId, people: [userId], bots: [botId] });
  const tools = buildAppTools({ apps, directory: records.directory, call, botId, conversationId: chat.id, chatBotId: chat.chatBotIds.get(String(botId)), userId, isBuilder: false, after: [], attempted: [], via: null, postLead: async () => {}, attempt: async () => ({ status: "waiting_for_approval" }) });
  const query = async (input) => {
    const answer = await tools.dataQuery.execute(input, {});
    assert.equal(answer.error, undefined, JSON.stringify(answer));
    return { total: answer.total, records: JSON.parse(answer.records.split("\n")[1]) };
  };
  const ctx = home.ctx({ type: "person", id: String(userId), name: "Pat" });
  // The templates' tables, as adding their bots makes them.
  for (const slug of ["stock-reorder-planner", "quote-writer", "customer-follow-up"]) {
    for (const table of LIBRARY.get(slug).tables) await (typeof table === "string" ? apps.catalog.ensureTable(ctx, table) : apps.catalog.ensureOwnTable(ctx, table));
  }
  const tables = await apps.registry.loadTables(call);
  const byKeys = (key, values) => {
    const table = tables.find((entry) => entry.key === key && !entry.obsolete);
    return Object.fromEntries(Object.entries(values).map(([name, value]) => [table.fields.find((field) => field.key === name).id, value]));
  };
  const importRows = async (key, rows) => assert.deepEqual((await apps.gate.importRecords(ctx, key, rows.map((row) => byKeys(key, row)))).errors ?? [], []);

  // 120 stock items: 6 at or below their reorder point, 4 with none set, the rest above it.
  const items = Array.from({ length: 120 }, (_, index) => ({ name: `Item ${String(index).padStart(3, "0")}`, quantity: 50, reorder_at: 10 }));
  for (const index of [3, 17, 40, 66, 90, 119]) items[index].quantity = index % 2 ? 10 : 2;
  for (const index of [5, 55, 77, 101]) delete items[index].reorder_at;
  await importRows("items", items);
  const whole = await query({ table: "items", limit: 50 });
  assert.deepEqual([whole.total, whole.records.length], [120, 50], "a read of every row stops at a page");
  const low = await query({ table: "items", where: LOW_STOCK.replace("where ", ""), limit: 50 });
  assert.deepEqual([low.total, low.records.map((row) => row.name).sort()], [6, ["Item 003", "Item 017", "Item 040", "Item 066", "Item 090", "Item 119"]]);
  const unset = await query({ table: "items", where: NO_REORDER_POINT.replace("where ", ""), limit: 50 });
  assert.deepEqual([unset.total, unset.records.map((row) => row.name).sort()], [4, ["Item 005", "Item 055", "Item 077", "Item 101"]]);

  // 60 reorders, 3 of them Suggested: read once, all three.
  const [someItem] = (await query({ table: "items", limit: 1 })).records;
  await importRows("reorders", Array.from({ length: 60 }, (_, index) => ({ item: someItem.id, quantity: 1, status: index % 20 === 0 ? "Suggested" : "Ordered" })));
  assert.equal((await query({ table: "reorders", where: SUGGESTED.replace("where ", ""), limit: 50 })).total, 3);

  // 60 quotes, the newest issued last: the newest 50 hold the newest quote, whose number is the highest.
  await importRows("quotes", Array.from({ length: 60 }, (_, index) => ({ number: `Q-${String(index + 1).padStart(4, "0")}`, title: "Work", issued: `2026-10-${String((index % 30) + 1).padStart(2, "0")}` })).map((row, index) => (index >= 30 ? { ...row, issued: row.issued.replace("2026-10", "2026-11") } : row)));
  const [sort, limit] = NEWEST_QUOTES.split(", ");
  const newest = (await query({ table: "quotes", sort: sort.replace("sort ", ""), limit: Number(limit.replace("limit ", "")) })).records.map((row) => row.number);
  assert.deepEqual([newest.length, newest[0]], [50, "Q-0060"]);

  // 70 contacts, 45 of them leads and 10 of those lost: the open ones, past the 20 a plain read gives.
  await importRows("contacts", Array.from({ length: 70 }, (_, index) => ({ name: `Lead ${String(index).padStart(2, "0")}` })));
  const contacts = await query({ table: "contacts", limit: 50 });
  await importRows("crm_contacts", contacts.records.slice(0, 45).map((contact, index) => ({ contact: contact.id, stage: index < 10 ? "Lost" : "Lead" })));
  const open = await query({ table: "crm_contacts", where: OPEN_LEADS.replace("where ", ""), limit: 50 });
  assert.equal(open.total, 35);
  // 60 deals, 24 of them still open (New or Proposal): a stage in a list, as Rapport and Shortlist ask.
  await importRows("deals", Array.from({ length: 60 }, (_, index) => ({ title: `Deal ${index}`, stage: ["New", "Proposal", "Won", "Lost", "Won"][index % 5] })));
  assert.equal((await query({ table: "deals", where: OPEN_DEALS.replace("where ", ""), limit: 50 })).total, 24);
});
