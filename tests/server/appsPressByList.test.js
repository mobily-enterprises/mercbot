import assert from "node:assert/strict";
import test from "node:test";
import { checkAppTests } from "../../packages/apps/src/shared/appTests.js";
import { createAppTests } from "../../packages/apps/src/server/appTests.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";
import { field } from "../support/appFields.mjs";

// A press names the list it's on (D-175, amended 2026-12-12): by the heading a person reads above it, a row starting
// with one or its tab's title, or by the query its rows come from, as app_try shows the list. So a tryout or an app's own
// test presses "(open an item)" or "(tick)" on one of a screen's several lists by what it's called, never by where it
// sits, which a screen's change moves; and a line items part's own buttons (Add line, Add, Save, a line's Edit and
// Remove) are on its list, as the part runs (lines.js). The draft is given as a tryout prepares it; the runtime stands
// in, hearing each press.

const ITEMS = { id: "t_items", key: "items", label: "Items", obsolete: false, fields: [field("f_name", "name", "text"), field("f_got", "got", "yesno")] };

/** A shopping screen: what's wanted (no heading: its query names it), then "Got today" under its heading, in a pane. */
const SHOPPING = {
  data: { wants: { from: "items", where: "=got == false" }, got: { from: "items", where: "=got == true" } },
  content: [
    { type: "button", label: "Bring in your old list", do: [{ notify: "Brought" }] },
    { type: "list", rows: "=data.wants", title: "=row.name", onOpen: [{ notify: "A want" }], leading: { checkbox: { checked: "=row.got", do: [{ notify: "Ticked" }] } }, empty: "Nothing to get." },
    {
      type: "supporting",
      label: "Today",
      content: [
        { type: "text", value: "Got today" },
        { type: "list", rows: "=data.got", title: "=row.name", onOpen: [{ notify: "A got" }], leading: { checkbox: { checked: "=row.got", do: [{ notify: "Ticked" }] } }, empty: "Nothing got yet." }
      ]
    }
  ]
};

/** A tryout of SHOPPING (the app's home screen, "list"); `pressed` hears each press's path. */
function trying() {
  const pressed = [];
  const runtime = {
    query: async () => ({ records: [], total: 0 }),
    action: async (_ctx, ask) => {
      pressed.push(ask.path);
      return { effects: [], practice: { changes: [], wouldSend: [], simulated: [] } };
    }
  };
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const prepared = { version: { draft: true }, definition: { home: "list", screens: { list: SHOPPING } }, tables: [ITEMS], functions: undefined };
  return { pressed, tryScreen: (ask) => trial.tryScreen({ options: {} }, { slug: "shopping", ...ask }, { prepared }) };
}

test("a row's press names its list by the heading above it, and presses that list's button", async () => {
  const { pressed, tryScreen } = trying();
  const { pressed: result } = await tryScreen({ press: "(open an item)", list: "got today" });
  assert.equal(result.ok, true);
  assert.deepEqual(pressed, ["content/2/content/1/onOpen"]);
});

test("a row's press names its list by the query its rows come from", async () => {
  const { pressed, tryScreen } = trying();
  await tryScreen({ press: "(tick)", list: "wants" });
  assert.deepEqual(pressed, ["content/1/leading/checkbox/do"]);
});

test("a press on a list the screen hasn't is refused, naming the lists it has, and nothing is pressed", async () => {
  const { pressed, tryScreen } = trying();
  await assert.rejects(tryScreen({ press: "(open an item)", list: "Running low" }), {
    statusCode: 404,
    code: "apps_list_not_found",
    message: 'No list "Running low" with a button to press on this screen. Its lists, by their query, heading or tab: "wants", "got", "Got today".'
  });
  assert.deepEqual(pressed, []);
});

test("a press its list hasn't is refused, naming the buttons on that list, and nothing is pressed", async () => {
  const { pressed, tryScreen } = trying();
  await assert.rejects(tryScreen({ press: "Bring in your old list", list: "wants" }), {
    statusCode: 404,
    code: "apps_button_not_found",
    message: 'No button "Bring in your old list" on the list "wants". Buttons: "(open an item)" (content/1/onOpen), "(tick)" (content/1/leading/checkbox/do).'
  });
  assert.deepEqual(pressed, []);
});

/** What the save check says of a saved test with these steps on SHOPPING. */
const problems = (steps) => {
  const found = [];
  checkAppTests({ home: "list", screens: { list: SHOPPING }, tests: [{ name: "Ticking milk", steps }] }, { report: (path, message) => found.push(`${path} ${message}`) });
  return found;
};

test("a saved test's step may press a row on a list named by its heading or its query", () => {
  assert.deepEqual(problems([{ press: "(tick)", list: "Got today", expect: { shows: ["Milk"] } }, { press: "(open an item)", list: "wants" }]), []);
});

