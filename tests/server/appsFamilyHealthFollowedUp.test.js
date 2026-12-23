import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// What Family health's mark_followed_up writes, beside the count it says back (its own tests check only that): which
// events it marks Followed up and which it unmarks, as the script makes the call, on the script checks' own records.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

const marks = async (events, changed) => {
  const records = { family_members: [{ name: "Maya" }, { name: "Theo" }], health_events: events };
  const { value, calls } = await runTemplateScript(pool, "family_health", "mark_followed_up", { input: { changes: [{ action: "update", record: { id: changed } }] }, records });
  return { value, saved: calls.filter((call) => call.operation === "updateMany").map((call) => call.args[1]) };
};
const visit = (member, kind, on, values = {}) => ({ member, kind, on, ...values });

test("a later visit marks only the same person's earlier one of that kind Followed up", async () => {
  const events = [
    visit("1", "Dentist", "2025-12-10"),
    visit("2", "Dentist", "2025-11-01"),
    visit("1", "Eyes", "2025-10-01"),
    visit("1", "Dentist", "2026-06-10")
  ];
  assert.deepEqual(await marks(events, "4"), { value: { marked: 1 }, saved: [[{ id: "1", values: { followed_up: true } }]] });
});

test("an event that is the latest again is unmarked, and the one it outdates marked", async () => {
  // Maya's June visit was followed up by one noted as July, then corrected to April: June counts again.
  const events = [visit("1", "Dentist", "2026-06-10", { followed_up: true }), visit("1", "Dentist", "2026-04-02")];
  assert.deepEqual(await marks(events, "2"), {
    value: { marked: 2 },
    saved: [[{ id: "1", values: { followed_up: false } }, { id: "2", values: { followed_up: true } }]]
  });
});
