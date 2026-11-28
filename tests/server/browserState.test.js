import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createBrowserState } from "../../packages/computer/src/server/browserState.js";

// D-19: a saved profile is one Chrome starts from on any machine. Chrome's record of its registered service workers
// (`Default/Service Worker/Database`), kept without their scripts (`ScriptCache`), left Stagehand's extension worker
// registered with no script on 28 Nov, and Chrome never started it: the two are left out together.
test("a browser profile comes back on another machine without Chrome's service workers, registrations and scripts alike", async (context) => {
  const folders = await Promise.all(["volume", "a", "b"].map((name) => mkdtemp(path.join(os.tmpdir(), `mb-profile-${name}-`))));
  context.after(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))));
  const [volume, machineA, machineB] = folders;
  // The saved browser's record, as the computers' records keep it (bot_browser_state).
  let row = null;
  const records = {
    saveBrowser: async (_computerId, changes) => {
      const before = row;
      row = { ...row, ...changes };
      return { before, saved: row };
    },
    savedBrowser: async () => row
  };
  const state = createBrowserState({
    records,
    env: { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") },
    folderOf: async () => volume,
    settle: async () => {}
  });
  const workers = path.join(machineA, "Default", "Service Worker");
  await mkdir(path.join(workers, "Database"), { recursive: true });
  await mkdir(path.join(workers, "ScriptCache"), { recursive: true });
  await writeFile(path.join(workers, "Database", "x"), "jilgejcdoindflonkcdhagelcfnicnbk 1.3.0");
  await writeFile(path.join(workers, "ScriptCache", "y"), "the extension's worker script");
  await writeFile(path.join(machineA, "Default", "Preferences"), "{\"profile\":{\"name\":\"Bot 14\"}}");

  await state.save("14", machineA, "https://example.com/inbox");
  await state.restore("14", machineB);

  assert.equal(await readFile(path.join(machineB, "Default", "Preferences"), "utf8"), "{\"profile\":{\"name\":\"Bot 14\"}}", "the profile is back");
  assert.equal(existsSync(path.join(machineB, "Default", "Service Worker")), false, "no service worker is kept, registered or not");
});
