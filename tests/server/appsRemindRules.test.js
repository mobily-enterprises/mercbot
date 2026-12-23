import assert from "node:assert/strict";
import test from "node:test";
import { cleanRemind, remindLead, remindWords } from "../../packages/apps/src/shared/reminders.js";

// A date-and-time field's reminder (D-334, packages/apps/src/shared/reminders.js): how long before it may be, the words
// of its own it may carry, and how it reads in words on a screen and to a bot.

const LEAD_PROBLEM = "reminds a number of minutes, hours or days before (\"15m\", \"1h\", \"1d\"), at most 30 days.";
const table = { fields: [{ id: "f1", key: "host", label: "Who hosts" }] };

test("a reminder may be as long as 30 days before, in any unit", () => {
  assert.deepEqual([remindLead("30d"), remindLead("720h"), remindLead("43200m")], [2_592_000_000, 2_592_000_000, 2_592_000_000]);
  assert.deepEqual(cleanRemind({ who: "members", before: "30d" }), { remind: { who: "members", before: "30d" } });
});

test("a reminder longer than 30 days before is refused, in any unit", () => {
  assert.deepEqual([remindLead("31d"), remindLead("721h"), remindLead("43201m")], [null, null, null]);
  assert.deepEqual(cleanRemind({ who: "members", before: "31d" }), { problem: LEAD_PROBLEM });
  assert.deepEqual(cleanRemind({ who: "members", before: "721h" }), { problem: LEAD_PROBLEM });
});

test("a reminder's own words may be 200 characters, and no more", () => {
  const most = "x".repeat(200);
  assert.deepEqual(cleanRemind({ who: "members", before: "1h", text: most }), { remind: { who: "members", before: "1h", text: most } });
  assert.deepEqual(cleanRemind({ who: "members", before: "1h", text: `${most}x` }), { problem: "has a reminder's words of at most 200 characters." });
});

test("a reminder whose own words are only spaces keeps none", () => {
  assert.deepEqual(cleanRemind({ who: "members", before: "1h", text: "  " }), { remind: { who: "members", before: "1h" } });
});

test("a reminder for the home reads \"everyone in the home\", one unit in the singular", () => {
  assert.equal(remindWords(table, { who: "members", before: "1h" }), "reminds everyone in the home 1 hour before");
});

test("a reminder for a person field reads its key, by id or by key, more than one unit in the plural", () => {
  assert.equal(remindWords(table, { who: "f1", before: "2d" }), "reminds host 2 days before");
  assert.equal(remindWords(table, { who: "host", before: "15m" }), "reminds host 15 minutes before");
});

test("a reminder's person field reads as a screen names it", () => {
  assert.equal(remindWords(table, { who: "f1", before: "1d" }, (field) => field.label), "reminds Who hosts 1 day before");
});

test("a reminder with no lead it may have reads as nothing", () => {
  assert.equal(remindWords(table, { who: "members", before: "soon" }), "");
});
