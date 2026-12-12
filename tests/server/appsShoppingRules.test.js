import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// Shopping's rules a script test in the template can't reach (D-166): what a database that folds only A to Z makes
// take_off, a typed line and the old list do, the presses that write nothing, what Add them all reads and writes as the
// home's purchases grow, and the list screen's words beside the script's. A run's record calls are counted as the
// script makes them, on the script checks' own records.
const READS = new Set(["list", "get", "totals", "query"]);
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

const shopping = () => __testables.TEMPLATES.find((template) => template.key === "shopping_list");
const range = (count, make) => Array.from({ length: count }, (_, index) => make(index));
const daysBefore = (today, days) => new Date(Date.parse(`${today}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
const asciiLower = (text) => String(text).replace(/[A-Z]/gu, (letter) => letter.toLowerCase());

/**
 * The stand-in for a database with the C locale, whose lower() folds A to Z only, so "Éclair" is "Éclair" there, never
 * "éclair": it answers a list's lookup by `name.lowerAscii() in` the names (a parameter or written out) from the script
 * checks' records, read a page at a time without the lookup, and the names folded so. The scripts' checks fold all of
 * Unicode, as a database with another locale does.
 */
const cLocale = (group, operation, args, call) => {
  const [table, options] = args;
  const lookup = group === "records" && operation === "list" ? /^=(?:(.*) && )?name\.lowerAscii\(\) in (.+)$/u.exec(String(options?.where ?? "")) : null;
  if (!lookup) return undefined;
  const [, rest, list] = lookup;
  const names = list === "params.names" ? options.params.names : JSON.parse(list);
  return (async () => {
    const found = [];
    for (let page = 1; ; page += 1) {
      const rows = await call(group, operation, [table, { ...(rest ? { where: `=${rest}` } : {}), limit: 100, page }]);
      found.push(...rows.filter((row) => names.includes(asciiLower(row.name))));
      if (rows.length < 100) return found.slice(0, options.limit ?? 100);
    }
  })();
};
/** A run's creates, as [table, the item it names]. */
const createsOf = (calls) => calls.filter((call) => call.operation === "create").map((call) => [call.args[0], call.args[1].item ?? call.args[1].name]);

test("take_off finds a name cased beyond ASCII in a database that folds only A to Z, reading the whole list", async () => {
  // 101 things on the list, Éclair the last, on the second page of the list.
  const records = {
    shopping_items: [{ name: "Éclair" }, ...range(100, (index) => ({ name: `Thing ${index}` }))],
    shopping_wants: [...range(100, (index) => ({ name: `Thing ${index}`, item: String(index + 2), added: "2026-11-28", done: false, removed: false })), { name: "Éclair", item: "1", added: "2026-11-28", done: false, removed: false }]
  };
  const { value, calls } = await runTemplateScript(pool, "shopping_list", "take_off", { today: "2026-11-29", input: { item: "éclair" }, records }, cLocale);
  assert.deepEqual(value, { notify: "Taken off the list: Éclair." });
  // The lookup by name, then the list a page at a time, then Éclair, the 101st, taken off.
  assert.deepEqual(calls.map(({ operation, args }) => [operation, operation === "update" ? args[1] : (args[1].page ?? null)]), [["list", null], ["list", 1], ["list", 2], ["update", "101"]]);
  assert.deepEqual(calls.at(-1).args[2], { removed: true });
});

test("a line typed finds its item named beyond ASCII in another case in a database that folds only A to Z, never making a second", async () => {
  const records = { shopping_items: [{ name: "Éclair", section: "Bakery" }], shopping_wants: [] };
  const { value, calls } = await runTemplateScript(pool, "shopping_list", "add", { today: "2026-11-29", input: { text: "éclair" }, records }, cLocale);
  assert.deepEqual(value, { notify: "Added Éclair." });
  assert.deepEqual(createsOf(calls), [["shopping_wants", "1"]]);
});

test("the old list finds its item named beyond ASCII in another case in a database that folds only A to Z, never making a second", async () => {
  const records = { shopping_items: [{ name: "Éclair", section: "Bakery" }], shopping_wants: [], list_items: [{ kind: "shopping", title: "éclair", done: false }] };
  const { value, calls } = await runTemplateScript(pool, "shopping_list", "import_old_list", { today: "2026-11-29", input: {}, records }, cLocale);
  assert.deepEqual(value, { notify: "Brought in 1 from your old list." });
  assert.deepEqual(createsOf(calls), [["shopping_wants", "1"]]);
});

// The presses that change nothing: the template's own tests see only that they say nothing back, so that they write
// nothing is read here, from the record calls each run makes.
/** Shopping's `script` run with `input` on `records` on 2026-11-29: what it said and the record writes it made. */
async function writesOf(script, input, records) {
  const { value, calls } = await runTemplateScript(pool, "shopping_list", script, { today: "2026-11-29", input, records });
  return [value, calls.filter((call) => !READS.has(call.operation))];
}
const kitchen = (more) => ({
  shopping_shops: [{ name: "Coles", position: 1 }, { name: "Aldi", position: 2 }],
  shopping_items: [{ name: "Milk", section: "Dairy" }, { name: "Coffee", section: "Pantry" }],
  ...more
});
const milkWanted = (values) => ({ name: "Milk", item: "1", amount: 1, added: "2026-11-28", done: false, removed: false, ...values });

test("take_off leaves a thing already ticked off as it is", async () => {
  const records = kitchen({ shopping_wants: [milkWanted({ done: true, bought_on: "2026-11-29" })] });
  assert.deepEqual(await writesOf("take_off", { item: "Milk" }, records), [{}, []]);
});

test("take_off with nothing named takes nothing off", async () => {
  assert.deepEqual(await writesOf("take_off", {}, kitchen({ shopping_wants: [milkWanted()] })), [{}, []]);
});

test("bought on a thing ticked off already doesn't get it again", async () => {
  const records = kitchen({ shopping_wants: [milkWanted({ done: true, bought_on: "2026-11-29" })], shopping_purchases: [{ item: "1", amount: 1, bought_on: "2026-11-29" }] });
  assert.deepEqual(await writesOf("bought", { id: "1" }, records), [{}, []]);
});

test("put_back on a thing not ticked leaves it on the list and keeps its purchase", async () => {
  const records = kitchen({ shopping_wants: [milkWanted()], shopping_purchases: [{ item: "1", amount: 1, bought_on: "2026-11-29" }] });
  assert.deepEqual(await writesOf("put_back", { id: "1" }, records), [{}, []]);
});

test("put_back of a thing got on a shop's way round, without its shop, puts nothing back", async () => {
  const records = kitchen({ shopping_wants: [], shopping_purchases: [{ item: "2", shop: "1", amount: 1, bought_on: "2026-11-29" }] });
  assert.deepEqual(await writesOf("put_back", { id: null, item: "2" }, records), [{}, []]);
});

test("put_back of a thing not got at that shop today puts nothing back", async () => {
  // Coffee got at Coles today and at Aldi on an earlier day: neither is Aldi's today.
  const records = kitchen({ shopping_wants: [], shopping_purchases: [{ item: "2", shop: "1", amount: 1, bought_on: "2026-11-29" }, { item: "2", shop: "2", amount: 1, bought_on: "2026-11-16" }] });
  assert.deepEqual(await writesOf("put_back", { id: null, item: "2", shop: "2" }, records), [{}, []]);
});

/** `items` things, each bought twice a week apart, the last a week ago (so each runs out today), the first five on the list. */
function runningLow(items) {
  const today = "2026-11-29";
  return {
    shopping_units: [{ name: "carton" }],
    shopping_items: range(items, (index) => ({ name: `Thing ${index}`, unit: "1", section: "Pantry" })),
    shopping_wants: range(5, (index) => ({ name: `Thing ${index}`, item: String(index + 1), amount: 1, added: today, done: false, removed: false })),
    shopping_purchases: range(items * 2, (index) => ({ item: String((index % items) + 1), amount: 2, bought_on: daysBefore(today, 14 - 7 * Math.floor(index / items)) }))
  };
}

test("Add them all reads the same with 10 things bought as with 300, and writes what it adds in one call", async () => {
  const runOf = async (items) => {
    const { value, calls } = await runTemplateScript(pool, "shopping_list", "add_running_low", { today: "2026-11-29", input: {}, records: runningLow(items) });
    const reads = calls.filter((call) => READS.has(call.operation)).map((call) => `${call.operation} ${call.operation === "query" ? call.args[0].from : call.args[0]}`);
    const writes = calls.filter((call) => !READS.has(call.operation)).map((call) => [`${call.operation} ${call.args[0]}`, call.args[1].length]);
    return { value, reads, writes };
  };
  const reads = ["list shopping_wants", "query shopping_purchases", "list shopping_items"];
  // Ten bought, five on the list: the other five go on. Three hundred: past the 100 soonest due, 40 a press.
  assert.deepEqual(await runOf(10), { value: { notify: "Added 5 running low to the list." }, reads, writes: [["createMany shopping_wants", 5]] });
  assert.deepEqual(await runOf(300), { value: { notify: "Added 40 running low to the list. Press it again for the rest." }, reads, writes: [["createMany shopping_wants", 40]] });
});

test("past the 100 soonest due, the list's Running low says so in the words to_buy uses", () => {
  const MORE = "More is running low than this: only the 100 soonest due are worked out. Buy some of these and the rest show.";
  const partsIn = (nodes) => (nodes || []).flatMap((node) => [node, ...partsIn(node.type === "dialog" ? [] : node.content)]);
  const notices = partsIn(shopping().definition.screens.list.content).filter((part) => part.type === "text" && part.showIf === "=size(data.more) > 0").map((part) => part.value);
  assert.deepEqual(notices, [MORE]);
  assert.ok(shopping().scripts.find((script) => script.key === "to_buy").code.includes(`const MORE = "${MORE}";`));
});