test("a saved test's step naming a list the screen hasn't is refused, naming its lists", () => {
  assert.deepEqual(problems([{ press: "(tick)", list: "Running low", expect: { shows: ["Milk"] } }]), [
    'tests[0].steps[0].list no list "Running low" with a button to press on the screen list. Its lists, by their query, heading or tab: "wants", "got", "Got today".'
  ]);
});

test("a saved test's step pressing what its list hasn't is refused, naming the list's buttons", () => {
  assert.deepEqual(problems([{ press: "Bring in your old list", list: "wants", expect: { shows: ["Milk"] } }]), [
    'tests[0].steps[0].press no button "Bring in your old list" on the list "wants" of the screen list. Buttons: "(open an item)", "(tick)". If a button was renamed, change the test\'s press to match.'
  ]);
});

test("a saved test's step naming a list without a press is refused, saying how", () => {
  assert.deepEqual(problems([{ list: "wants", expect: { shows: ["Milk"] } }]), [
    'tests[0].steps[0].list names the list a press is on, by the heading above it, its tab\'s title or its query, with the press: { "list": "Got today", "press": "(untick)" }.'
  ]);
});

/** A job's page with its parts as line items (lines.js): as it runs, a grid of "Parts used", its lines and their buttons. */
const JOB = {
  params: { id: { type: "string" } },
  data: { job: { record: "jobs", id: "=params.id" } },
  content: [
    { type: "button", label: "Save", do: [{ notify: "Saved the job" }] },
    { type: "lines", label: "Parts used", record: "=data.job", table: "parts", link: "job", columns: [{ label: "Part", value: "=row.part" }], fields: ["part"] }
  ]
};
const JOBS = { id: "t_jobs", key: "jobs", label: "Jobs", obsolete: false, fields: [field("f_title", "title", "text")] };
const PARTS = { id: "t_parts", key: "parts", label: "Parts", obsolete: false, fields: [field("f_part", "part", "text"), field("f_job", "job", "link", { target: "t_jobs" })] };

/** A tryout of `screen` (the app's only one, "job", a job's page), with what it pressed. */
function tryingJob(screen = JOB) {
  const pressed = [];
  const runtime = {
    query: async () => ({ records: [], total: 0, record: null }),
    action: async (_ctx, ask) => {
      pressed.push(ask.path);
      return { effects: [], practice: { changes: [], wouldSend: [], simulated: [] } };
    }
  };
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const prepared = { version: { draft: true }, definition: { home: "job", screens: { job: screen } }, tables: [JOBS, PARTS], functions: undefined };
  return { pressed, tryJob: (ask = {}) => trial.tryScreen({ options: {} }, { slug: "jobs", params: { id: "1" }, ...ask }, { prepared }) };
}

test("a line items part's own buttons are pressed on its list, by its heading", async () => {
  const { pressed, tryJob } = tryingJob();
  await tryJob({ press: "Add line", list: "Parts used" });
  await tryJob({ press: "Save", list: "Parts used" });
  const refused = await tryJob({ press: "Save" }).then(() => null, (error) => error.message);
  assert.deepEqual([pressed, refused], [
    ["content/1/content/2/do", "content/1/content/4/content/0/buttons/0/do"],
    'More than one button is labelled "Save"; give its press path instead. Buttons: "Save" (content/0/do), "Edit" (content/1/content/1/rowActions/0/do), "Remove" (content/1/content/1/rowActions/1/do), "Add line" (content/1/content/2/do), "Add" (content/1/content/3/content/0/buttons/0/do), "Save" (content/1/content/4/content/0/buttons/0/do).'
  ]);
});

// A row's press names its row on the rows it sits on, read by their query: rows worked out by a formula of a query's
// rows aren't one query's, so a row named there by its values is refused in words, and nothing is pressed.
test("a row's press on rows no one query gives is refused, saying it has no row to name", async () => {
  const filtered = {
    data: { jobs: { from: "jobs" } },
    content: [{
      type: "table",
      rows: "=data.jobs.filter(r, r.title != \"\")",
      columns: [{ label: "Job", value: "=row.title" }],
      rowActions: [{ type: "button", label: "Say it", do: [{ notify: "=row.title" }] }],
      empty: "No jobs."
    }]
  };
  const { pressed, tryJob } = tryingJob(filtered);
  const tried = await tryJob({ press: "Say it", row: { title: "Boiler" } });
  assert.deepEqual([tried.pressed, pressed], [{ button: "Say it", ok: false, error: "This press isn't on a list or table's rows, so it has no row to name." }, []]);
});

test("a saved test's step may press a line items part's buttons on its list", () => {
  const found = [];
  checkAppTests({ home: "job", screens: { job: JOB }, tests: [{ name: "Adding a part", steps: [{ press: "Add line", list: "Parts used" }, { press: "Add", list: "Parts used", expect: { notify: "Added" } }] }] }, {
    report: (path, message) => found.push(`${path} ${message}`)
  });
  assert.deepEqual(found, []);
});

