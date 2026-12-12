import assert from "node:assert/strict";
import test from "node:test";
import { TOTALS_UNSAID, createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";

// A script's tests run against stand-in records that answer records.totals as the data gate does (dataGate.js totals):
// at most 100 groups, the largest first (by count, or by the sum or average asked for), ties by the group, so a script
// that treats its totals as every group fails its own test, as it would fail live. Asked for every group (`all: true`)
// or a page of them (`page`), they answer as the gate does (D-164, amended 2026-12-12).
const deals = {
  id: "t_deals",
  key: "deals",
  label: "Deals",
  obsolete: false,
  fields: [
    { id: "f_stage", key: "stage", label: "Stage", type: "text", options: {}, obsolete: false },
    { id: "f_amount", key: "amount", label: "Amount", type: "number", options: {}, obsolete: false }
  ]
};
// 101 stages, one deal each worth its number, and stage s100 twice: the largest group by count and by sum.
const records = { deals: [...Array.from({ length: 101 }, (_, index) => ({ stage: `s${index}`, amount: index })), { stage: "s100", amount: 100 }] };

/** What a script's test run answers for `code` (main's body), or its error. */
async function ran(context, body, tested = records) {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { runTests } = createScriptChecks({ pool, ready: null });
  const code = `async function main() { ${body} }`;
  const [result] = await runTests({ key: "peek", kind: "action", summary: "peek", code, tests: [{ name: "peek", input: {}, records: tested, expect: null }] }, [deals]);
  return result.got ?? result.error;
}

const totalsSeen = (context, options) => ran(context, `
  const groups = await records.totals("deals", ${JSON.stringify(options)});
  return { groups: groups.length, first: groups[0], last: groups[groups.length - 1].key };`);

test("a script test's records.totals gives at most 100 groups, the most counted first, as the data gate does", async (context) => {
  assert.deepEqual(await totalsSeen(context, { groupBy: "stage" }), { groups: 100, first: { key: "s100", count: 2 }, last: "s98" });
});

test("a script test's records.totals of a sum gives at most 100 groups, the largest total first", async (context) => {
  assert.deepEqual(await totalsSeen(context, { groupBy: "stage", sum: "amount" }), { groups: 100, first: { key: "s100", count: 2, total: 200 }, last: "s1" });
});

test("a script test's records.totals breaks a tie by the group, as the database orders it", async (context) => {
  const tied = { deals: [{ stage: "c" }, { stage: "a" }, { stage: null }, { stage: "b" }] };
  assert.deepEqual(await ran(context, 'return (await records.totals("deals", { groupBy: "stage", all: true })).map((group) => group.key);', tied), [null, "a", "b", "c"]);
});

test("a script test's records.totals with all: true gives every group, the largest first", async (context) => {
  assert.deepEqual(await totalsSeen(context, { groupBy: "stage", all: true }), { groups: 101, first: { key: "s100", count: 2 }, last: "s99" });
});

test("a script test's records.totals by page says capped and the next page while more groups follow", async (context) => {
  const body = `
    const first = await records.totals("deals", { groupBy: "stage", sum: "amount", page: 1 });
    const second = await records.totals("deals", { groupBy: "stage", sum: "amount", page: first.next });
    return [[first.totals.length, first.capped, first.next, first.totals[0].key], [second.totals.length, second.capped, second.next, second.totals[0].key]];`;
  assert.deepEqual(await ran(context, body), [[100, true, 2, "s100"], [1, false, null, "s0"]]);
});

test("a script test's records.totals refuses a page that isn't 1, 2, …", async (context) => {
  assert.equal(await ran(context, 'return await records.totals("deals", { groupBy: "stage", page: 0 });'), "Error: records.totals: page is 1, 2, …, each 100 groups, the largest first.");
});

test("a script test's records.totals refuses all and page together", async (context) => {
  assert.equal(await ran(context, 'return await records.totals("deals", { groupBy: "stage", all: true, page: 1 });'), "Error: records.totals takes all: true for every group, or page: 1, 2, … for one page of them, not both.");
});

// The save check (D-164, amended 2026-12-12): each records.totals call says whether it reads every group or a page.
const checked = (code) => createScriptChecks({ pool: null, ready: null })
  .checkScript({ key: "peek", kind: "source", summary: "peek", code, tests: [{ name: "peek" }] }, [deals]).errors;

test("saving a script refuses a records.totals call that says neither all nor page, in the Builder's words", () => {
  assert.deepEqual(checked('async function main() { return await records.totals("deals", { groupBy: "stage", where: "=page == 1" }) }'), [{ path: "code", message: TOTALS_UNSAID }]);
  assert.equal(TOTALS_UNSAID, "records.totals answers at most the 100 largest groups: say in each call whether it reads every group (all: true, a record call for each 100 groups) or one page of them (page: 1, 2, …, answered as { totals, capped, next }).");
});

test("saving a script refuses a records.totals call whose options are out of sight", () => {
  assert.deepEqual(checked('async function main() { const asked = { groupBy: "stage", all: true }; return await records.totals("deals", asked) }'), [{ path: "code", message: TOTALS_UNSAID }]);
});

// A page or all: true inside another setting is that setting's: the call still reads the 100 largest as a list.
test("saving a script refuses a records.totals call whose page or all: true is inside another setting", () => {
  assert.deepEqual(checked('async function main(input) { const page = input.page; return await records.totals("deals", { groupBy: "stage", params: { page } }) }'), [{ path: "code", message: TOTALS_UNSAID }]);
  assert.deepEqual(checked('async function main() { return await records.totals("deals", { groupBy: "stage", where: "=stage == params.s", params: { s: "a", all: true } }) }'), [{ path: "code", message: TOTALS_UNSAID }]);
});

// Options chosen between objects in the call itself are said when every one of them says it.
test("saving a script takes records.totals options chosen between objects that each say all or page", () => {
  assert.deepEqual(checked('async function main(input) { return await records.totals("deals", (input.sum ? { groupBy: "stage", sum: "amount", all: true } : { groupBy: "stage", all: true })) }'), []);
});

test("saving a script refuses records.totals options chosen between objects when one says neither", () => {
  assert.deepEqual(checked('async function main(input) { return await records.totals("deals", input.sum ? { groupBy: "stage", sum: "amount", page: 1 } : { groupBy: "stage" }) }'), [{ path: "code", message: TOTALS_UNSAID }]);
});

test("saving a script takes records.totals named in a comment or a text, which is no call", () => {
  assert.deepEqual(checked(`async function main() {
    // records.totals( would read the 100 largest; /* records.totals( */ neither is a call
    return "records.totals(";
  }`), []);
});

// A template's ${…} is code, run as any other: a call there is checked; the template's own text is no call.
test("saving a script refuses a records.totals call inside a template's ${…} that says neither all nor page", () => {
  assert.deepEqual(checked('async function main() { return `${(await records.totals("deals", { groupBy: "stage" })).length} groups`; }'), [{ path: "code", message: TOTALS_UNSAID }]);
});

test("saving a script takes a records.totals call inside a template's ${…} that says all, beside template text naming it", () => {
  assert.deepEqual(checked('async function main() { return `records.totals( { ${(await records.totals("deals", { groupBy: "stage", all: true })).length} } records.totals(`; }'), []);
});

test("saving a script takes records.totals calls that read every group or a page", () => {
  assert.deepEqual(checked(`async function main(input) {
    const page = input.page;
    const all = await records.totals("deals", { groupBy: "stage", all: true, where: "=stage != params.s", params: { s: ")" } });
    const some = await records.totals("deals", { groupBy: (true ? "stage" : "x"), page }); // page: the one asked for
    const next = await records.totals("deals", { groupBy: "stage", page: some.next, params: {} });
    return [all, some, next];
  }`), []);
});
