import assert from "node:assert/strict";
import test from "node:test";
import { createTrial } from "../../packages/apps/src/server/trial.js";
import { field } from "../support/appFields.mjs";

// What a tryout (app_try, D-71) says of a screen, which the Builder reads as a person sees it, and how it finds the button
// to press. The draft is given as a tryout prepares it; the runtime stands in for the queries' answers, shaped as the
// runtime answers them (a list's records by field name, a total's groups largest first).

const TOPICS = { id: "t_topics", key: "topics", label: "Topics", obsolete: false, fields: [field("f_name", "name", "text")] };
const SALES = { id: "t_sales", key: "sales", label: "Sales", obsolete: false, fields: [field("f_item", "item", "text"), field("f_qty", "qty", "number")] };
const INVOICES = {
  id: "t_invoices",
  key: "invoices",
  label: "Invoices",
  obsolete: false,
  fields: [field("f_number", "number", "text"), field("f_customer", "customer", "link", { table: "t_topics" }), field("f_issued", "issued", "date"), field("f_notes", "notes", "text"), field("f_paid", "paid", "yesno")]
};

/**
 * A tryout of `definition` (one screen, "main"), its queries answered by `answers` by name; `pressed` hears each press.
 * @param {object} definition
 * @param {Record<string, object>} answers
 */
function trying(definition, answers = {}) {
  const pressed = [];
  const runtime = {
    query: async (_ctx, { query }) => structuredClone(answers[query] ?? { records: [], total: 0 }),
    action: async (_ctx, ask) => {
      pressed.push(ask.path);
      return { effects: [], practice: { changes: [], wouldSend: [], simulated: [] } };
    }
  };
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const prepared = { version: { draft: true }, definition: { home: "main", screens: { main: definition } }, tables: [TOPICS, SALES, INVOICES], functions: undefined };
  return { pressed, tryScreen: (ask = {}) => trial.tryScreen({ options: {} }, { slug: "shop", ...ask }, { prepared }) };
}

test("pressing a label two buttons share is refused, naming each button's press path, and nothing is pressed", async () => {
  const { pressed, tryScreen } = trying({
    content: [
      { type: "button", label: "Save", do: [{ notify: "Saved one" }] },
      { type: "button", label: "Save", do: [{ notify: "Saved two" }] }
    ]
  });
  await assert.rejects(tryScreen({ press: "Save" }), {
    statusCode: 404,
    code: "apps_button_not_found",
    message: 'More than one button is labelled "Save"; give its press path instead. Buttons: "Save" (content/0/do), "Save" (content/1/do).'
  });
  assert.deepEqual(pressed, []);
});

test("a list picked from a query that doesn't run a script says so among the query errors, and shows nothing", async () => {
  const { tryScreen } = trying({
    data: { all: { from: "topics" }, picked: { of: "all", pick: "items" } },
    content: [{ type: "list", rows: "=data.picked", title: "=row.name" }]
  }, { all: { records: [{ id: "1", name: "Topic 1" }], total: 1 } });
  const { shown } = await tryScreen();
  assert.deepEqual(shown.queryErrors, [{ query: "picked", error: "The query it picks from doesn't run a script, or didn't answer." }]);
  assert.deepEqual(shown.parts, [{ list: "picked", items: [], total: 0, empty: "Nothing here yet.", presses: [] }]);
});

const SELECT_SCREEN = {
  state: { topics: { type: "string", default: "" } },
  data: { topics: { from: "topics", sort: "name" } },
  content: [{ type: "select", label: "Topics", bind: "state.topics", rows: "=data.topics", option: "=row.name", value: "=row.name", multiple: true }]
};
const THREE_TOPICS = { records: [{ id: "1", name: "Topic 1" }, { id: "2", name: "Topic 2" }, { id: "3", name: "Topic 3" }], total: 3 };

test("a select says the words of what's picked, joined, and how many options its menu holds", async () => {
  const { tryScreen } = trying(SELECT_SCREEN, { topics: THREE_TOPICS });
  const { shown } = await tryScreen({ state: { topics: "Topic 2,Topic 3" } });
  assert.deepEqual(shown.parts, [{ select: "topics", label: "Topics", picked: "Topic 2, Topic 3", bind: "state.topics", options: 3, multiple: true }]);
});

test("a select with nothing picked says All", async () => {
  const { tryScreen } = trying(SELECT_SCREEN, { topics: THREE_TOPICS });
  const { shown } = await tryScreen();
  assert.deepEqual(shown.parts[0].picked, "All");
});

test("totals past 8 groups show the first 8 and say how many more there are", async () => {
  const totals = Array.from({ length: 11 }, (_, index) => ({ key: `item ${index + 1}`, count: 11 - index, total: 11 - index }));
  const { tryScreen } = trying({
    data: { byItem: { from: "sales", groupBy: "item" } },
    content: [{ type: "totals", label: "By item", rows: "=data.byItem" }]
  }, { byItem: { totals } });
  const { shown } = await tryScreen();
  assert.deepEqual(shown.parts, [{
    totals: "By item",
    groups: totals.slice(0, 8).map((group) => ({ label: group.key, value: String(group.count) })),
    moreGroups: 3
  }]);
});

