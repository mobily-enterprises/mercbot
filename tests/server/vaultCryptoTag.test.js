import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { seal, sealBytes, unseal, unsealBytes } from "../../packages/account/src/server/vaultCrypto.js";

// Sealed secrets (vaultCrypto.js, D-17) are AES-256-GCM with a 16-byte tag. A tag cut short proves less: a decipher
// that took any length would open a value whose tag was cut to 4 bytes. Each one names the tag's length, so a cut tag is
// refused whatever the platform would allow by default.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const key = randomBytes(32);
const cutTag = (sealed, bytes) => ({ ...sealed, tag: Buffer.from(sealed.tag, "base64").subarray(0, bytes).toString("base64") });

test("a sealed value opens with its whole tag", () => {
  assert.deepEqual(unseal(seal({ password: "hunter2" }, key), key), { password: "hunter2" });
  assert.deepEqual(unsealBytes(sealBytes(Buffer.from("profile"), key), key), Buffer.from("profile"));
});

test("a sealed value whose tag was cut to 12, 8 or 4 bytes is refused", () => {
  const sealed = seal({ password: "hunter2" }, key);
  for (const bytes of [12, 8, 4]) {
    assert.throws(() => unseal(cutTag(sealed, bytes), key), { code: "ERR_CRYPTO_INVALID_AUTH_TAG", message: `Invalid authentication tag length: ${bytes}` });
  }
});

test("sealed bytes too short to hold a whole tag are refused", () => {
  const sealed = sealBytes(Buffer.alloc(0), key);
  assert.throws(() => unsealBytes(sealed.subarray(0, 24), key), { code: "ERR_CRYPTO_INVALID_AUTH_TAG", message: "Invalid authentication tag length: 12" });
});

/** Every .js file under `dir`, its dependencies aside. */
function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sources(at);
    return entry.name.endsWith(".js") ? [at] : [];
  });
}

test("every AES-GCM decipher in the packages names its 16-byte tag", () => {
  const unnamed = sources(path.join(ROOT, "packages")).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/createDecipheriv\("aes-256-gcm",[^\n]*/gu)]
      .filter(([call]) => !/\{ authTagLength: (?:16|TAG_BYTES) \}/u.test(call))
      .map(([call]) => `${path.relative(ROOT, file)}: ${call.trim()}`)
  );
  assert.deepEqual(unnamed, []);
});
