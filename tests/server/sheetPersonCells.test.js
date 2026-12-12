import assert from "node:assert/strict";
import test from "node:test";
import { fromSheet } from "../../packages/apps/src/server/sheetInput.js";

// An imported sheet's person cell is a member's name (as exported) or id; a name two members share can't say which.
const table = { fields: [{ id: "f1", key: "owner", label: "Owner", type: "person" }] };
const members = new Map([["ana", ["1", "2"]], ["ben", ["3"]]]);

test("a person cell naming two members who share the name is refused, saying how many", () => {
  assert.throws(() => fromSheet(table, { f1: "Ana" }, new Map(), members), {
    statusCode: 400,
    code: "apps_person_value_ambiguous",
    message: 'Owner: 2 people in this home are called "Ana".'
  });
});

test("a person cell naming one member, in any case, is that member's id", () => {
  assert.deepEqual(fromSheet(table, { f1: " BEN " }, new Map(), members), { f1: "3" });
});

test("a person cell holding an id is that id", () => {
  assert.deepEqual(fromSheet(table, { f1: "2" }, new Map(), members), { f1: "2" });
});
