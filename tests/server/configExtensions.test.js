import assert from "node:assert/strict";
import test from "node:test";
import { merged } from "../../config/public.js";

// A copy built on Mercbot changes its configuration in config/extensions.js, which config/public.js merges last: an
// object into the object under the same key, key by key, at every depth; an array or any other value replaces.

test("an extension's nested object changes only the keys it names, keeping the rest of Mercbot's own", () => {
  const base = { webdavStorage: { enabled: true, privateAddresses: true }, deep: { a: { b: 1, c: 2 } }, kept: "yes" };
  assert.deepEqual(merged(base, { webdavStorage: { privateAddresses: false }, deep: { a: { c: 3 } } }), {
    webdavStorage: { enabled: true, privateAddresses: false },
    deep: { a: { b: 1, c: 3 } },
    kept: "yes"
  });
});

test("an extension's array or plain value replaces Mercbot's own whole, and leaves Mercbot's object untouched", () => {
  const base = { list: ["a", "b"], mode: "one", invitations: { enabled: false } };
  assert.deepEqual(merged(base, { list: ["c"], mode: "two", invitations: null, added: { x: 1 } }), {
    list: ["c"],
    mode: "two",
    invitations: null,
    added: { x: 1 }
  });
  assert.deepEqual(base, { list: ["a", "b"], mode: "one", invitations: { enabled: false } });
});
