import assert from "node:assert/strict";
import test from "node:test";
import { blankerOf, fingerprintOf, fingerprintsUnder } from "../../packages/account/src/server/vaultFingerprints.js";

// How a post is blanked of the Vault's values by fingerprint (D-263, second amendment of 2026-12-16): exactly as each
// value is kept, case and all, from 4 characters, each place it shows as "•••", overlapping places as one.

const keyed = fingerprintsUnder(Buffer.alloc(32, 7));
const blankerFor = (values) => blankerOf(values.map((value) => fingerprintOf(value, keyed)).filter(Boolean), keyed);

test("each place a Vault value shows in a text is blanked, wherever it is in a word", () => {
  assert.equal(blankerFor(["Zebra-Quartz-77"])("Zebra-Quartz-77, then key=Zebra-Quartz-77!"), "•••, then key=•••!");
});

test("a value shorter than 4 characters is never blanked", () => {
  assert.equal(blankerFor(["abc", "Zebra-Quartz-77"])("abc and Zebra-Quartz-77"), "abc and •••");
});

test("a value is matched exactly as it is kept: another case is not it", () => {
  assert.equal(blankerFor(["Zebra-Quartz-77"])("ZEBRA-QUARTZ-77 and zebra-quartz-77"), "ZEBRA-QUARTZ-77 and zebra-quartz-77");
});

test("values that overlap in a text are blanked as one; side by side, each on its own", () => {
  const blank = blankerFor(["abcd", "cdef"]);
  assert.deepEqual([blank("x abcdef y"), blank("abcdabcd")], ["x ••• y", "••••••"]);
});

test("a value of any characters is found, emoji and accents included", () => {
  assert.equal(blankerFor(["Pässwörd-🦙-9"])("Use Pässwörd-🦙-9 now"), "Use ••• now");
});

test("only a window whose rolling tag is one of the home's has its HMAC computed", () => {
  let hmacs = 0;
  const counted = { base: keyed.base, fingerprint: (value) => (hmacs += 1, keyed.fingerprint(value)) };
  const blank = blankerOf([fingerprintOf("Zebra-Quartz-77", keyed)], counted);
  const text = `${"lorem ipsum dolor sit amet ".repeat(800)}Zebra-Quartz-77`;
  assert.deepEqual([blank(text).endsWith("•••"), hmacs], [true, 1]);
});
