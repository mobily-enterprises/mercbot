import assert from "node:assert/strict";
import test from "node:test";
import { createScriptChecks, titlesAsked, toolInputProblems, whereFor } from "../../packages/apps/src/server/scriptChecks.js";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";

// What a script must be to be saved (scriptChecks.js checkScript), its reads' settings (titles, where) and its saved
// tests' stand-ins for the records and the web: each refusal in the words the Builder reads. The tool settings' other
// refusals are in appsScriptTools.test.js, a job's timetable's in appsSandbox.test.js.

const { checkScript } = createScriptChecks({ pool: null, ready: null });
const DEALS = {
  id: "t1",
  key: "deals",
  label: "Deals",
  obsolete: false,
  fields: [
    { id: "f1", key: "name", label: "Name", type: "text", options: {}, obsolete: false },
    { id: "f2", key: "amount", label: "Amount", type: "number", options: {}, obsolete: false },
    { id: "f3", key: "shout", label: "Shout", type: "text", options: { formula: '=f1 + "!"' }, obsolete: false }
  ]
};
/** A script that saves but for what `more` changes. */
const script = (more = {}) => ({ key: "tidy", kind: "action", summary: "Tidies the deals", code: "async function main() {}", tests: [{}], ...more });
/** `input`'s refusals as "path: message". */
const refusals = (input, tables = [DEALS]) => checkScript(input, tables).errors.map(({ path, message }) => `${path}: ${message}`);
/** What `work` threw. */
const thrown = (work) => {
  try {
    work();
  } catch (error) {
    return error.message;
  }
  return "nothing";
};

test("a script is refused a kind other than action, source, rule, function or job", () => {
  assert.deepEqual(refusals(script({ kind: "macro" })), ["kind: must be one of: action, source, rule, function, job."]);
});

test("a script is refused without a summary for people to read", () => {
  assert.deepEqual(refusals(script({ summary: "   " })), ["summary: say in a sentence what it does, for people to read."]);
});

test("a script is refused without code", () => {
  assert.deepEqual(refusals(script({ code: " \n" })), ["code: needs the script, defining function main."]);
  assert.deepEqual(refusals(script({ code: undefined })), ["code: needs the script, defining function main."]);
});

test("a script's code is at most 20,000 characters", () => {
  const sized = (length) => `async function main() {}${" ".repeat(length - 24)}`;
  assert.deepEqual(refusals(script({ code: sized(20000) })), []);
  assert.deepEqual(refusals(script({ code: sized(20001) })), ["code: at most 20000 characters."]);
});

test("a script has at most 20 tests", () => {
  assert.deepEqual(refusals(script({ tests: Array(20).fill({}) })), []);
  assert.deepEqual(refusals(script({ tests: Array(21).fill({}) })), ["tests: at most 20 tests."]);
});

test("a rule names a live table of the home, and runs on create, update or putting away only", () => {
  const old = { ...DEALS, id: "t2", key: "old_deals", obsolete: true };
  assert.deepEqual(refusals(script({ kind: "rule", settings: { table: "old_deals" } }), [DEALS, old]), ["settings.table: must name a table of this home: deals."]);
  assert.deepEqual(refusals(script({ kind: "rule", settings: { table: "deals", on: ["create", "delete"] } })), ["settings.on: lists create, update and/or markObsolete."]);
  assert.deepEqual(checkScript(script({ kind: "rule", settings: { table: "deals" } }), [DEALS]).settings, { table: "t1", on: ["create", "update"] });
  assert.deepEqual(refusals(script({ kind: "rule", settings: { table: "deals", on: ["update", "markObsolete"] } })), []);
  assert.deepEqual(checkScript(script({ kind: "rule", settings: { table: "deals", on: ["update", "markObsolete"] } }), [DEALS]).settings, { table: "t1", on: ["update", "markObsolete"] });
});

test("a function names at most 6 arguments, each starting with a small letter", () => {
  const words = "settings.params: names the function's arguments (at most 6), e.g. [\"amount\"].";
  const fn = (params) => refusals(script({ kind: "function", key: "with_vat", settings: { params } }));
  assert.deepEqual(fn(["a", "b", "c", "d", "e", "f"]), []);
  assert.deepEqual(fn(["a", "b", "c", "d", "e", "f", "g"]), [words]);
  assert.deepEqual(fn(["Amount"]), [words]);
});

test("a function can't take the name of a formula's built-in function", () => {
  assert.deepEqual(refusals(script({ kind: "function", key: "today", settings: { params: [] } })), ['key: "today" is a built-in function of formulas; choose another name.']);
});

test("a job's watch names a table of the home and runs on create, update or any", () => {
  assert.deepEqual(refusals(script({ kind: "job", settings: { watch: { table: "invoices" } } })), ["settings.watch.table: must name a table of this home."]);
  assert.deepEqual(refusals(script({ kind: "job", settings: { watch: { table: "deals", on: "delete" } } })), ["settings.watch.on: must be create, update or any."]);
  assert.deepEqual(checkScript(script({ kind: "job", settings: { watch: { table: "deals" } } }), [DEALS]).settings, { watch: { table: "t1", on: "any" } });
});

