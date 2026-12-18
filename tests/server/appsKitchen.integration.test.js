import assert from "node:assert/strict";
import test, { after, before, describe, mock } from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// Shopping's Kitchen (D-171), installed from its template on the test database: an update takes what was bought before
// it as used up, once; a tick on the list puts a thing in the kitchen at once; Opened and Used up change it, each undone
// by its Undo; Pantry's kitchen() says what the screen shows; and reading the Kitchen costs the same with a few things
// as with hundreds. This home has no time zone, so its day is UTC's.

const TODAY = new Date().toISOString().slice(0, 10);
const daysFrom = (days) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const screens = __testables.TEMPLATES.find((template) => template.key === "shopping_list").definition.screens;
const placeOf = (screen, found) => `content/${screens[screen].content.findIndex(found)}`;
const THINGS = placeOf("kitchen", (part) => part.rows === "=data.things");
const ADD = placeOf("list", (part) => part.type === "input");
const WHERE = placeOf("list", (part) => part.key === "where");

// One home, its app installed and published once, and its steps in order, each its own test: each step goes on from the
// kitchen the one before left, as a person's would.
describe("the Kitchen, from the update that starts it to Pantry's answer", () => {
  const cleanup = cleanupStack({ after });
  let knex, capability, userId, workspaceId, options, gate, runtime, registry, ctx, slug, milk, bread, ids;
  const make = (table, values) => gate.create(ctx, table, values);
  const press = (screen, path, extra = {}) => runtime.action(ctx, { slug, version: "live", screen, path, ...extra });
  const query = (screen, name, extra = {}) => runtime.query(ctx, { slug, version: "live", screen, query: name, ...extra });
  const things = async () => (await query("kitchen", "things")).records;
  /** What Pantry, the app's bot, is answered when it calls the app's kitchen tool: its rows. */
  const pantryKitchen = async () => {
    const bot = buildAppTools({ apps: capability, directory: { findBot: async () => ({ name: "Pantry" }) }, call: options, botId: "1", chatBotId: null, userId, isBuilder: false, appSlug: slug, after: [], attempted: [], via: null });
    return JSON.parse((await bot.appCall.execute({ tool: "kitchen", input: {} }, {})).result.split("\n")[1]);
  };

  before(async () => {
    // Today stands still at noon of TODAY, the day the purchases are dated from, which the scripts' today() is too.
    mock.timers.enable({ apis: ["Date"], now: Date.parse(`${TODAY}T12:00:00Z`) });
    cleanup.after(() => mock.timers.reset());
    const home = await appsHome(cleanup, { slug: "apps-kitchen" });
    ({ knex, apps: capability, userId, workspaceId, options } = home);
    ({ gate, runtime, registry } = capability);
    await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
    ctx = home.ctx({ type: "person", id: String(userId), name: "Pat" });
    const installed = await capability.installTemplate(ctx, "shopping_list", {});
    assert.deepEqual(installed.errors, []);
    await capability.apps.publish(ctx.actor, installed.app.slug, {}, options);
    slug = installed.app.slug;
    const carton = await make("shopping_units", { name: "carton" });
    milk = await make("shopping_items", { name: "Milk", unit: carton.id, section: "Dairy", open_days: 5, closed_days: 10 });
    bread = await make("shopping_items", { name: "Bread", section: "Bakery", open_days: 4, opens_at_once: true });
    ids = Object.fromEntries((await registry.loadTables(options)).flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, field.id])));
  });

  // Its own timeout (JSKIT's rule for a test that needs more than its 10 s): two updates, each saving Shopping's 22 scripts
  // after running their tests (D-308), 10.3 s alone (2026-12-18), so about three times that.
  test("an update takes what was bought before the Kitchen as used up, once", { timeout: 30_000 }, async () => {
    const old = [await make("shopping_purchases", { item: milk.id, amount: 1, bought_on: daysFrom(-30) }), await make("shopping_purchases", { item: bread.id, amount: 1, bought_on: daysFrom(-3) })];
    assert.equal((await things()).length, 2, "in the kitchen before the update");
    // An app from the template before the Kitchen came: it hasn't run the Kitchen's upgrade.
    await knex("apps").where({ slug, workspace_id: workspaceId }).update({ template_upgrades: JSON.stringify([]) });
    const { upgrades } = await capability.updateFromTemplate(ctx, slug);
    assert.deepEqual(upgrades.map((upgrade) => upgrade.id), ["kitchen-old-purchases"]);
    for (const purchase of old) assert.equal((await gate.get(ctx, "shopping_purchases", purchase.id))[ids["shopping_purchases.used_up"]], true);
    assert.deepEqual(await things(), []);
    assert.deepEqual((await capability.updateFromTemplate(ctx, slug)).upgrades, [], "never again");
  });

  test("ticking a thing bought on the list puts it in the kitchen at once", async () => {
    await press("list", `${ADD}/onEnter`, { typed: "2 milk" });
    const [want] = (await query("list", "wants")).records;
    // This home has no shops: its tick asks Which shop?, whose Save keeps it at none (D-308).
    assert.deepEqual((await press("list", `${WHERE}/content/2/do`, { state: { picked: want.id, where: "" } })).effects, [{ notify: "Got Milk." }, { closeDialog: "where" }]);
    assert.deepEqual((await things()).map(({ id, ...thing }) => thing), [{ item: "Milk", item_id: milk.id, state: "Unopened", used: 0, left: 10, life: "10 days left", detail: "bought today" }]);
  });

  test("Opened opens it today, and its Undo makes it unopened again", async () => {
    const [thing] = await things();
    // What happened, with the thing's name: the button's own Undo snackbar says it.
    assert.deepEqual((await press("kitchen", `${THINGS}/trailing/button/do`, { row: thing })).effects, [{ notify: "Milk opened" }]);
    assert.deepEqual((await things()).map(({ id, ...row }) => row), [{ item: "Milk", item_id: milk.id, state: "Open", used: 0, left: 5, life: "5 days left", detail: "opened today" }]);
    await press("kitchen", `${THINGS}/trailing/button/undo`, { row: thing });
    assert.deepEqual((await things()).map(({ id, ...row }) => [row.state, row.life]), [["Unopened", "10 days left"]]);
  });

  test("Used up takes it out of the kitchen, and its Undo puts it back", async () => {
    const [thing] = await things();
    // Used up is the row's tick (D-308).
    assert.deepEqual((await press("kitchen", `${THINGS}/leading/checkbox/do`, { row: thing })).effects, [{ notify: "Milk used up." }]);
    assert.deepEqual(await things(), []);
    await press("kitchen", `${THINGS}/leading/checkbox/undo`, { row: thing });
    assert.deepEqual((await things()).map((row) => row.id), [thing.id]);
  });

  test("Pantry's kitchen() says what the Kitchen shows, and Use first the reddest", async () => {
    await make("shopping_purchases", { item: bread.id, amount: 1, bought_on: daysFrom(-3) });
    const screen = await things();
    assert.deepEqual(screen.map((row) => [row.item, row.state, row.used, row.life]), [["Bread", "Open", 0.75, "1 day left"], ["Milk", "Unopened", 0, "10 days left"]]);
    assert.deepEqual((await query("kitchen", "first")).records.map((row) => row.item), ["Bread"]);
    // An item's page shows only its own things in the kitchen.
    assert.deepEqual((await query("item", "kitchen", { params: { id: bread.id } })).records.map((row) => [row.item, row.left]), [["Bread", 1]]);
    assert.deepEqual(await pantryKitchen(), screen);
  });

  const MORE = "More is in the kitchen than this: shown are the 100 longest there and the 100 opened and the 100 bought most lately. Mark what's used up and the rest show.";
  // `count` things, each an item of its own in cartons as Milk is (so the things read have what the few had: their units
  // to name), keeping 3 days once open, unopened and bought a day apart from `from` days ago back.
  const fill = async (name, count, from) => {
    await gate.importRecords(ctx, "shopping_items", Array.from({ length: count }, (_, index) => ({ [ids["shopping_items.name"]]: `${name} ${index}`, [ids["shopping_items.unit"]]: "carton", [ids["shopping_items.open_days"]]: "3" })));
    const made = new Map();
    for (let number = 1; made.size < count; number += 1) {
      const { records } = await gate.read(ctx, "shopping_items", { page: { size: 100, number } });
      if (!records.length) break;
      for (const record of records) if (String(record[ids["shopping_items.name"]]).startsWith(`${name} `)) made.set(String(record[ids["shopping_items.name"]]), record.id);
    }
    assert.equal(made.size, count);
    await gate.importRecords(ctx, "shopping_purchases", Array.from({ length: count }, (_, index) => ({
      [ids["shopping_purchases.item"]]: String(made.get(`${name} ${index}`)), [ids["shopping_purchases.amount"]]: "1", [ids["shopping_purchases.bought_on"]]: daysFrom(-from - index)
    })));
  };

  test("reading the Kitchen costs the same with hundreds of things in it as with twice as many, and says when there are more", async () => {
    // The screen reads its three lists with one query, the kitchen script's run they're picked from (appRuntime.js).
    const read = () => query("kitchen", "kitchen");
    // The home's tables are kept for 5 seconds (registry.js TRUST_MS): read them afresh just before each count, so their
    // refresh never lands inside one count and not the other.
    const counted = async () => {
      await registry.changed(options, { inPlace: true });
      await registry.loadTables(options);
      return queriesDuring(knex, read);
    };
    await read();
    const few = await counted();
    assert.equal((await query("kitchen", "more")).records.length, 0, "Milk and Bread: nothing more");
    // 300 things bought 40 to 339 days ago, then 300 more bought 400 to 699 days ago.
    await fill("Thing", 300, 40);
    const hundreds = await counted();
    // Past the 100 the kitchen reads, its run also reads the 100 opened and the 100 bought most lately, and the items of
    // the 200 things now read take a second read: a step at the 100th thing, the same from then on (16 when the screen
    // ran the script once for each of its three lists).
    assert.equal(hundreds - few, 8);
    await fill("Old thing", 300, 400);
    assert.equal(await counted(), hundreds);
    const shown = await things();
    assert.equal(shown.length, 200, "the 100 longest in the kitchen and the 100 bought most lately");
    assert.deepEqual([shown.filter((row) => row.item.startsWith("Old thing ")).length, shown.filter((row) => row.item.startsWith("Thing ")).length], [100, 98]);
    assert.deepEqual((await query("kitchen", "more")).records, [{ text: MORE }]);
  });

  test("past the 100 longest in the kitchen, what was opened or bought lately is in the Kitchen, Use first and Pantry's answer", async () => {
    // A jar bought long ago and opened 2 days ago, keeping 3 days once open: neither among the 100 longest there nor the
    // 100 bought most lately. Bread, bought 3 days ago, opens at once and keeps 4.
    const jam = await make("shopping_items", { name: "Jam", section: "Pantry", open_days: 3, closed_days: 365 });
    await make("shopping_purchases", { item: jam.id, amount: 1, bought_on: daysFrom(-200), opened_on: daysFrom(-2) });
    const first = (await query("kitchen", "first")).records;
    assert.deepEqual(first.map((row) => [row.item, row.life, row.detail]), [["Bread", "1 day left", "bought 3d ago"], ["Jam", "1 day left", "opened 2d ago"]]);
    const shown = await things();
    assert.equal(shown.length, 201);
    assert.deepEqual(shown.slice(0, 2).map((row) => [row.item, row.state, row.left]), [["Bread", "Open", 1], ["Jam", "Open", 1]]);
    assert.ok(shown.some((row) => row.item === "Milk"), "Milk, bought today");
    const answer = await pantryKitchen();
    assert.deepEqual(answer.slice(0, 2).map((row) => row.item), ["Bread", "Jam"]);
    // The 100 that go off soonest, so the answer fits a bot's, and a last row saying there's more.
    assert.equal(answer.length, 101);
    assert.deepEqual(answer.at(-1), { id: null, item: "More in the kitchen", item_id: null, state: "More", used: null, left: null, life: "More is in the kitchen than this: these are the 100 that go off soonest of the 100 longest there and the 100 opened and the 100 bought most lately.", detail: "" });
  });
});