test("totals of 8 groups or fewer say nothing of more", async () => {
  const totals = Array.from({ length: 8 }, (_, index) => ({ key: `item ${index + 1}`, count: 1, total: 1 }));
  const { tryScreen } = trying({
    data: { byItem: { from: "sales", groupBy: "item" } },
    content: [{ type: "totals", label: "By item", rows: "=data.byItem" }]
  }, { byItem: { totals } });
  const { shown } = await tryScreen();
  assert.equal(Object.hasOwn(shown.parts[0], "moreGroups"), false);
  assert.equal(shown.parts[0].groups.length, 8);
});

// A record page's rows (D-177, library.js records), as the page shows them (AppField.vue): a field read from the
// page's record by its type, a row with nothing in it "Not set", and an optional row (hideEmpty) with nothing in it not
// at all, so an app's own tests see a record's linked and dated fields as a person does.
/** An invoice's page showing `rows` (a record page's field rows) of the invoice the runtime answers. */
function invoicePage(rows) {
  const { tryScreen } = trying({
    params: { id: { type: "string" } },
    data: { invoice: { record: "invoices", id: "=params.id" } },
    content: [{ type: "grid", columns: 2, content: rows }]
  }, { invoice: { record: { id: "5", number: "INV-1050", customer: { id: "2", label: "Topic 2" }, issued: "2026-06-01", notes: null, paid: null } } });
  return tryScreen({ params: { id: "5" } });
}

test("a record page's row shows a linked record by its label and a date as the page writes it", async () => {
  const { shown } = await invoicePage([
    { type: "field", label: "Customer", value: "=data.invoice.customer", hideEmpty: true },
    { type: "field", label: "Issued", value: "=data.invoice.issued", hideEmpty: true }
  ]);
  assert.deepEqual(shown.parts, [{ field: "Customer", value: "Topic 2" }, { field: "Issued", value: "1 Jun 2026" }]);
});

test("a record page's optional row with nothing in it isn't shown", async () => {
  const { shown } = await invoicePage([
    { type: "field", label: "Number", value: "=data.invoice.number", hideEmpty: true },
    { type: "field", label: "Notes", value: "=data.invoice.notes", hideEmpty: true }
  ]);
  assert.deepEqual(shown.parts, [{ field: "Number", value: "INV-1050" }]);
});

test("a record page's row that always shows says Not set when it has nothing in it", async () => {
  const { shown } = await invoicePage([{ type: "field", label: "Notes", value: "=data.invoice.notes" }]);
  assert.deepEqual(shown.parts, [{ field: "Notes", value: "Not set" }]);
});

test("a record page's yes/no row never set says No, and is shown even when optional", async () => {
  const { shown } = await invoicePage([{ type: "field", label: "Paid", value: "=data.invoice.paid", hideEmpty: true }]);
  assert.deepEqual(shown.parts, [{ field: "Paid", value: "No" }]);
});

// A button its showIf hides isn't on the screen, so neither a tryout nor an app's test (D-175) can press it, as a person
// can't: the press is refused in words, and nothing runs.
const FOLDER = {
  state: { open: { type: "bool", default: false } },
  content: [
    { type: "button", label: "Close", showIf: "=state.open", do: [{ set: { open: false } }] },
    { type: "row", showIf: "=state.open", content: [{ type: "button", label: "Tidy", do: [{ notify: "Tidied" }] }] },
    { type: "button", label: "Open", do: [{ set: { open: true } }] }
  ]
};
const HIDDEN = (label) => `"${label}" isn't on the screen right now (its showIf hides it), so it can't be pressed.`;

test("pressing a button its showIf hides is refused in words, and nothing is pressed", async () => {
  const { pressed, tryScreen } = trying(FOLDER);
  const tried = await tryScreen({ press: "Close" });
  assert.deepEqual([tried.pressed, pressed], [{ button: "Close", ok: false, error: HIDDEN("Close") }, []]);
});

test("pressing a button in a row its showIf hides is refused in words, and nothing is pressed", async () => {
  const { pressed, tryScreen } = trying(FOLDER);
  const tried = await tryScreen({ press: "Tidy" });
  assert.deepEqual([tried.pressed, pressed], [{ button: "Tidy", ok: false, error: HIDDEN("Tidy") }, []]);
});

test("a button its showIf shows is pressed", async () => {
  const { pressed, tryScreen } = trying(FOLDER);
  const tried = await tryScreen({ press: "Close", state: { open: true } });
  assert.deepEqual([tried.pressed.ok, pressed], [true, ["content/0/do"]]);
});