test("a line's Edit and Remove are pressed on its line items' list", async () => {
  const { pressed, tryJob } = tryingJob();
  await tryJob({ press: "Edit", list: "Parts used" });
  await tryJob({ press: "Remove", list: "Parts used" });
  assert.deepEqual(pressed, ["content/1/content/1/rowActions/0/do", "content/1/content/1/rowActions/1/do"]);
});

test("a tryout shows a line items part by its label, with what can be pressed on it", async () => {
  const { tryJob } = tryingJob();
  const { shown } = await tryJob();
  assert.deepEqual(shown.parts[1], {
    lines: "Parts used",
    presses: [
      { label: "Edit", press: "content/1/content/1/rowActions/0/do" },
      { label: "Remove", press: "content/1/content/1/rowActions/1/do" },
      { label: "Add line", press: "content/1/content/2/do" },
      { label: "Add", press: "content/1/content/3/content/0/buttons/0/do" },
      { label: "Save", press: "content/1/content/4/content/0/buttons/0/do" }
    ]
  });
});

test("a line items part's button in a part its showIf hides isn't pressed, as the screen shows it", async () => {
  const hidden = { ...JOB, content: [{ type: "grid", showIf: "=false", content: [JOB.content[1]] }] };
  const { pressed, tryJob } = tryingJob(hidden);
  const { pressed: result } = await tryJob({ press: "Add line", list: "Parts used" });
  assert.deepEqual([result.ok, result.error, pressed], [false, '"Add line" isn\'t on the screen right now (its showIf hides it), so it can\'t be pressed.', []]);
});

test("a row's press names its list by a row starting with its heading, or by its tab's title", async () => {
  const screen = {
    data: { low: { from: "items" }, all: { from: "items" } },
    content: [
      { type: "row", content: [{ type: "text", value: "Running low" }, { type: "button", label: "Add them all", do: [{ notify: "Added" }] }] },
      { type: "list", rows: "=data.low", title: "=row.name", onOpen: [{ notify: "Low" }], empty: "None low." },
      { type: "tabs", tabs: [{ title: "Everything", content: [{ type: "list", rows: "=data.all", title: "=row.name", onOpen: [{ notify: "All" }], empty: "None." }] }] }
    ]
  };
  const pressed = [];
  const runtime = { query: async () => ({ records: [], total: 0 }), action: async (_ctx, ask) => (pressed.push(ask.path), { effects: [], practice: { changes: [], wouldSend: [], simulated: [] } }) };
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const prepared = { version: { draft: true }, definition: { home: "list", screens: { list: screen } }, tables: [ITEMS], functions: undefined };
  for (const list of ["Running low", "Everything"]) await trial.tryScreen({ options: {} }, { slug: "s", press: "(open an item)", list }, { prepared });
  assert.deepEqual(pressed, ["content/1/onOpen", "content/2/tabs/0/content/0/onOpen"]);
});

test("a saved test's step fills a line items form's link by the title of a starting record, on its list", async () => {
  const screen = {
    ...JOB,
    content: [{ type: "lines", label: "Parts used", record: "=data.job", table: "parts", link: "job", columns: [{ label: "Part", value: "=row.part" }], fields: ["part", "supplier"] }]
  };
  const SUPPLIERS = { id: "t_suppliers", key: "suppliers", label: "Suppliers", obsolete: false, titleFieldId: "f_name", fields: [field("f_name", "name", "text")] };
  const parts = { ...PARTS, fields: [...PARTS.fields, field("f_supplier", "supplier", "link", { target: "t_suppliers" })] };
  const loaded = { version: { draft: true }, definition: { home: "job", screens: { job: screen }, tests: [] }, tables: [JOBS, parts, SUPPLIERS] };
  const tried = [];
  const trial = {
    prepare: async () => loaded,
    tryScreen: async (_ctx, ask) => {
      tried.push(ask.values);
      return { pressed: { ok: true, saved: [], effects: [{ notify: "Added Hinge" }] }, shown: { screen: "job", parts: [] } };
    }
  };
  const copy = { practice: () => ({ changes: [] }), empty: async () => {}, drop: async () => {} };
  const gate = { create: async (_ctx, table) => ({ id: table === "suppliers" ? "9" : "1" }) };
  const appTests = createAppTests({ apps: { get: async () => loaded }, trial, gate, practices: { forTest: () => copy } });
  const saved = { name: "Adding a part", given: [{ table: "suppliers", values: { name: "Acme" } }], steps: [{ press: "Add", list: "Parts used", values: { part: "Hinge", supplier: "Acme" }, expect: { notify: "Added Hinge" } }] };
  const outcome = await appTests.run({ options: {} }, { slug: "jobs", tests: [saved] });
  assert.deepEqual([tried, outcome.line], [[{ part: "Hinge", supplier: "9" }], "Tests: 1 of 1 pass"]);
});
