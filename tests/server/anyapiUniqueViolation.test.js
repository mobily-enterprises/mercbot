import assert from "node:assert/strict";
import test from "node:test";
import { uniqueViolationOf } from "../../packages/apps/src/server/anyapi.js";
import { createRecordChecks } from "../../packages/apps/src/server/recordChecks.js";

// The database's refusal of a unique value (D-140, amended 2026-12-17), as the record store and the database give it:
// the record store's, naming the field and value, or PostgreSQL's own on one of a table's unique keys, from a statement
// of the gate's own (an upgrade's fill), which names neither. Anything else isn't one.

test("the record store's unique refusal, however deep it's wrapped, names its field and value", () => {
  const store = { code: "REST_API_UNIQUE_VIOLATION", details: { field: "f_email", value: "ana@example.com" } };
  assert.deepEqual(uniqueViolationOf(new Error("saving failed", { cause: new Error("writing failed", { cause: store }) })), { field: "f_email", value: "ana@example.com" });
});

test("PostgreSQL's refusal on a table's unique key, wrapped, is one with no field or value", () => {
  const database = Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505", constraint: "any_records_unique_key_1" });
  assert.deepEqual(uniqueViolationOf(new Error("filling failed", { cause: database })), { field: undefined, value: null });
});

test("PostgreSQL's refusal on any other unique constraint isn't one", () => {
  for (const constraint of ["apps_slug_unique", "any_records_unique_key_", "any_records_unique_key_1_extra", undefined]) {
    assert.equal(uniqueViolationOf(Object.assign(new Error("duplicate key"), { code: "23505", constraint })), null, String(constraint));
  }
});

// The gate's words for it (recordChecks.js uniqueRefusal): the field's own where the refusal names one, and the table's
// where it names none, as a fill's statement breaking a key would.
const { uniqueRefusal } = createRecordChecks({ people: { activeIds: async () => [] } });
const CODES = { label: "Lab codes", fields: [{ id: "f_code", key: "code", label: "Code", type: "text" }] };
const refused = (error) => ({ status: error.statusCode, code: error.code, message: error.message });

test("a refusal naming its field is said in the field's words", () => {
  const store = { code: "REST_API_UNIQUE_VIOLATION", details: { field: "f_code", value: "X1" } };
  assert.deepEqual(refused(uniqueRefusal(CODES, new Error("saving failed", { cause: store }))),
    { status: 409, code: "apps_value_unique_taken", message: "Code: another record already has that, and each record's must be different." });
});

test("a refusal of one of the table's keys, naming no field, is said in the table's words", () => {
  const database = Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505", constraint: "any_records_unique_key_1" });
  assert.deepEqual(refused(uniqueRefusal(CODES, new Error("filling failed", { cause: database }))),
    { status: 409, code: "apps_value_unique_taken", message: "Lab codes: another record already has one of these values, and each record's must be different." });
});
