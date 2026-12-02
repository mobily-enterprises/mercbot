import assert from "node:assert/strict";
import test from "node:test";
import { firstHomeName } from "../../packages/homes/src/server/firstHomeName.js";
import { personName } from "../../packages/homes/src/server/personName.js";

// D-36: each person's first home is called after them, and the others in a home see a person by their name.

test("a person's first home is called after their first name, else their email's, else My home", () => {
  assert.equal(firstHomeName({ displayName: "sam smith", email: "other@example.com" }), "Sam's home");
  assert.equal(firstHomeName({ displayName: "", email: "kim.lee@example.com" }), "Kim's home");
  assert.equal(firstHomeName({ email: "ana@example.com" }), "Ana's home");
  assert.equal(firstHomeName({ displayName: "", email: "" }), "My home");
});

test("a person is shown by their display name, else their email before the @, else nothing", () => {
  assert.equal(personName({ displayName: "Sam Smith", email: "sam@example.com" }), "Sam Smith");
  assert.equal(personName({ displayName: null, email: "kim.lee@example.com" }), "kim.lee");
  assert.equal(personName({ displayName: "", email: null }), "");
  assert.equal(personName(null), "");
});
