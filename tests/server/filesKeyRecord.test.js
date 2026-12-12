import assert from "node:assert/strict";
import test from "node:test";
import { SealError, openSealedKey } from "../../packages/files/src/server/filesCipher.js";

// The files bucket's key record (`.mercbot-files`, D-91), which a server opens with MERCBOT_FILES_PASSPHRASE before it
// reads or writes a file: a record that isn't one is refused in words the server's log shows (filesVolume.js), before
// any key is worked out from it. The wrong passphrase's refusal is in filesBucket.test.js.

test("a key record that isn't JSON is refused: the files bucket's key record can't be read", async () => {
  await assert.rejects(openSealedKey("correct horse", "not json"), (error) =>
    error instanceof SealError && error.message === "The files bucket's key record can't be read.");
});

test("a key record Mercbot didn't make is refused as one it didn't make", async () => {
  for (const record of [{ mercbotFiles: 2, kdf: "scrypt" }, { mercbotFiles: 1, kdf: "pbkdf2" }, null]) {
    await assert.rejects(openSealedKey("correct horse", JSON.stringify(record)), (error) =>
      error instanceof SealError && error.message === "The files bucket's key record isn't one Mercbot made.", JSON.stringify(record));
  }
});
