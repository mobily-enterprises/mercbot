import assert from "node:assert/strict";
import test from "node:test";
import { FIELD_TYPE_WORDS } from "../../packages/apps/src/shared/index.js";
import { FIELD_TYPES } from "../../packages/apps/src/server/registry.js";
import { TABLE_ACTIONS } from "../../packages/bots/src/server/tableTools.js";

// A field's type in words (BS2-7): one list in the apps' shared code, which the Apps screens (My data's fields) and a
// bot's card asking to add a field both read, so a type is never named two ways or shown as its code.
test("every field type a table can have is named in words, once", () => {
  assert.deepEqual(Object.keys(FIELD_TYPE_WORDS).sort(), [...FIELD_TYPES].sort());
});

test("a bot's card asking to add a field names its type in the shared words", () => {
  for (const type of FIELD_TYPES) {
    const question = TABLE_ACTIONS.table_field_add.question({ table: "contacts", tableName: "Contacts", field: { key: "extra", type } });
    assert.equal(question, `Shall I add a "Extra" field (${FIELD_TYPE_WORDS[type].toLowerCase()}) to Contacts?`, type);
  }
});