test("a job's time is a time of day like 08:30, in a time zone like Europe/Rome", () => {
  assert.deepEqual(refusals(script({ kind: "job", settings: { every: "day", at: "8:30" } })), ["settings.at: a time like 08:30."]);
  assert.deepEqual(refusals(script({ kind: "job", settings: { every: "day", at: "24:00" } })), ["settings.at: a time like 08:30."]);
  assert.deepEqual(refusals(script({ kind: "job", settings: { every: "day", timeZone: "Mars/Olympus" } })), ['settings.timeZone: a time zone like Europe/Rome, or "home" for the home\'s own.']);
  assert.deepEqual(checkScript(script({ kind: "job", settings: { every: "day", at: "23:59", timeZone: "Europe/Rome" } }), [DEALS]).settings, { every: "day", at: "23:59", timeZone: "Europe/Rome" });
});

test("a tool's settings are an object", () => {
  for (const tool of ["What to buy", ["description"], null]) {
    assert.deepEqual(refusals(script({ kind: "source", settings: { tool } })), ["settings.tool: is { description, input, writes? }."]);
  }
});

test("a tool is given an object of named values, or nothing", () => {
  const tool = { input: { shop: "string" } };
  assert.deepEqual(toolInputProblems(tool, "Tesco"), ["the input is an object of named values"]);
  assert.deepEqual(toolInputProblems(tool, ["Tesco"]), ["the input is an object of named values"]);
  assert.deepEqual(toolInputProblems({ input: {} }, undefined), []);
});

test("a read's titles is true or left out", () => {
  assert.equal(titlesAsked(DEALS, {}), false);
  assert.equal(titlesAsked(DEALS, { titles: true }), true);
  assert.equal(thrown(() => titlesAsked(DEALS, { titles: "yes" })), "titles is true, for each link's record's title under titles, or left out.");
});

test("a read's titles are refused on a table with a field called titles", () => {
  const titled = { ...DEALS, fields: [...DEALS.fields, { id: "f9", key: "titles", label: "Titles", type: "text", options: {}, obsolete: false }] };
  assert.equal(thrown(() => titlesAsked(titled, { titles: true })), "Deals has a field called titles, so its links' titles can't come back under that name.");
  const gone = { ...DEALS, fields: [...DEALS.fields, { id: "f9", key: "titles", label: "Titles", type: "text", options: {}, obsolete: true }] };
  assert.equal(titlesAsked(gone, { titles: true }), true, "a removed field called titles hides nothing");
});

test("a read's where is a formula starting with =", () => {
  assert.equal(thrown(() => whereFor(DEALS, "name == 'Acme'", {})), 'where is a formula starting with "=", like "=stage == params.stage".');
});

test("a read's where can't filter on a calculated field, and says to filter on what it's worked out from", () => {
  assert.equal(thrown(() => whereFor(DEALS, "=shout == 'Acme!'", {})), "where: \"shout\" is calculated, so it can't be filtered on: filter on the fields it's worked out from");
});

test("a read's where can't filter on a field the table doesn't have", () => {
  assert.equal(thrown(() => whereFor(DEALS, "=colour == 'red'", {})), "where: names a field this table doesn't have");
});

// A saved test's records stand-ins make, change and put away many records as the data gate does (manyRecords.js): at most
// 100 a call, and each record once a call. A script sees each refusal thrown, as a live run's.
test("a saved test's many-record writes take at most 100 records a call, and change each record once", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { runTests } = createScriptChecks({ pool, ready: null });
  const code = `async function main() {
  const said = [];
  const tries = [
    () => records.createMany("deals", Array.from({ length: 101 }, () => ({ name: "x" }))),
    () => records.updateMany("deals", Array.from({ length: 101 }, () => ({ id: "1", values: { name: "y" } }))),
    () => records.updateMany("deals", [{ id: "1", values: "y" }]),
    () => records.updateMany("deals", [{ id: "1", values: { name: "y" } }, { id: "1", values: { name: "z" } }]),
    () => records.markObsoleteMany("deals", Array.from({ length: 101 }, () => "1")),
    async () => (await records.createMany("deals", Array.from({ length: 100 }, () => ({ name: "x" })))).length
  ];
  for (const attempt of tries) {
    try {
      said.push(await attempt());
    } catch (error) {
      said.push(error.message);
    }
  }
  return said;
}`;
  const expect = [
    "createMany takes a list of at most 100 records' values.",
    "updateMany takes a list of at most 100 { id, values }.",
    "updateMany takes a list of at most 100 { id, values }.",
    "updateMany changes each record once a call.",
    "markObsoleteMany takes a list of at most 100 ids.",
    100
  ];
  const results = await runTests({ kind: "action", code, tests: [{ name: "many", input: {}, records: { deals: [{ id: "1", name: "Acme" }] }, expect }] }, [DEALS]);
  assert.deepEqual(results, [{ name: "many", passed: true }]);
});

test("a saved test with no web answer for an address a script fetches fails, naming the address", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { runTests } = createScriptChecks({ pool, ready: null });
  const code = "async function main() { return (await web.fetch('https://example.com/rates')).json }";
  const results = await runTests({ kind: "action", code, tests: [
    { name: "answered", input: {}, web: { "https://example.com/rates": { eur: 1 } }, expect: { eur: 1 } },
    { name: "unanswered", input: {}, web: { "https://example.com/other": {} }, expect: null }
  ] }, [DEALS]);
  assert.deepEqual(results, [
    { name: "answered", passed: true },
    { name: "unanswered", passed: false, expected: null, error: "Error: no web answer for https://example.com/rates in this test", logs: [] }
  ]);
});
