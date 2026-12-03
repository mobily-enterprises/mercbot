import assert from "node:assert/strict";
import test from "node:test";
import { isId } from "../../packages/bots/src/server/records/recordRows.js";

// The bots' repositories read a row by an id only when it is one their tables can hold (a positive bigint): anything
// else, past PostgreSQL's bigint included, is no row, so a request naming it is told it isn't there rather than failing.

test("a row id is a positive bigint: zero, signs, decimals and anything past PostgreSQL's bigint are none", () => {
  for (const id of ["1", "40", "9223372036854775807"]) assert.equal(isId(id), true, id);
  for (const id of ["", "0", "-3", "1.5", "abc", "01", "9223372036854775808", "9999999999999999999", "99999999999999999999", null, undefined]) {
    assert.equal(isId(id), false, String(id));
  }
});
